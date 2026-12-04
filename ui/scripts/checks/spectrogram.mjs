/**
 * The spectrogram in Chromium: what one frame costs, and what the picture shows.
 *
 * - Frame time: a stand-in for window.__JUCE__ hands the page 240 dfx_spectrum frames of random
 *   bands, one per animation frame, and times each event from its arrival to the return of its
 *   last listener: the bridge's guard, the meters and the painter, in SINGLE (scrolling) and in
 *   STEP FX (sweeping). The budget is 4 ms, a quarter of a 60 Hz frame. Beside it, the main
 *   thread's whole busy time per animation frame (Chrome's TaskDuration) while the mock plays.
 * - The picture: it fills from the right while it plays; a low-pass turned mid-way leaves the
 *   input's grey-blue ghost over the highs; under BYPASS no ghost shows; in STEP FX the sweep
 *   writes on the column of the step the grid's playhead marks.
 *
 * As a module, spectrogramChecks runs inside shots.mjs; it returns the frame times for the report.
 */
import { SPECTRUM_BANDS } from "../../../shared/contract.ts";
import { engineState } from "./bridge.mjs";

const BUDGET_MS = 4;

const stats = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const round = (x) => Math.round(x * 1000) / 1000;
  return { frames: xs.length, mean: round(xs.reduce((a, b) => a + b, 0) / xs.length), p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1)) };
};

/** A page on a stand-in engine in `mode` whose frames the check sends itself, through window.__emit. */
async function hostPage(openPage, baseUrl, settle, mode) {
  const page = await openPage();
  await page.addInitScript(
    ({ state }) => {
      const listeners = new Map();
      const emit = (id, payload) => listeners.get(id)?.forEach((fn) => fn(payload));
      window.__emit = emit;
      window.__JUCE__ = {
        initialisationData: { pluginVersion: ["1.0.0"], pluginBuild: [7], pluginCommit: ["abc1234"] },
        backend: {
          addEventListener(id, fn) {
            if (!listeners.has(id)) listeners.set(id, new Set());
            listeners.get(id).add(fn);
            return [id, fn];
          },
          removeEventListener([id, fn]) {
            listeners.get(id)?.delete(fn);
          },
          emitEvent(id, payload) {
            if (id !== "__juce__invoke") return;
            setTimeout(() => {
              emit("__juce__complete", { promiseId: payload.resultId, result: { ok: true } });
              if (payload.params[0].type === "ui.ready") emit("dfx_state", state);
            }, 5);
          },
        },
      };
    },
    { state: engineState(mode) },
  );
  await page.goto(baseUrl);
  await page.waitForSelector(`main[data-mode="${mode}"]`);
  await settle(page);
  return page;
}

/** Runs in the page: 240 frames, one per animation frame, each timed from its event to its last listener. */
async function timeFrames(bands) {
  const durations = [];
  let ppq = 0;
  const side = () => ({ bands: Array.from({ length: bands }, () => Math.round(-20 - 60 * Math.random())), min: -0.5, max: 0.5, rms: 0.2 });
  for (let n = 0; n < 240; n++) {
    ppq += 124 / 60 / 30;
    window.__emit("dfx_transport", { ppq, bpm: 124, playing: true, source: "host" });
    const frame = { input: side(), output: side(), ppq };
    const t0 = performance.now();
    window.__emit("dfx_spectrum", frame);
    durations.push(performance.now() - t0);
    await new Promise((r) => requestAnimationFrame(r));
  }
  return durations.slice(10);
}

/** Runs in the page: regions of the spectrogram, in shares of its width and height: how light they are, and the share of their pixels that are the input's ghost. */
function regions(boxes) {
  const canvas = document.querySelector("[data-spectrogram] canvas");
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  return boxes.map(([x0, x1, y0, y1]) => {
    let light = 0;
    let ghost = 0;
    let stereo = 0;
    let n = 0;
    for (let y = Math.floor(y0 * height); y < Math.floor(y1 * height); y += 2)
      for (let x = Math.floor(x0 * width); x < Math.floor(x1 * width); x += 2) {
        const p = (y * width + x) * 4;
        const [r, g, b] = [data[p], data[p + 1], data[p + 2]];
        light += (r + g + b) / 3;
        // The output's teal has a little more green than blue; the input's grey-blue ghost more
        // blue than green; the stereo tint's lime far more green than blue.
        if (b > g + 6 && r + g + b > 60) ghost++;
        if (g > b + 40 && r + g + b > 60) stereo++;
        n++;
      }
    const round = (x) => Math.round(x * 1000) / 1000;
    return { light: round(light / n), ghost: round(ghost / n), stereo: round(stereo / n) };
  });
}

