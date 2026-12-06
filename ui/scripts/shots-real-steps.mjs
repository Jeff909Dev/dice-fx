/**
 * What shots-real.mjs runs inside the real Standalone's WKWebView, sent as source text (no imports,
 * no closures): `testKit` builds the helpers on the native function dfx_test that the DICEFX_STEPS
 * hook adds (plugin/src/plugin/StepsHook.h), and `diceFxSteps` drives the page with the real engine
 * playing DEMO, then quits with a report.
 *
 * Input is real: mouse events are AppKit events the app builds for itself and hands to its web view,
 * so a click goes through WebKit as a user's click would, while the app drops every mouse event macOS hands
 * it. The window is never key and nothing fakes it (isKeyWindow is never swizzled), so the page runs
 * unfocused, as the plugin's window does in Live while the user works elsewhere: WebKit takes no mouse
 * moves and draws no hover, and every shot is taken at rest.
 *
 * Every phase records what it saw and goes on when one fails, so one run yields every number it
 * can: a real run is rare (the user's Mac, his screen), so it must not stop at its first surprise.
 * frameStats, stepLag and busyPerFrame are pure and unit-tested (shots-real-lib.test.mjs).
 */

/** A list of times in ms as Chromium's checks/spectrogram.mjs reports it. */
export function frameStats(ms) {
  if (!ms.length) return { frames: 0, mean: null, p50: null, p95: null, max: null };
  const sorted = [...ms].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const round = (x) => Math.round(x * 1000) / 1000;
  return { frames: ms.length, mean: round(ms.reduce((a, b) => a + b, 0) / ms.length), p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1)) };
}

/**
 * Where the picture's write head sits against the grid's playing step: `gridLeft` and `gridWidth`
 * are the steps' column, `indicatorLeft` the amber step's left edge, `headX` the head, all in CSS
 * pixels. lagSteps is the amber step's centre minus the head, in steps, wrapped into half a pattern
 * either way: within half a step when the head is inside the amber step.
 */
export function stepLag({ steps, gridLeft, gridWidth, indicatorLeft, headX }) {
  const cell = gridWidth / steps;
  const indicatorStep = (((Math.round((indicatorLeft - gridLeft) / cell)) % steps) + steps) % steps;
  const headPos = (headX - gridLeft) / cell;
  let lagSteps = indicatorStep + 0.5 - headPos;
  lagSteps = ((((lagSteps + steps / 2) % steps) + steps) % steps) - steps / 2;
  return { indicatorStep, headStep: ((Math.floor(headPos) % steps) + steps) % steps, lagSteps: Math.round(lagSteps * 1000) / 1000 };
}

/**
 * The main thread's work per animation frame, from a MessageChannel ping-pong that runs whenever
 * nothing else does: `idle` are windows with the engine's events held back from the page, `live`
 * one with them, each { hops, frames, ms }. The hops the live window lost against the idle rate are
 * time the thread spent on the page's work (events, script, style, layout, paint). Counting hops
 * over whole windows, not timing each, keeps it exact under WebKit's coarse performance.now(), and
 * WebKit has no TaskDuration counter.
 */
export function busyPerFrame({ idle, live }) {
  const idleHops = idle.reduce((n, w) => n + w.hops, 0);
  const idleMs = idle.reduce((n, w) => n + w.ms, 0);
  const round = (x) => Math.round(x * 1000) / 1000;
  if (!idleHops || !idleMs || !live.frames) return { frames: live.frames, idleHopsPerMs: null, liveHopsPerMs: null, busyMs: null, perFrameMs: null };
  const rate = idleHops / idleMs;
  const busy = Math.max(0, live.ms - live.hops / rate);
  return { frames: live.frames, idleHopsPerMs: round(rate), liveHopsPerMs: round(live.hops / live.ms), busyMs: round(busy), perFrameMs: round(busy / live.frames) };
}

