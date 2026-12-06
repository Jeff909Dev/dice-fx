/**
 * The pure parts of shots-real.mjs, unit-tested in shots-real-lib.test.mjs: what a run may number
 * and pair, which of the user's files it guards, the settings that open no audio device, the steps file
 * it assembles, the screen watch's fault rule, and what the app's log and settings say after a run.
 */
import { NAME, PRODUCT } from "../../shared/product.mjs";

/** The shot numbers a real run may use. Chromium's shots (npm run shots) are 01 to 30. */
export const RANGE = [60, 69];

/** Real shot -> the Chromium shot of the same state (ui/shots), for compare/. */
export const PAIRS = {
  "60-real-single-playing": "10-single-playing",
  "61-real-preset-menu": "25-preset-menu",
  "62-real-single-preset-lofi": "11-single-preset-lofi",
  "63-real-step-playing": "22-step-playing",
  "64-real-min-size-single": "27-min-size-single",
  "65-real-min-size-step": "28-min-size-step",
};

/**
 * the user's files of the plugin, relative to their home: hashed whole before and after a run, and any
 * change fails it. Only the places the Standalone and its WebKit write, under its name and under
 * the names it had before: ~/Library/Caches/<name> belongs to the host checks of other tools,
 * which a dry run caught writing there mid-run.
 */
export const GUARDED = [
  ...[NAME, ...PRODUCT.previous].flatMap((name) => [`Library/Application Support/${name}.settings`, `Library/Application Support/${name}`]),
  "Library/Preferences/com.stepista.dicefx.plist",
  "Library/WebKit/com.stepista.dicefx",
  "Library/HTTPStorages/com.stepista.dicefx",
  "Library/HTTPStorages/com.stepista.dicefx.binarycookies",
  "Library/Caches/com.stepista.dicefx",
  "Library/Saved Application State/com.stepista.dicefx.savedState",
];

/**
 * the user's log folder of the plugin. Every instance on this Mac writes there (Live, auval, another check's
 * host), so a hash of it fails a run for nothing (a dry run caught auval's lines landing mid-run).
 * The run's app writes "steps: " lines that no other instance writes: the log may not gain one.
 */
export const USER_LOGS = `Library/Logs/${NAME}`;
export const hookLines = (log) => log.split("\n").filter((line) => /^steps: /.test(line)).length;

/** Where the Standalone keeps its settings and its log, inside a home. */
export const SETTINGS_FILE = `Library/Application Support/${NAME}.settings`;
export const LOG_FILE = `Library/Logs/${NAME}/${NAME}.log`;

/** The JUCE Standalone's settings naming no audio device: it opens none (AudioDeviceManager::setAudioDeviceSetup). */
export const NO_AUDIO_SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>

<PROPERTIES>
  <VALUE name="audioSetup">
    <DEVICESETUP deviceType="CoreAudio" audioOutputDeviceName="" audioInputDeviceName=""/>
  </VALUE>
</PROPERTIES>
`;

/** What differs between two listings of the user's files ({ path: hash }). */
export function changes(before, after) {
  const out = [];
  for (const [path, value] of Object.entries(before)) if (after[path] !== value) out.push(`${after[path] === undefined ? "removed" : "changed"}: ${path}`);
  for (const path of Object.keys(after)) if (!(path in before)) out.push(`added: ${path}`);
  return out;
}

/**
 * The file DICEFX_STEPS names: the kit, the audit and the steps as source text (no imports, no
 * closures), run once in the page. `helpers` maps names to pure functions the kit hands the steps.
 * It ends in `void 0` so evaluateJavascript gets a value it can return.
 */
export function stepsSource({ kit, audit, steps, helpers = {}, range, config }) {
  const named = Object.entries(helpers).map(([name, fn]) => `${JSON.stringify(name)}: (${fn.toString()})`);
  return `(() => {
  const t = (${kit.toString()})(${audit.toString()}, ${JSON.stringify(range)}, { ${named.join(", ")} });
  (${steps.toString()})(t, ${JSON.stringify(config)}).then(() => t.quit(), (e) => t.fail(e));
})();
void 0;
`;
}

/**
 * The values a factory preset gives explicitly, as the controls that show them: [{ param, value }],
 * on/off as 0 or 1. What a preset leaves out is the spec's default, which the goldens pin.
 */
export function presetControls(file, name) {
  const preset = file.presets.find((p) => p.name === name);
  if (!preset) throw new Error(`no preset ${name}`);
  return Object.entries(preset.single).flatMap(([kind, slot]) =>
    Object.entries(slot).map(([field, value]) => ({ param: `${kind}.${field}`, value: typeof value === "boolean" ? Number(value) : value })),
  );
}

/**
 * One sample of the screen watch against the user: `sample` is { front: { pid, name }, windows, displays }
 * with every on-screen window of the app's process and every display, in global top-left points.
 * Faults: the app became the frontmost one, or one of its windows that is not fully transparent
 * covers part of a display.
 */
export function screenFaults(sample, pid, app) {
  const faults = [];
  if (sample.front?.pid === pid) faults.push(`${app} became the frontmost app`);
  for (const w of sample.windows ?? []) {
    if (!(w.alpha > 0)) continue;
    const meets = (sample.displays ?? []).some((d) => w.x < d.x + d.width && w.x + w.width > d.x && w.y < d.y + d.height && w.y + w.height > d.y);
    if (meets) faults.push(`a ${app} window showed on the user's screen at ${w.x},${w.y} ${w.width}x${w.height}`);
  }
  return faults;
}

/**
 * Folds the screen watch's samples, each with the ms since the run started: the frontmost app
 * before, every change of it with its time, and each fault once. `onFault` runs on the first one.
 */
export function screenWatch(pid, app, onFault = () => {}) {
  const seen = { samples: 0, frontBefore: null, frontChanges: [], faults: [] };
  let front = null;
  return {
    seen,
    add(sample, at) {
      seen.samples++;
      const now = sample.front?.pid === pid ? app : (sample.front?.name ?? "none");
      if (seen.frontBefore === null) seen.frontBefore = { at, name: now };
      else if (now !== front) seen.frontChanges.push({ at, name: now });
      front = now;
      const fresh = screenFaults(sample, pid, app).filter((f) => !seen.faults.some((s) => s.fault === f));
      if (fresh.length && !seen.faults.length) onFault(fresh[0]);
      seen.faults.push(...fresh.map((fault) => ({ at, fault })));
    },
  };
}

/**
 * What the app's log says went wrong. The hook logs "steps: N s of audio without a device" right
 * before DevicelessPlayer's prepareToPlay logs "prepare: ", so a "prepare: " line without one is
 * an audio device the app opened. A steps file the page could not run says so too.
 */
export function logProblems(log) {
  const problems = [];
  let announced = 0;
  for (const line of log.split("\n")) {
    if (/^steps: [\d.]+ s of audio without a device/.test(line)) announced++;
    else if (/^prepare: /.test(line)) {
      if (announced > 0) announced--;
      else problems.push(`the Standalone opened an audio device (${line})`);
    } else if (/^steps: the file did not run/.test(line)) problems.push(line);
  }
  return problems;
}

/** The Standalone wrote its settings with the plugin's state on quit: proof the hook quit cleanly. */
export const savedOnQuit = (settings) => settings.includes('name="filterState"');
