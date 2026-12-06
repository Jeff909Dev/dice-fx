/**
 * Shots of the real plugin: the built Standalone (the real engine and its WKWebView, no DAW) playing
 * its DEMO loop, driven through SINGLE and STEP FX by shots-real-steps.mjs over the DICEFX_STEPS
 * hook (plugin/src/plugin/StepsHook.h). The app takes each picture of its own web view, so nothing
 * needs Screen Recording or Accessibility permission.
 *
 *   npm run shots:real              (after `npm run build` here and `npm run plugin:build` at the root)
 *   npm run shots:real -- --dry-run everything up to spawning the app (the build checks, the user's files,
 *                                   the run's home and steps file, the screen watch sampling once),
 *                                   then the same steps file rehearsed in headless Chromium on the
 *                                   mock engine, its shots compared with Chromium's; the app never starts
 *
 * The app runs with a throwaway home (CFFIXED_USER_HOME): its settings, log and
 * WebKit data go there, and its settings name no audio device, so it opens none and never touches
 * the interface Live uses. The user's own files of the plugin are hashed before and after: any change fails
 * the run. The app never becomes the frontmost one nor shows a window: a watch samples the screen
 * every 100 ms, kills the app at the first sign of either, and logs every change of the frontmost
 * app with its time.
 *
 * Writes ui/shots-real/<60-69>-real-<state>.png, report.json, and compare/<shot>.png: the real shot
 * beside the Chromium shot of the same state (ui/shots, from `npm run shots`) and where they differ.
 * Exits 1 on a failed check or probe, a console error, a missing shot, a sign on the user's screen or a
 * change to his files.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { bundles } from "../../plugin/scripts/artefacts.mjs";
import { STEP_RATE_BEATS } from "../../shared/contract.ts";
import { auditPage } from "./audit.mjs";
import { changes, GUARDED, hookLines, USER_LOGS, LOG_FILE, logProblems, NO_AUDIO_SETTINGS, PAIRS, presetControls, RANGE, savedOnQuit, screenWatch, SETTINGS_FILE, stepsSource } from "./shots-real-lib.mjs";
import { busyPerFrame, diceFxSteps, frameStats, stepLag, testKit } from "./shots-real-steps.mjs";
import { NAME } from "../../shared/product.mjs";

const DRY = process.argv.includes("--dry-run");
const uiRoot = fileURLToPath(new URL("..", import.meta.url));
const repo = join(uiRoot, "..");
const outDir = join(uiRoot, "shots-real");
const APP = bundles(false).app;
const BIN = join(APP, `Contents/MacOS/${NAME}`);
const RUN_TIMEOUT_MS = 240_000;
/** Longer than the steps take (about a minute): they stop it themselves before they quit. */
const AUDIO_SECONDS = 180;
const ARGS = ["-AppleShowScrollBars", "Always"];

const fail = (message) => {
  console.error(`\nshots-real: ${message}\n`);
  process.exit(1);
};

// --- the user's files, before and after ------------------------------------------------------------
const home = homedir();

async function walk(path, visit) {
  const info = await stat(path).catch(() => null);
  if (!info) return;
  if (!info.isDirectory()) return visit(path, info);
  for (const entry of (await readdir(path)).sort()) await walk(join(path, entry), visit);
}

/** the user's files of the plugin hashed (GUARDED), and the steps hook's lines in his log folder (USER_LOGS). */
async function userFiles() {
  const files = {};
  for (const rel of GUARDED)
    await walk(join(home, rel), async (path) => {
      files[path] = createHash("sha256").update(await readFile(path)).digest("hex");
    });
  let lines = 0;
  await walk(join(home, USER_LOGS), async (path) => {
    lines += hookLines(await readFile(path, "utf8"));
  });
  return { files, hookLines: lines };
}

/** What a run did to the user's files: each hashed file changed, and the hook's lines his log gained. */
function userFileChanges(before, after) {
  const out = changes(before.files, after.files);
  if (after.hookLines > before.hookLines) out.push(`${join(home, USER_LOGS)} gained ${after.hookLines - before.hookLines} lines of the steps hook: the run's app wrote to the user's home`);
  return out;
}

// --- the user's screen ------------------------------------------------------------------------------
/** JXA, every 100 ms until killed: the frontmost app, every on-screen window of process `pid` and
 * every display, in global top-left points, as a line of JSON each time they change. */