/** The helpers, `t`. `audit` is audit.mjs's auditPage, `range` the shot numbers this run may use, `pure` the functions above. */
export function testKit(audit, range, pure) {
  const backend = window.__JUCE__.backend;
  const pending = new Map();
  // Far above the page's own ids, which count up from 0 on the same completion event.
  let nextId = 1_000_000_000;
  backend.addEventListener("__juce__complete", (payload) => {
    const resolve = pending.get(payload?.promiseId);
    if (!resolve) return;
    pending.delete(payload.promiseId);
    resolve(payload.result);
  });
  // A call that never answers fails the run with its name instead of hanging it until it is killed.
  const call = (name, params, label) =>
    new Promise((resolve, reject) => {
      const resultId = nextId++;
      const timer = setTimeout(() => pending.delete(resultId) && reject(new Error(`${label} never answered`)), 20_000);
      pending.set(resultId, (r) => {
        clearTimeout(timer);
        if (r && r.ok === false) reject(new Error(`${label}: ${r.error}`));
        else resolve(r);
      });
      backend.emitEvent("__juce__invoke", { name, params: [params], resultId });
    });
  const native = (params) => call("dfx_test", params, `dfx_test ${params.op}`);

  const report = { userAgent: navigator.userAgent, facts: {}, shots: [], checks: [], probes: {}, frameTimes: {}, phases: [], consoleErrors: [], steps: [] };
  const consoleError = console.error.bind(console);
  console.error = (...args) => {
    report.consoleErrors.push(args.map(String).join(" "));
    consoleError(...args);
  };
  window.addEventListener("error", (e) => report.consoleErrors.push(String(e.error ?? e.message)));
  window.addEventListener("unhandledrejection", (e) => report.consoleErrors.push(String(e.reason)));

  // What the engine sends. Every dfx_spectrum is timed from its arrival to the return of its last
  // listener (the bridge's guard, the meters, the painter), as Chromium's check times it.
  const spectrum = [];
  const ticks = [];
  let lastTick = null;
  let lastState = null;
  const listeners = backend.listeners;
  const emit = listeners.emitEvent.bind(listeners);
  // While the main-thread probe measures an idle page, the engine's stream is held back from it.
  let holding = false;
  listeners.emitEvent = (id, payload) => {
    if (holding && (id === "dfx_spectrum" || id === "dfx_transport" || id === "dfx_hover")) return;
    if (id !== "dfx_spectrum") return emit(id, payload);
    const at = performance.now();
    emit(id, payload);
    const ms = performance.now() - at;
    if (spectrum.length < 20_000)
      spectrum.push({
        at,
        ms,
        mode: document.querySelector("main[data-mode]")?.getAttribute("data-mode") ?? null,
        playing: !!lastTick?.playing,
        ppq: typeof payload?.ppq === "number" ? payload.ppq : null,
        ppqType: typeof payload?.ppq,
        inRms: payload?.input?.rms ?? null,
        outRms: payload?.output?.rms ?? null,
      });
  };
  backend.addEventListener("dfx_transport", (tick) => {
    lastTick = tick;
    if (ticks.length < 20_000) ticks.push({ at: performance.now(), ...tick });
  });
  backend.addEventListener("dfx_state", (state) => {
    lastState = state;
  });

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // A frame, or 100 ms if the window stopped painting (occluded): the steps never hang on it.
  const frame = () => Promise.race([new Promise((r) => requestAnimationFrame(() => r())), sleep(100)]);
  /** How the page paints now: its visibility and the animation frames it gets in half a second. */
  const painting = async () => {
    let frames = 0;
    let done = false;
    const count = () => {
      frames++;
      if (!done) requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    await sleep(500);
    done = true;
    return `page ${document.visibilityState}, ${frames * 2} frames a second`;
  };
  /** Waits for `ok`; `seen` says, on a timeout, what there was instead. */
  const wait = async (ok, label, timeout = 15_000, seen = null) => {
    for (const until = Date.now() + timeout; Date.now() < until; await sleep(50)) if (ok()) return;
    throw new Error(`timed out waiting for ${label}${seen ? ` (${seen()})` : ""}`);
  };
  const nameOf = (el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  /** The first element matching `selector` whose accessible name matches `name` (a string is exact). */
  const find = (selector, name, root = document) =>
    [...root.querySelectorAll(selector)].find((el) => (typeof name === "string" ? nameOf(el) === name : name.test(nameOf(el)))) ?? null;
  const must = (el, what) => {
    if (!el) throw new Error(`not found: ${what}`);
    return el;
  };
  const centre = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };

  // Each test press must reach the page as a pointerdown and each release as a pointerup.
  const primary = [];
  for (const type of ["pointerdown", "pointerup"]) window.addEventListener(type, (e) => e.isPrimary && primary.push(type), true);
  const inputFaults = [];
  // And the page must feel no mouse but the test's: a pointer event where no test event went is
  // the Mac's real mouse, which the app must have dropped.
  const sent = [];
  const stray = [];
  const stepNow = () => report.steps.at(-1) ?? "the start";
  for (const type of ["pointerdown", "pointermove", "pointerup"])
    window.addEventListener(
      type,
      (e) => {
        if (!sent.some((s) => Math.abs(s.x - e.clientX) < 0.01 && Math.abs(s.y - e.clientY) < 0.01)) stray.push(`${type} at ${Math.round(e.clientX)},${Math.round(e.clientY)} during "${stepNow()}"`);
      },
      true,
    );
  const mouse = async (type, { x, y }) => {
    const from = primary.length;
    sent.push({ x, y });
    await native({ op: "mouse", type, x, y });
    await frame();
    const want = { down: "pointerdown", up: "pointerup" }[type];
    if (want) await wait(() => primary.slice(from).includes(want), want, 200).catch(() => inputFaults.push(`${type} at ${Math.round(x)},${Math.round(y)} came without a ${want}`));
  };
  const inputCheck = () => {
    t.check("each test press reached the page as a pointerdown, each release as a pointerup", inputFaults.length === 0, `${inputFaults.length} not: ${inputFaults.slice(0, 3).join("; ")}`);
    t.check("the page felt only the test's mouse: no pointer event where no test event went", stray.length === 0, `${stray.length}: ${stray.slice(0, 3).join("; ")}`);
  };
  const shotNumbers = new Map();

  const t = {
    report,
    pure,
    sleep,
    painting,
    wait,
    find,
    must,
    centre,
    nameOf,
    spectrum,
    ticks,
    tick: () => lastTick,
    state: () => lastState,
    button: (name, root) => must(find("button, [role=button], [role=radio], [role=option]", name, root), `button ${name}`),
    step: (text) => report.steps.push(text),
    check: (name, ok, detail = "") => report.checks.push({ name, ok: !!ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) }),
    /** A probe of a seam between the engine and the page: data, with its verdict (null: data only). */
    probe: (name, ok, data) => {
      report.probes[name] = { ok, ...data };
    },
    /** Runs one phase of the run; a phase that throws is a failed check and the next phase runs. */
    async phase(name, fn) {
      t.step(name);
      const start = performance.now();
      try {
        await fn();
        report.phases.push({ name, ok: true, ms: Math.round(performance.now() - start) });
      } catch (e) {
        report.phases.push({ name, ok: false, ms: Math.round(performance.now() - start), error: `${e?.message ?? e}` });
        t.check(`${name}: ran to its end`, false, `${e?.message ?? e}`);
      }
    },
    async frames(n = 2) {
      for (let i = 0; i < n; i++) await frame();
    },
    /** As shots.mjs settles: fonts in, no tooltip on its way, finite animations over, two frames. */
    async settle() {
      await document.fonts.ready;
      await wait(() => document.querySelector("[data-tooltip]")?.getAttribute("data-tooltip") !== "pending", "a tooltip on its way", 5000).catch(() => {});
      const finite = document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity);
      await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => {}))), sleep(5000)]);
      await t.frames(2);
    },
    async move(point) {
      await mouse("move", point);
    },
    /** A real click; if WebKit never felt it, the input check fails and the step goes on with a DOM click so the run still yields the rest. */
    async click(target) {
      const el = target instanceof Element ? target : null;
      const at = el ? centre(el) : target;
      const before = inputFaults.length;
      await mouse("move", at);
      await mouse("down", at);
      await mouse("up", at);
      if (el && inputFaults.length > before) {
        inputFaults[inputFaults.length - 1] += ` (${nameOf(el).slice(0, 40)}: the step went on with a DOM click)`;
        el.click();
        await t.frames(2);
      }
    },
    /** Press at `from`, move to `to` in `steps`, let go. */
    async drag(from, to, { steps = 12 } = {}) {
      await mouse("move", from);
      await mouse("down", from);
      for (let i = 1; i <= steps; i++) await mouse("drag", { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
      await mouse("up", to);
    },
    /** A click as macOS hands one to the app, through its event queue, as a user's click would reach it. */
    async systemClick({ x, y }) {
      for (const type of ["down", "up"]) await native({ op: "mouse", type, x, y, system: true });
    },
    /** The page at rest, as shots.mjs leaves it: the pointer on the header's top left corner, nothing focused. */
    async rest() {
      await t.move({ x: 1, y: 1 });
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    },
    async resize(width, height) {
      await native({ op: "resize", width, height });
      await wait(() => innerWidth === width && innerHeight === height, `a ${width}x${height} page`, 5000, () => `the page is ${innerWidth}x${innerHeight}`);
      await t.frames(2);
    },
    /** A command to the engine, as the page's own bridge sends it. */
    command: (cmd) => call("dfx_command", cmd, cmd.type),
    /** Plays the processor in real time for `seconds` (0 stops): these runs open no audio device. */
    audio: (seconds) => native({ op: "audio", seconds }),
    /** A host parameter set natively, as a host's automation sets it. */
    param: (id, value) => native({ op: "param", id, value }),
    /** getStateInformation ("save") or setStateInformation ("restore"), as a host saves and reloads. */
    saveOrRestore: (action) => native({ op: "state", action }),
    /** Every control of a host parameter on screen, as it reads: a knob's value, a toggle's state, a segmented control's choice. */
    controls() {
      const out = {};
      for (const el of document.querySelectorAll("[data-param]")) {
        const id = el.getAttribute("data-param");
        if (el.getAttribute("role") === "slider") out[id] = el.getAttribute("aria-valuenow");
        else if (el.hasAttribute("aria-pressed")) out[id] = el.getAttribute("aria-pressed");
        else out[id] = nameOf(el.querySelector('[role=radio][aria-checked="true"]') ?? el);
      }
      return out;
    },
    /** The grid's painted steps, as "row:step". */
    painted: () => [...document.querySelectorAll("[data-step-cell][data-painted]")].map((c) => `${c.dataset.stepCell}:${c.dataset.step}`).sort(),
    /** The dfx_spectrum frames since `at` (performance.now()), in `mode`, while the transport played. */
    framesSince: (at, mode) => spectrum.filter((f) => f.at >= at && f.mode === mode && f.playing),
    /** The main thread's work per animation frame over `ms` (busyPerFrame): idle 1 s, live `ms`, idle 1 s. */
    async mainThreadPerFrame(ms) {
      const measure = async (length, held) => {
        holding = held;
        let hops = 0;
        let frames = 0;
        let running = true;
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          hops++;
          if (running) channel.port2.postMessage(0);
        };
        const count = () => {
          frames++;
          if (running) requestAnimationFrame(count);
        };
        requestAnimationFrame(count);
        const start = performance.now();
        channel.port2.postMessage(0);
        await sleep(length);
        running = false;
        const elapsed = performance.now() - start;
        holding = false;
        await sleep(50);
        channel.port1.close();
        return { hops, frames, ms: elapsed };
      };
      const before = await measure(1000, true);
      const live = await measure(ms, false);
      const after = await measure(1000, true);
      return pure.busyPerFrame({ idle: [before, after], live });
    },
    /** Chromium's own measure (checks/spectrogram.mjs): 240 frames of random bands, one per animation frame, each timed to its last listener. */
    async syntheticFrames(bands) {
      const durations = [];
      let ppq = lastTick?.ppq ?? 0;
      const side = () => ({ bands: Array.from({ length: bands }, () => Math.round(-20 - 60 * Math.random())), min: -0.5, max: 0.5, rms: 0.2 });
      for (let n = 0; n < 240; n++) {
        ppq += 124 / 60 / 30;
        const payload = { input: side(), output: side(), ppq };
        const at = performance.now();
        emit("dfx_spectrum", payload);
        durations.push(performance.now() - at);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return pure.frameStats(durations.slice(10));
    },
    async shoot(name, { atRest = true } = {}) {
      const number = Number(name.match(/^(\d+)-/)?.[1]);
      if (!(number >= range[0] && number <= range[1])) throw new Error(`${name}: shots-real numbers are ${range[0]}-${range[1]}`);
      t.check(`${name}: no other shot is number ${number}`, !shotNumbers.has(number), shotNumbers.get(number) ?? "");
      shotNumbers.set(number, name);
      if (atRest) await t.rest();
      await t.settle();
      report.shots.push({ name, viewport: `${innerWidth}x${innerHeight}`, atRest, at: Math.round(performance.now()), ...audit() });
      await native({ op: "snapshot", name });
    },
    quit() {
      inputCheck();
      report.facts.events = { spectrumFrames: spectrum.length, transportTicks: ticks.length };
      return native({ op: "quit", report });
    },
    async fail(error) {
      inputCheck();
      report.error = `${error?.message ?? error}${error?.stack ? ` at ${error.stack}` : ""}`;
      await native({ op: "quit", report });
    },
  };
  return t;
}