export async function spectrogramChecks({ openPage, baseUrl, check, settle }) {
  const frameTimes = {};
  for (const mode of ["single", "step"]) {
    const page = await hostPage(openPage, baseUrl, settle, mode);
    const s = stats(await page.evaluate(timeFrames, SPECTRUM_BANDS));
    frameTimes[mode === "single" ? "single (scroll)" : "step (sweep)"] = s;
    check(`a frame costs under ${BUDGET_MS} ms in ${mode} at ${page.viewportSize().width}x${page.viewportSize().height}, device scale 2 (mean ${s.mean}, p95 ${s.p95}, max ${s.max} ms)`, s.p95 < BUDGET_MS && s.mean < BUDGET_MS / 2, JSON.stringify(s));
    await page.close();
  }

  // The main thread's whole work per animation frame while the mock plays, from Chrome's own counter.
  const page = await openPage();
  await page.goto(`${baseUrl}?play=1`);
  await page.waitForSelector("main[data-mode]");
  await settle(page);
  await page.waitForTimeout(500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const busy = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration").value;
  const before = await busy();
  const rafs = await page.evaluate(() => new Promise((resolve) => {
    let n = 0;
    const end = performance.now() + 3000;
    const tick = () => (performance.now() < end ? (n++, requestAnimationFrame(tick)) : resolve(n));
    requestAnimationFrame(tick);
  }));
  const perFrame = Math.round((((await busy()) - before) * 1000 / rafs) * 1000) / 1000;
  frameTimes["main thread per animation frame, mock playing"] = { frames: rafs, mean: perFrame };
  check(`the main thread works under ${BUDGET_MS} ms per animation frame while the mock plays (${perFrame} ms over ${rafs} frames)`, perFrame < BUDGET_MS, String(perFrame));

  await page.close();

  // It fills from the right: 1.5 s into its 6, the right edge has sound and the left half is still black.
  const fresh = await openPage();
  await fresh.goto(`${baseUrl}?play=1`);
  await fresh.waitForSelector("main[data-mode]");
  await fresh.waitForTimeout(1500);
  const [right, left] = await fresh.evaluate(regions, [
    [0.95, 1, 0, 1],
    [0, 0.5, 0, 1],
  ]);
  check("the picture scrolls in from the right while it plays", right.light > 20 && left.light < 12, JSON.stringify({ right, left }));

  // A low-pass: the highs the filter takes show as the input's grey-blue ghost, where none was. The
  // ghost covers only what the input played there (hats, claps, the kick's click): about a tenth
  // of the region, against none before the turn.
  const highs = (x0, x1) => [x0, x1, 0.02, 0.3];
  const [unfiltered] = await fresh.evaluate(regions, [highs(0.9, 1)]);
  await fresh.locator('[data-param="filter.amount"]').focus();
  for (let i = 0; i < 3; i++) await fresh.keyboard.press("Shift+ArrowLeft");
  await fresh.waitForTimeout(1500);
  const [after] = await fresh.evaluate(regions, [highs(0.92, 1)]);
  check("a low-pass turns the highs it takes into the input's grey-blue ghost", unfiltered.ghost < 0.005 && after.ghost > 0.05, JSON.stringify({ unfiltered, after }));
  await fresh.close();

  // BYPASS: the output is the input, so no ghost anywhere; without it, LO-FI's low-pass leaves one
  // over its highs (a few hundredths of the picture's right third).
  const ghostOf = async (query) => {
    const p = await openPage();
    await p.goto(`${baseUrl}${query}`);
    await p.waitForSelector("main[data-mode]");
    await p.waitForTimeout(2000);
    const [wide] = await p.evaluate(regions, [[0.7, 1, 0, 1]]);
    await p.close();
    return wide;
  };
  const [bypassed, lofi] = await Promise.all([ghostOf("?play=1&preset=LO-FI&bypass=1"), ghostOf("?play=1&preset=LO-FI")]);
  check("under BYPASS the picture is the input alone, without a ghost", bypassed.ghost < 0.002 && lofi.ghost > 0.015, JSON.stringify({ bypassed, lofi }));

  // PAN and WIDTH show in the stereo tint: the loop's hats and pad are wide, its kick and bass mono.
  // WIDTH 2 tints more of the picture than WIDTH 1, WIDTH 0 none of it, and a hard pan tints the lows too.
  const [narrow, normal, wide, panned] = await Promise.all(
    ["?play=1&set=pan.a:0", "?play=1", "?play=1&set=pan.a:2", "?play=1&set=pan.amount:-1"].map((q) => ghostOf(q)),
  );
  check(
    "WIDTH 0 drains the stereo tint, WIDTH 2 spreads it past WIDTH 1, a hard pan lights the mono lows",
    narrow.stereo < 0.002 && normal.stereo > 0.02 && wide.stereo > normal.stereo * 1.3 && panned.stereo > normal.stereo,
    JSON.stringify({ narrow, normal, wide, panned }),
  );

  // STEP FX: the sweep writes on the column of the step the grid's playhead marks.
  const step = await openPage();
  await step.goto(`${baseUrl}?mode=step&dice=11&play=1`);
  await step.waitForSelector('main[data-mode="step"]');
  await step.waitForTimeout(1500);
  const where = await step.evaluate(() => {
    const head = document.querySelectorAll("[data-spectrogram] canvas")[1];
    const ctx = head.getContext("2d");
    const row = ctx.getImageData(0, Math.floor(head.height / 2), head.width, 1).data;
    let x = -1;
    for (let i = 0; i < head.width; i++) if (row[i * 4] > 200 && row[i * 4 + 1] > 120 && row[i * 4 + 1] < 190 && row[i * 4 + 2] < 60) x = i;
    const box = head.getBoundingClientRect();
    const indicator = document.querySelector("[data-step-indicator]").getBoundingClientRect();
    return { head: box.left + x / devicePixelRatio, left: indicator.left, width: indicator.width, found: x >= 0 };
  });
  const off = where.head - where.left;
  check("in STEP FX the sweep writes on the playing step's column of the grid", where.found && off > -where.width && off < 2 * where.width, JSON.stringify(where));
  await step.close();
  return frameTimes;
}