const SCREEN_WATCH = `ObjC.import("AppKit");
ObjC.import("CoreGraphics");
function run(argv) {
  const pid = Number(argv[0]);
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  let last = "";
  for (;;) {
    const screens = ObjC.unwrap($.NSScreen.screens);
    const top = screens[0].frame.size.height;
    const displays = screens.map((s) => ({ x: s.frame.origin.x, y: top - s.frame.origin.y - s.frame.size.height, width: s.frame.size.width, height: s.frame.size.height }));
    const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID))) || [];
    const windows = all.filter((w) => w.kCGWindowOwnerPID === pid).map((w) => ({ x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, width: w.kCGWindowBounds.Width, height: w.kCGWindowBounds.Height, alpha: w.kCGWindowAlpha }));
    const app = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    const front = app.isNil() ? { pid: 0, name: "none" } : { pid: app.processIdentifier, name: ObjC.unwrap(app.localizedName) };
    const line = JSON.stringify({ front, windows, displays });
    if (line !== last) out.writeData($(line + "\\n").dataUsingEncoding($.NSUTF8StringEncoding));
    last = line;
    // The run loop, not delay(): NSWorkspace learns the frontmost app from notifications.
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1));
  }
}`;

/** Watches the user's screen against process `pid` (screenWatch); `onFault` runs at the first fault. */
function watchScreen(pid, onFault) {
  const started = Date.now();
  const watch = screenWatch(pid, NAME, onFault);
  const watcher = spawn("osascript", ["-l", "JavaScript", "-e", SCREEN_WATCH, String(pid)], { stdio: ["ignore", "pipe", "pipe"] });
  let buffered = "";
  let errors = "";
  watcher.stderr.on("data", (chunk) => (errors += chunk));
  watcher.stdout.on("data", (chunk) => {
    buffered += chunk;
    for (let at = buffered.indexOf("\n"); at >= 0; at = buffered.indexOf("\n")) {
      const line = buffered.slice(0, at);
      buffered = buffered.slice(at + 1);
      watch.add(JSON.parse(line), Date.now() - started);
    }
  });
  return { seen: watch.seen, startedAt: new Date(started).toISOString(), errors: () => errors.trim(), stop: () => watcher.kill() };
}

// --- one run ------------------------------------------------------------------------------------
/** The run's folder: the throwaway home with settings that name no audio device, and the steps file. */
async function prepareRun(dir) {
  const runHome = join(dir, "home");
  await mkdir(join(runHome, "Library/Application Support"), { recursive: true });
  await writeFile(join(runHome, SETTINGS_FILE), NO_AUDIO_SETTINGS);
  const presets = JSON.parse(await readFile(join(repo, "shared/presets.json"), "utf8"));
  const source = stepsSource({
    kit: testKit,
    audit: auditPage,
    steps: diceFxSteps,
    helpers: { frameStats, stepLag, busyPerFrame },
    range: RANGE,
    config: { presets: { "LO-FI": presetControls(presets, "LO-FI") }, audioSeconds: AUDIO_SECONDS, rateBeats: STEP_RATE_BEATS },
  });
  const stepsFile = join(dir, "steps.js");
  await writeFile(stepsFile, source);
  // Only this run's hooks: none inherited from the shell.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("DICEFX_")));
  const env = { ...inherited, CFFIXED_USER_HOME: runHome, DICEFX_STEPS: stepsFile };
  return { runHome, stepsFile, source, env };
}

async function runStandalone(dir, { runHome, env }) {
  const child = spawn(BIN, ARGS, { env, stdio: "ignore" });
  const started = Date.now();
  const screen = watchScreen(child.pid, () => child.kill("SIGKILL"));
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  const timer = setTimeout(() => child.kill("SIGKILL"), RUN_TIMEOUT_MS);
  const { code, signal } = await exited;
  clearTimeout(timer);
  screen.stop();
  const seconds = Math.round((Date.now() - started) / 100) / 10;

  const log = await readFile(join(runHome, LOG_FILE), "utf8").catch(() => "");
  const reportFile = join(dir, "report.json");
  // No report: the app died or hung. The run goes on, so the user's files are still checked after it.
  const report = existsSync(reportFile)
    ? JSON.parse(await readFile(reportFile, "utf8"))
    : { error: `no report (exit ${code ?? signal}). The app's log:\n${log.split("\n").slice(-30).join("\n")}`, checks: [], probes: {}, consoleErrors: [], shots: [], facts: {} };
  return { report, log, exit: code ?? signal, screen: { startedAt: screen.startedAt, ...screen.seen, watchErrors: screen.errors() }, seconds };
}