/**
 * The run: the Standalone playing DEMO on its own clock. Shots 60 to 65 pair with Chromium's 10,
 * 25, 11, 22, 27 and 28. `config.presets` holds what each preset the run loads sets explicitly
 * (shots-real-lib.mjs presetControls), `config.audioSeconds` how long the processor plays and
 * `config.rateBeats` the contract's STEP_RATE_BEATS.
 */
export async function diceFxSteps(t, config) {
  const { find, centre, pure } = t;
  const BUDGET_MS = 4;
  const near = (a, b) => Math.abs(Number(a) - Number(b)) <= 1e-4;
  const header = () => document.querySelector("header")?.textContent ?? "";
  const mode = () => document.querySelector("main[data-mode]")?.getAttribute("data-mode");
  const playingTicks = (since) => t.ticks.filter((k) => k.at >= since);

  await t.wait(() => mode(), "the engine's first state");
  await document.fonts.ready;
  // The rest still measures and probes at a wrong size: the size goes to the report and fails the run there.
  const sized = await t.resize(976, 448).then(
    () => null,
    (e) => String(e?.message ?? e),
  );
  // performance.now()'s step: WebKit coarsens it (Chromium to 0.1 ms here), so one frame's time
  // reads in whole steps; the means stay true over many frames, the percentiles are in steps.
  let clockStep = Infinity;
  for (let i = 0, last = performance.now(); i < 200_000 && clockStep > 0.001; i++) {
    const now = performance.now();
    if (now > last) clockStep = Math.min(clockStep, now - last);
    last = now;
  }
  t.report.facts = {
    sizeError: sized,
    viewport: `${innerWidth}x${innerHeight}`,
    clockStepMs: Math.round(clockStep * 1e6) / 1e6,
    devicePixelRatio,
    wrapper: window.__JUCE__.initialisationData?.wrapper?.[0] ?? null,
    buildLabel: document.querySelector("[data-build]")?.textContent ?? null,
    geistSans: document.fonts.check("12px Geist"),
    geistMono: document.fonts.check("12px 'Geist Mono'"),
    painting: await t.painting(),
  };

  await t.phase("the processor plays on the app's own thread, as no audio device opens", async () => {
    await t.audio(config.audioSeconds);
  });

  await t.phase("a click from the Mac, as a user's click would come, on the picture: the page must not feel it", async () => {
    await t.systemClick(centre(t.must(document.querySelector("[data-spectrogram]"), "the spectrogram")));
    await t.sleep(300);
  });

  await t.phase("transport: the Standalone's Play makes the tick play and DEMO sound; its TEMPO changes the tick's bpm", async () => {
    const pressed = performance.now();
    await t.click(t.button("Play"));
    await t.wait(() => t.tick()?.playing === true, "a playing tick", 3000).catch(() => {});
    await t.wait(() => t.spectrum.some((f) => f.at >= pressed && f.inRms > 0), "DEMO in the input's frames", 3000).catch(() => {});
    const after = playingTicks(pressed);
    const heard = t.spectrum.filter((f) => f.at >= pressed);
    const loudest = Math.max(0, ...heard.map((f) => f.inRms ?? 0));
    const playOk = t.tick()?.playing === true && t.tick()?.source === "internal" && loudest > 0;
    t.probe("play", playOk, { tick: t.tick(), ticksSince: after.length, framesSince: heard.length, inputRmsMax: loudest, outputRmsMax: Math.max(0, ...heard.map((f) => f.outRms ?? 0)) });
    t.check("Play: the transport tick plays on the internal clock and DEMO reaches the input (rms > 0)", playOk, { playing: t.tick()?.playing, source: t.tick()?.source, inputRmsMax: loudest });

    const tempo = t.must(document.querySelector('[role=slider][aria-label="TEMPO"]'), "the TEMPO knob");
    const from = Number(tempo.getAttribute("aria-valuenow"));
    const at = centre(tempo);
    await t.drag(at, { x: at.x, y: at.y - 20 }, { steps: 8 });
    const shown = () => Number(tempo.getAttribute("aria-valuenow"));
    await t.wait(() => shown() !== from && t.tick()?.bpm === shown(), "the tick at TEMPO's new bpm", 3000).catch(() => {});
    const bpmOk = shown() !== from && t.tick()?.bpm === shown();
    t.probe("tempo", bpmOk, { knobFrom: from, knobTo: shown(), tickBpm: t.tick()?.bpm, stateBpm: t.state()?.internalBpm ?? null });
    t.check("TEMPO dragged up: the tick's bpm follows the knob", bpmOk, { from, to: shown(), tick: t.tick()?.bpm });
    // Back to 124, as Chromium's shots play, before any picture is shot.
    await t.command({ type: "transport.setBpm", bpm: 124 });
    await t.wait(() => t.tick()?.bpm === 124, "the tick back at 124", 3000);
  });

  let singleFrom = performance.now();
  await t.phase("SINGLE playing DEMO at INIT: 6 s of picture, every frame timed", async () => {
    singleFrom = performance.now();
    await t.sleep(6200);
    const stats = pure.frameStats(t.framesSince(singleFrom, "single").map((f) => f.ms));
    t.report.frameTimes["single (scroll), engine frames"] = stats;
    t.check(`a real frame costs under ${BUDGET_MS} ms in SINGLE, scrolling (mean ${stats.mean}, p95 ${stats.p95}, max ${stats.max} ms)`, stats.frames > 100 && stats.p95 < BUDGET_MS && stats.mean < BUDGET_MS / 2, stats);
    await t.shoot("60-real-single-playing");
  });

  await t.phase("the preset menu, then LO-FI from it: the knobs move to the preset", async () => {
    const before = t.controls();
    await t.click(t.must(find("button", /^Preset:/), "the preset menu"));
    await t.wait(() => document.querySelector("[role=listbox]"), "the preset menu to open", 3000);
    await t.shoot("61-real-preset-menu", { atRest: false });
    await t.click(t.must(find("[role=option]", /^LO-FI/), "LO-FI"));
    await t.wait(() => !document.querySelector("[role=listbox]") && /LO-FI/.test(header()), "LO-FI in the header", 3000);
    await t.wait(() => config.presets["LO-FI"].every((c) => near(t.controls()[c.param], c.value)), "the knobs at LO-FI", 3000).catch(() => {});
    const now = t.controls();
    const wrong = config.presets["LO-FI"].filter((c) => !near(now[c.param], c.value)).map((c) => `${c.param} ${now[c.param]} (want ${c.value})`);
    const moved = Object.keys(now).filter((id) => now[id] !== before[id]);
    const ok = wrong.length === 0 && moved.length > 0 && t.state()?.preset?.name === "LO-FI";
    t.probe("preset from the menu", ok, { preset: t.state()?.preset ?? null, moved, wrong });
    t.check("LO-FI from the menu: every value LO-FI gives shows on its control", ok, { wrong, moved: moved.length });
    await t.sleep(3000);
    await t.shoot("62-real-single-preset-lofi");
  });

  await t.phase("a parameter set natively, as a host's automation sets it, reaches its control", async () => {
    const drive = t.must(document.querySelector('[data-param="drive.amount"]'), "DRIVE's knob");
    const filterOn = t.must(document.querySelector('[data-param="filter.on"]'), "FILTER's on/off");
    const answered = (await t.param("drive.amount", 0.66))?.value;
    await t.param("filter.on", 0);
    await t.wait(() => near(drive.getAttribute("aria-valuenow"), 0.66) && filterOn.getAttribute("aria-pressed") === "false", "DRIVE at 0.66 and FILTER off", 3000).catch(() => {});
    const ok = near(drive.getAttribute("aria-valuenow"), 0.66) && filterOn.getAttribute("aria-pressed") === "false";
    t.probe("host parameter", ok, { drive: { sent: 0.66, answered, shown: drive.getAttribute("aria-valuenow") }, filterOn: { sent: 0, shown: filterOn.getAttribute("aria-pressed") }, preset: t.state()?.preset ?? null });
    t.check("setValueNotifyingHost on drive.amount and filter.on: the knob and the LED follow", ok, { drive: drive.getAttribute("aria-valuenow"), filterOn: filterOn.getAttribute("aria-pressed") });
  });

  let stepFrom = performance.now();
  await t.phase("STEP FX diced (seed 11, drums, 0.5, as Chromium's 22) and playing: the sweep", async () => {
    await t.click(t.button("STEP FX"));
    await t.wait(() => mode() === "step", "STEP FX", 3000);
    await t.command({ type: "step.dice", seed: 11, density: 0.5, group: "drums" });
    await t.wait(() => t.painted().length > 0, "the dealt grid", 3000);
    stepFrom = performance.now();
    await t.sleep(4500);
    const stats = pure.frameStats(t.framesSince(stepFrom, "step").map((f) => f.ms));
    t.report.frameTimes["step (sweep), engine frames"] = stats;
    t.check(`a real frame costs under ${BUDGET_MS} ms in STEP FX, sweeping (mean ${stats.mean}, p95 ${stats.p95}, max ${stats.max} ms)`, stats.frames > 80 && stats.p95 < BUDGET_MS && stats.mean < BUDGET_MS / 2, stats);
    await t.shoot("63-real-step-playing");
  });

  await t.phase("the grid's playing step and the picture's write head, sampled together", async () => {
    const samples = [];
    const steps = t.state()?.step?.steps ?? document.querySelectorAll('[data-step-cell][data-row="0"]').length;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      const head = document.querySelectorAll("[data-spectrogram] canvas")[1];
      const indicator = document.querySelector("[data-step-indicator]");
      if (!head || !indicator || indicator.style.display === "none") continue;
      const row = head.getContext("2d").getImageData(0, Math.floor(head.height / 2), head.width, 1).data;
      let x = -1;
      for (let p = 0; p < head.width; p++) if (row[p * 4] > 200 && row[p * 4 + 1] > 120 && row[p * 4 + 1] < 190 && row[p * 4 + 2] < 60) x = p;
      if (x < 0) continue;
      const grid = indicator.parentElement.getBoundingClientRect();
      const lag = pure.stepLag({ steps, gridLeft: grid.left, gridWidth: grid.width, indicatorLeft: indicator.getBoundingClientRect().left, headX: head.getBoundingClientRect().left + x / devicePixelRatio });
      samples.push(lag);
      await t.sleep(50);
    }
    const lags = samples.map((s) => Math.abs(s.lagSteps)).sort((a, b) => a - b);
    const median = lags[lags.length >> 1] ?? null;
    const signed = samples.map((s) => s.lagSteps).sort((a, b) => a - b)[samples.length >> 1] ?? null;
    const stepMs = (60_000 / (t.tick()?.bpm || 124)) * (config.rateBeats[t.state()?.step?.rate ?? "1/16"] ?? 0.25);
    // Within half a step and one 30 Hz frame: the head is inside the amber step, up to a frame late.
    const ok = samples.length >= 10 && median <= 0.75;
    t.probe("playing step and write head", ok, {
      samples: samples.length,
      sameStep: samples.length ? Math.round((samples.filter((s) => s.indicatorStep === s.headStep).length / samples.length) * 100) / 100 : null,
      medianAbsLagSteps: median,
      medianLagSteps: signed,
      medianLagMs: signed === null ? null : Math.round(signed * stepMs),
      first: samples.slice(0, 5),
    });
    t.check("the write head sits on the grid's playing step (median within 0.75 of a step)", ok, { samples: samples.length, median });
  });

  await t.phase("state saved and restored as a host does: the knobs and the grid redraw", async () => {
    const before = { controls: t.controls(), painted: t.painted() };
    const saved = await t.saveOrRestore("save");
    await t.click(t.button(/^Clear:/));
    await t.param("mix", 0.25);
    await t.wait(() => t.painted().length === 0 && near(t.controls().mix, 0.25), "CLEAR and MIX 0.25 on screen", 3000).catch(() => {});
    const changed = { painted: t.painted().length, mix: t.controls().mix };
    await t.saveOrRestore("restore");
    const same = () => JSON.stringify(t.controls()) === JSON.stringify(before.controls) && JSON.stringify(t.painted()) === JSON.stringify(before.painted);
    await t.wait(same, "the restored knobs and grid", 3000).catch(() => {});
    const now = t.controls();
    const differ = Object.keys({ ...now, ...before.controls }).filter((id) => now[id] !== before.controls[id]).map((id) => `${id} ${now[id]} (saved ${before.controls[id]})`);
    const ok = changed.painted === 0 && near(changed.mix, 0.25) && same();
    t.probe("state round trip", ok, { bytes: saved?.bytes ?? null, savedPainted: before.painted.length, changed, restoredPainted: t.painted().length, differ });
    t.check("getStateInformation, a change, setStateInformation: every knob and the step grid back as saved", ok, { changed, differ, painted: `${t.painted().length} of ${before.painted.length}` });
  });

  await t.phase("the minimum size, 912x424, in both modes", async () => {
    await t.resize(912, 424);
    await t.sleep(4500);
    await t.shoot("65-real-min-size-step");
    await t.click(t.button("SINGLE"));
    await t.wait(() => mode() === "single", "SINGLE", 3000);
    await t.command({ type: "preset.load", name: "WARM GLUE" });
    await t.wait(() => /WARM GLUE/.test(header()), "WARM GLUE in the header", 3000);
    await t.sleep(6200);
    await t.shoot("64-real-min-size-single");
  });

  await t.phase("what a frame costs, measured as Chromium measures it", async () => {
    await t.resize(976, 448);
    await t.sleep(1000);
    const busy = await t.mainThreadPerFrame(3000);
    t.report.frameTimes["main thread per animation frame, engine playing"] = busy;
    t.check(`the main thread works under ${BUDGET_MS} ms per animation frame while DEMO plays (${busy.perFrameMs} ms over ${busy.frames} frames)`, busy.frames > 60 && busy.perFrameMs !== null && busy.perFrameMs < BUDGET_MS, busy);
    const single = await t.syntheticFrames(64);
    t.report.frameTimes["single (scroll), 240 random frames as Chromium"] = single;
    await t.command({ type: "param.set", id: "mode", value: 1 });
    await t.wait(() => mode() === "step", "STEP FX", 3000);
    await t.sleep(500);
    const step = await t.syntheticFrames(64);
    t.report.frameTimes["step (sweep), 240 random frames as Chromium"] = step;
    for (const [name, s] of [["single", single], ["step", step]])
      t.check(`240 random frames cost under ${BUDGET_MS} ms in ${name}, as Chromium measures (mean ${s.mean}, p95 ${s.p95})`, s.p95 < BUDGET_MS && s.mean < BUDGET_MS / 2, s);
  });

  await t.phase("frames carry the transport position (ppq) while it plays", async () => {
    const played = t.spectrum.filter((f) => f.playing);
    const withPpq = played.filter((f) => f.ppq !== null);
    const status = !played.length ? "no frames while playing" : withPpq.length === played.length ? "present" : withPpq.length === 0 ? "absent" : "partial";
    // Data, not a verdict: the engine sends ppq once the seam branch is in.
    t.probe("frame ppq", null, { status, frames: played.length, withPpq: withPpq.length, types: [...new Set(played.map((f) => f.ppqType))], first: withPpq.slice(0, 3).map((f) => f.ppq) });
    await t.audio(0);
  });
}