// --- the rehearsal: the same steps in headless Chromium, on the mock --------------------------
/** In the page before the app: a stand-in for JUCE's window.__JUCE__ whose dfx_command is the mock
 * engine and whose dfx_test answers each op the way the hook does, or asks Node (__rehearse). */
function rehearsalBackend() {
  const lists = new Map();
  const listeners = {
    addEventListener(id, fn) {
      if (!lists.has(id)) lists.set(id, new Map());
      const key = Symbol(id);
      lists.get(id).set(key, fn);
      return [id, key];
    },
    removeEventListener([id, key]) {
      lists.get(id)?.delete(key);
    },
    emitEvent(id, payload) {
      for (const fn of [...(lists.get(id)?.values() ?? [])]) fn(payload);
    },
  };
  // Through the property, as JUCE's emitByBackend calls it, so the steps' timing wraps it.
  const emit = (id, payload) => listeners.emitEvent(id, payload);
  let last = null;
  let saved = null;
  const mock = import("/src/bridge/mock/index.ts").then((m) => {
    const engine = m.createMockEngine({ ...m.DEFAULT_MOCK });
    engine.on("state", (s) => {
      last = s;
      emit("dfx_state", s);
    });
    engine.on("transport", (tick) => emit("dfx_transport", tick));
    engine.on("spectrum", (frame) => emit("dfx_spectrum", frame));
    return { m, engine };
  });
  const test = async (req) => {
    const { m, engine } = await mock;
    if (req.op === "audio") return { ok: true };
    if (req.op === "param") {
      const r = await engine.send({ type: "param.set", id: req.id, value: req.value });
      return r.ok ? { ok: true, value: m.paramsOf(last)[req.id] } : r;
    }
    if (req.op === "state" && req.action === "save") {
      saved = structuredClone(last);
      return { ok: true, bytes: JSON.stringify(saved).length };
    }
    if (req.op === "state" && req.action === "restore") {
      for (const [id, value] of Object.entries(m.paramsOf(saved))) await engine.send({ type: "param.set", id, value });
      const rows = Object.fromEntries(Object.entries(saved.step.rows).map(([kind, row]) => [kind, row.steps]));
      await engine.send({ type: "step.setGrid", grid: { steps: saved.step.steps, rate: saved.step.rate, rows } });
      await engine.send({ type: "transport.setBpm", bpm: saved.internalBpm });
      return { ok: true };
    }
    return window.__rehearse(req);
  };
  window.__JUCE__ = {
    initialisationData: { pluginVersion: ["1.0.0"], pluginBuild: [0], pluginCommit: ["rehearsal"], wrapper: ["Standalone"] },
    backend: {
      listeners,
      addEventListener: (id, fn) => listeners.addEventListener(id, fn),
      removeEventListener: (handle) => listeners.removeEventListener(handle),
      emitEvent(id, payload) {
        if (id !== "__juce__invoke") return;
        const { name, params, resultId } = payload;
        const answer =
          name === "dfx_command" ? mock.then(({ engine }) => engine.send(params[0])) : name === "dfx_test" ? test(params[0]) : Promise.resolve({ ok: false, error: `no native function ${name}` });
        // JUCE answers from a later evaluateJavascript, never in the same task.
        answer.then(
          (result) => setTimeout(() => emit("__juce__complete", { promiseId: resultId, result }), 0),
          (error) => setTimeout(() => emit("__juce__complete", { promiseId: resultId, result: { ok: false, error: String(error) } }), 0),
        );
      },
    },
  };
}

/** Runs `source` in headless Chromium on the mock as the hook runs it in the app; shots land in `dir`. */
async function rehearse(source, dir) {
  const { createServer } = await import("vite");
  const server = await createServer({ root: uiRoot, logLevel: "error", server: { port: 4339, strictPort: false } });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 976, height: 448 }, deviceScaleFactor: 2 });
    const consoleErrors = [];
    page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
    page.on("pageerror", (e) => consoleErrors.push(String(e)));
    let finish;
    const quit = new Promise((resolve) => (finish = resolve));
    await page.exposeBinding("__rehearse", async (_source, req) => {
      if (req.op === "mouse") {
        if (req.system) return { ok: true };   // no system queue here: nothing reaches the page, as in the app
        await page.mouse.move(req.x, req.y);
        if (req.type === "down") await page.mouse.down();
        if (req.type === "up") await page.mouse.up();
        return { ok: true };
      }
      if (req.op === "snapshot") {
        await page.screenshot({ path: join(dir, `${req.name}.png`) });
        return { ok: true };
      }
      if (req.op === "resize") {
        await page.setViewportSize({ width: req.width, height: req.height });
        return { ok: true };
      }
      if (req.op === "quit") {
        finish(req.report);
        return { ok: true };
      }
      return { ok: false, error: `the rehearsal has no op ${req.op}` };
    });
    await page.addInitScript(rehearsalBackend);
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector("main[data-mode]");
    await page.addScriptTag({ content: source });
    const report = await Promise.race([quit, new Promise((resolve) => setTimeout(() => resolve({ error: "the rehearsal timed out", checks: [], probes: {}, consoleErrors: [], shots: [] }), RUN_TIMEOUT_MS))]);
    report.consoleErrors.push(...consoleErrors.filter((e) => !report.consoleErrors.includes(e)));
    return report;
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- side by side with the Chromium shots ------------------------------------------------------
/** Each pair as one picture in `into`: real, Chromium, and the pixels that differ in red. Returns the share that differs. */
async function compare(pairs, from, into) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1800, height: 600 } });
  const results = {};
  await mkdir(into, { recursive: true });
  for (const [real, mock] of Object.entries(pairs)) {
    const realFile = join(from, `${real}.png`);
    const mockFile = join(uiRoot, "shots", `${mock}.png`);
    if (!existsSync(realFile) || !existsSync(mockFile)) continue;
    const url = async (f) => `data:image/png;base64,${(await readFile(f)).toString("base64")}`;
    const share = await page.evaluate(
      async ([a, b, labels]) => {
        const load = (src) => new Promise((r) => Object.assign(new Image(), { src, onload: (e) => r(e.target) }));
        const [ra, rb] = await Promise.all([load(a), load(b)]);
        // At the Chromium shot's size: a 1x display gives the real shot half its pixels.
        const w = rb.width;
        const h = rb.height;
        const pixels = (img) => {
          const c = new OffscreenCanvas(w, h);
          const ctx = c.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          return ctx.getImageData(0, 0, w, h);
        };
        const pa = pixels(ra);
        const pb = pixels(rb);
        const diff = new ImageData(w, h);
        let differing = 0;
        for (let i = 0; i < pa.data.length; i += 4) {
          const d = Math.abs(pa.data[i] - pb.data[i]) + Math.abs(pa.data[i + 1] - pb.data[i + 1]) + Math.abs(pa.data[i + 2] - pb.data[i + 2]);
          const grey = (pb.data[i] + pb.data[i + 1] + pb.data[i + 2]) / 12;
          if (d > 48) differing++;
          diff.data.set(d > 48 ? [255, 40, 40, 255] : [grey, grey, grey, 255], i);
        }
        const scale = 0.5;
        const canvas = document.createElement("canvas");
        canvas.width = w * scale * 3 + 40;
        canvas.height = h * scale + 28;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#fff";
        ctx.font = "16px sans-serif";
        const dc = new OffscreenCanvas(w, h);
        dc.getContext("2d").putImageData(diff, 0, 0);
        [ra, rb, dc].forEach((img, k) => {
          ctx.drawImage(img, 0, 0, img.width, img.height, k * (w * scale + 20), 28, w * scale, h * scale);
          ctx.fillText(labels[k], k * (w * scale + 20) + 4, 20);
        });
        document.body.replaceChildren(canvas);
        document.body.style.margin = "0";
        return differing / (w * h);
      },
      [await url(realFile), await url(mockFile), [`${real} (WKWebView)`, `${mock} (Chromium, mock)`, "differs"]],
    );
    await page.setViewportSize(await page.evaluate(() => ({ width: document.querySelector("canvas").width, height: document.querySelector("canvas").height })));
    await page.locator("canvas").screenshot({ path: join(into, `${real}.png`) });
    results[real] = { chromium: mock, differs: Math.round(share * 1000) / 10 };
  }
  await browser.close();
  return results;
}

/** What a run's report says is wrong: every failed check and probe, the console, the step that threw, a shot not taken or failing a design rule. */
function reportProblems(name, report, shotsDir) {
  const problems = [];
  if (report.error) problems.push(`${name}: ${report.error}`);
  if (report.facts?.sizeError) problems.push(`${name}: ${report.facts.sizeError}`);
  for (const c of report.checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${name}: ${c.name}${c.ok ? "" : ` (${c.detail})`}`);
  problems.push(...report.checks.filter((c) => !c.ok).map((c) => `${name}: ${c.name} (${c.detail})`));
  for (const [probe, p] of Object.entries(report.probes ?? {})) {
    console.log(`${p.ok === null ? "data" : p.ok ? "ok  " : "FAIL"} ${name}: probe ${probe} ${JSON.stringify(p)}`);
    if (p.ok === false) problems.push(`${name}: probe ${probe}`);
  }
  problems.push(...report.consoleErrors.map((e) => `${name}: console error ${e}`));
  for (const [what, s] of Object.entries(report.frameTimes ?? {})) console.log(`${name}: ${what}: ${JSON.stringify(s)}`);
  for (const shot of report.shots) {
    if (!existsSync(join(shotsDir, `${shot.name}.png`))) problems.push(`${name}: ${shot.name}: no picture`);
    console.log(`${name}: shot ${shot.name}: amber ${shot.amberNodes.length}, canvases ${shot.canvases.exact}/${shot.canvases.total} exact, off-grid ${shot.offGridCount}, min contrast ${shot.contrast.min}`);
    // The design rules shots.mjs checks on the mock, here on what the web view drew.
    const rules = [
      ["every canvas maps 1:1 to device pixels", shot.canvases.exact === shot.canvases.total, JSON.stringify(shot.canvases.misses)],
      ["controls on the 4 px grid", shot.offGridCount === 0, shot.offGrid.join("; ")],
      ["no text under 3:1", shot.contrast.below3.length === 0, JSON.stringify(shot.contrast.below3.slice(0, 5))],
      ["no text under 10 px", shot.tooSmall.length === 0, shot.tooSmall.join("; ")],
      ["nothing is clipped", shot.clipped.length === 0, shot.clipped.join("; ")],
      ["no native scrollbar", shot.scrollbars.length === 0, shot.scrollbars.join("; ")],
    ];
    for (const [rule, ok, detail] of rules) if (!ok) problems.push(`${name}: ${shot.name}: ${rule} (${detail})`);
  }
  for (const real of Object.keys(PAIRS)) if (!report.shots.some((s) => s.name === real)) problems.push(`${name}: ${real}: not taken`);
  return problems;
}

// --- the run -----------------------------------------------------------------------------------
if (!existsSync(BIN)) fail(`no Standalone at ${APP}: run \`npm run plugin:build\` at the repo root first`);
const shipped = await readFile(join(APP, "Contents/Resources/webapp/index.html")).catch(() => null);
const built = await readFile(join(uiRoot, "dist/index.html")).catch(() => null);
if (!shipped || !built || !shipped.equals(built)) fail("the Standalone does not carry this ui/dist: run `npm run build` here, then `npm run plugin:build` at the root");

const before = await userFiles();
const work = await mkdtemp(join(tmpdir(), "dicefx-shots-real-"));
const run = await prepareRun(work);
console.log(`run folder ${work}`);
console.log(`would run: ${BIN} ${ARGS.join(" ")}`);
console.log(`  with CFFIXED_USER_HOME=${run.runHome} DICEFX_STEPS=${run.stepsFile}, no other DICEFX_ variable, stdio ignored, killed after ${RUN_TIMEOUT_MS / 1000} s`);
console.log(`  settings ${join(run.runHome, SETTINGS_FILE)}: no audio device; steps file ${run.source.length} bytes`);
console.log(`the user's files: ${Object.keys(before.files).length} hashed in ${GUARDED.length} places, and ${join(home, USER_LOGS)} watched for the hook's lines (${before.hookLines} now)`);

if (DRY) {
  const problems = [];
  try {
    new Function(run.source);
    console.log("ok   the steps file parses");
  } catch (e) {
    problems.push(`the steps file does not parse: ${e.message}`);
  }
  // The screen watch, against this node process (no app, no window): it must see the displays and the frontmost app.
  const screen = watchScreen(process.pid, (f) => problems.push(`the screen watch faulted on node itself: ${f}`));
  await new Promise((r) => setTimeout(r, 1500));
  screen.stop();
  const sample = screen.seen;
  console.log(`${sample.samples > 0 ? "ok  " : "FAIL"} the screen watch sampled ${sample.samples} time(s): frontmost ${sample.frontBefore?.name ?? "none"}${sample.frontChanges.length ? `, then ${sample.frontChanges.map((c) => `${c.name} at ${c.at} ms`).join(", ")}` : ""}${screen.errors() ? ` (osascript: ${screen.errors()})` : ""}`);
  if (sample.samples === 0) problems.push(`the screen watch reported nothing${screen.errors() ? `: ${screen.errors()}` : ""}`);

  console.log("\nrehearsal: the same steps file in headless Chromium on the mock engine");
  const shots = join(work, "rehearsal");
  await mkdir(shots);
  const started = Date.now();
  const report = await rehearse(run.source, shots);
  console.log(`rehearsal: ${Math.round((Date.now() - started) / 100) / 10} s, phases ${report.phases?.map((p) => `${p.name.split(":")[0]} ${p.ok ? "ok" : `FAILED (${p.error})`}`).join("; ")}`);
  problems.push(...reportProblems("rehearsal", report, shots));
  const comparison = await compare(PAIRS, shots, join(shots, "compare"));
  for (const [real, r] of Object.entries(comparison)) console.log(`rehearsal: compare ${real} vs ${r.chromium}: ${r.differs} % of pixels differ`);
  await writeFile(join(work, "rehearsal-report.json"), `${JSON.stringify({ ...report, comparison }, null, 2)}\n`);

  const changed = userFileChanges(before, await userFiles());
  for (const c of changed) problems.push(`the user's files: ${c}`);
  console.log(`the user's files: ${Object.keys(before.files).length} checked, ${changed.length ? `${changed.length} CHANGED` : "none changed"}`);
  console.log(`\ndry run: the app was not started. The rehearsal's shots, compare/ and report stay in ${shots} and ${work}.`);
  if (problems.length) fail(`${problems.length} problems:\n${problems.join("\n")}`);
  process.exit(0);
}

const result = await runStandalone(work, run);
const changed = userFileChanges(before, await userFiles());

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const { report, screen } = result;
console.log(`standalone: ${result.seconds} s, exit ${result.exit}; frontmost app ${screen.frontBefore?.name ?? "unknown"}${screen.frontChanges.length ? `, then ${screen.frontChanges.map((c) => `${c.name} at ${c.at} ms`).join(", ")}` : " all along"}`);
const problems = [];
if (screen.samples === 0) problems.push(`the screen watch reported nothing${screen.watchErrors ? `: ${screen.watchErrors}` : ""}`);
problems.push(...screen.faults.map((f) => `the user's screen at ${f.at} ms: ${f.fault}`));
for (const shot of report.shots) if (existsSync(join(work, `${shot.name}.png`))) await copyFile(join(work, `${shot.name}.png`), join(outDir, `${shot.name}.png`));
problems.push(...reportProblems("standalone", report, outDir));
const logged = logProblems(result.log);
problems.push(...logged);
const settings = await readFile(join(run.runHome, SETTINGS_FILE), "utf8").catch(() => "");
if (!savedOnQuit(settings)) problems.push(`the Standalone did not save its state on quit (exit ${result.exit})`);
console.log(`standalone: ${result.log.match(/^steps: done, (\d+) mouse events from macOS ignored/m)?.[1] ?? "?"} mouse events from macOS ignored`);
for (const c of changed) problems.push(`the user's files: ${c}`);

const comparison = await compare(PAIRS, outDir, join(outDir, "compare"));
const out = {
  app: APP,
  command: { bin: BIN, args: ARGS, env: { CFFIXED_USER_HOME: run.runHome, DICEFX_STEPS: run.stepsFile } },
  work,
  userFiles: { hashed: Object.keys(before.files).length, places: GUARDED, logsWatched: join(home, USER_LOGS), changed },
  screen,
  exit: result.exit,
  seconds: result.seconds,
  log: { problems: logged, lines: result.log.split("\n").filter((l) => /^(steps|prepare|instance|editor|state): /.test(l)) },
  comparison,
  problems,
  ...report,
};
await writeFile(join(outDir, "report.json"), `${JSON.stringify(out, null, 2)}\n`);
console.log(`the user's files: ${Object.keys(before.files).length} checked, ${changed.length ? `${changed.length} CHANGED` : "none changed"}`);
for (const [real, r] of Object.entries(comparison)) console.log(`compare ${real} vs ${r.chromium}: ${r.differs} % of pixels differ`);
if (problems.length) fail(`${problems.length} problems (the run folder stays: ${work}):\n${problems.join("\n")}`);
await rm(work, { recursive: true, force: true });
console.log(`\n${report.shots.length} real shots in ${outDir}`);
