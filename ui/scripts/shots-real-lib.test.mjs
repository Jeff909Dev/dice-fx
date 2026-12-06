// The parts of `npm run shots:real` that can be proven without starting the app: what it numbers
// and pairs, the files it guards, the steps file it writes, the screen watch's fault rule, and what
// it reads in the app's log and settings afterwards.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolvePreset } from "@shared/presets";
import { describe, expect, it } from "vitest";
import { changes, GUARDED, hookLines, USER_LOGS, LOG_FILE, logProblems, NO_AUDIO_SETTINGS, PAIRS, presetControls, RANGE, savedOnQuit, screenFaults, screenWatch, SETTINGS_FILE, stepsSource } from "./shots-real-lib.mjs";
import { busyPerFrame, frameStats, stepLag } from "./shots-real-steps.mjs";
import { NAME } from "../../shared/product.mjs";

const presets = JSON.parse(readFileSync(fileURLToPath(new URL("../../shared/presets.json", import.meta.url)), "utf8"));

describe("the shots", () => {
  it("number each real shot inside 60-69, once, and pair it with a Chromium shot that exists", () => {
    const numbers = Object.keys(PAIRS).map((name) => Number(name.match(/^(\d+)-real-/)?.[1]));
    expect(numbers.every((n) => n >= RANGE[0] && n <= RANGE[1])).toBe(true);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(RANGE[0]).toBeGreaterThan(30);
    for (const chromium of Object.values(PAIRS)) expect(existsSync(fileURLToPath(new URL(`../shots/${chromium}.png`, import.meta.url))), chromium).toBe(true);
  });

  it("cover SINGLE playing, the preset menu, LO-FI from it, STEP FX playing, and both modes at the minimum size", () => {
    expect(Object.values(PAIRS).sort()).toEqual(["10-single-playing", "11-single-preset-lofi", "22-step-playing", "25-preset-menu", "27-min-size-single", "28-min-size-step"]);
  });
});

describe("the user's files", () => {
  it("hash the Standalone's settings, its preferences and WebKit's data, all inside his home", () => {
    for (const place of [SETTINGS_FILE, "Library/Preferences/com.stepista.dicefx.plist", "Library/WebKit/com.stepista.dicefx", "Library/Caches/com.stepista.dicefx"]) expect(GUARDED).toContain(place);
    expect(GUARDED.every((p) => !p.startsWith("/") && !p.startsWith("~"))).toBe(true);
  });

  it("watch his log folder for the hook's own lines, not its hash: any copy of the plugin on the Mac (Live, auval) writes there", () => {
    expect(LOG_FILE.startsWith(`${USER_LOGS}/`)).toBe(true);
    expect(GUARDED).not.toContain(USER_LOGS);
    expect(hookLines("instance: AudioUnit in auvaltool\nprepare: 11025 Hz, 4096 samples\n")).toBe(0);
    expect(hookLines("instance: Standalone in Unknown\nsteps: running /x/steps.js\nsteps: 180 s of audio without a device\nprepare: 48000 Hz, 512 samples\n")).toBe(2);
  });

  it("report each file added, removed or changed between two listings", () => {
    const before = { a: "1", b: "2", c: "3" };
    const after = { a: "1", b: "9", d: "4" };
    expect(changes(before, after)).toEqual(["changed: b", "removed: c", "added: d"]);
    expect(changes(before, { ...before })).toEqual([]);
  });
});

describe("the run's settings", () => {
  it("name no audio device, in the Standalone's audioSetup", () => {
    expect(NO_AUDIO_SETTINGS).toMatch(/<VALUE name="audioSetup">\s*<DEVICESETUP [^>]*audioOutputDeviceName=""[^>]*audioInputDeviceName=""/);
  });

  it("show a clean quit only when the Standalone saved the plugin's state", () => {
    expect(savedOnQuit(`${NO_AUDIO_SETTINGS.replace("</PROPERTIES>", '  <VALUE name="filterState" val="abc"/>\n</PROPERTIES>')}`)).toBe(true);
    expect(savedOnQuit(NO_AUDIO_SETTINGS)).toBe(false);
  });
});

describe("the steps file", () => {
  const kit = function (audit, range, pure) {
    return {
      quit: () => (globalThis.__steps = { quit: true, audit: audit(), range, pure: Object.keys(pure), double: pure.double(21) }),
      fail: (e) => (globalThis.__steps = { fail: String(e?.message ?? e) }),
    };
  };
  const run = async (steps, config = {}) => {
    globalThis.__steps = undefined;
    const source = stepsSource({ kit, audit: () => "audited", steps, helpers: { double: (x) => x * 2 }, range: RANGE, config });
    new Function(source)();
    await new Promise((r) => setTimeout(r, 0));
    return { source, result: globalThis.__steps };
  };

  it("runs the steps with the kit, the audit, the range, the helpers and the config, then quits", async () => {
    const { source, result } = await run(async (t, config) => {
      globalThis.__config = config;
    }, { presets: { "LO-FI": [{ param: "drive.amount", value: 0.2 }] }, audioSeconds: 180 });
    expect(result).toEqual({ quit: true, audit: "audited", range: RANGE, pure: ["double"], double: 42 });
    expect(globalThis.__config).toEqual({ presets: { "LO-FI": [{ param: "drive.amount", value: 0.2 }] }, audioSeconds: 180 });
    expect(source.trimEnd().endsWith("void 0;")).toBe(true);
  });

  it("hands a step that throws to the kit's fail, which quits with the error", async () => {
    const { result } = await run(async () => {
      throw new Error("no preset menu");
    });
    expect(result).toEqual({ fail: "no preset menu" });
  });
});

describe("a preset's controls", () => {
  it("are the values LO-FI gives, each as its resolved chain has it", () => {
    const controls = presetControls(presets, "LO-FI");
    expect(controls).toContainEqual({ param: "filter.amount", value: -0.35 });
    expect(controls.length).toBe(7);
    const chain = resolvePreset("LO-FI");
    for (const { param, value } of controls) {
      const [kind, field] = param.split(".");
      expect(Number(chain[kind][field]), param).toBe(value);
    }
  });

  it("do not exist for a preset that does not", () => {
    expect(() => presetControls(presets, "NOPE")).toThrow(/no preset NOPE/);
  });
});

describe("the screen watch", () => {
  const PID = 4242;
  const displays = [
    { x: 0, y: 0, width: 1512, height: 982 },
    { x: 1512, y: -200, width: 2560, height: 1440 },
  ];
  const sample = (front, windows = []) => ({ front, windows, displays });
  const editor = { pid: 100, name: "Editor" };
  const live = { pid: 200, name: "Live" };

  it("faults when the app is the frontmost one", () => {
    expect(screenFaults(sample({ pid: PID, name: NAME }), PID, NAME)).toEqual([`${NAME} became the frontmost app`]);
  });

  it("faults on a window the user could see on any display, and on none that is transparent or off every display", () => {
    const window = { x: 200, y: 100, width: 1000, height: 668, alpha: 1 };
    expect(screenFaults(sample(editor, [window]), PID, NAME)).toEqual([`a ${NAME} window showed on the user's screen at 200,100 1000x668`]);
    expect(screenFaults(sample(editor, [{ ...window, x: 2000, y: 900 }]), PID, NAME)).toHaveLength(1);
    expect(screenFaults(sample(editor, [{ ...window, alpha: 0 }]), PID, NAME)).toEqual([]);
    expect(screenFaults(sample(editor, [{ ...window, x: -5000 }]), PID, NAME)).toEqual([]);
    expect(screenFaults(sample(editor), PID, NAME)).toEqual([]);
  });

  it("logs the frontmost app before the run and every change with its time, and stops the run at the first fault only", () => {
    const stops = [];
    const watch = screenWatch(PID, NAME, (f) => stops.push(f));
    watch.add(sample(editor), 0);
    watch.add(sample(editor, [{ x: 0, y: 0, width: 10, height: 10, alpha: 0 }]), 100);
    watch.add(sample(live), 1500);
    watch.add(sample({ pid: PID, name: NAME }), 2300);
    watch.add(sample({ pid: PID, name: NAME }, [{ x: 0, y: 0, width: 10, height: 10, alpha: 1 }]), 2400);
    watch.add(sample(editor), 2500);
    expect(watch.seen.samples).toBe(6);
    expect(watch.seen.frontBefore).toEqual({ at: 0, name: "Editor" });
    expect(watch.seen.frontChanges).toEqual([
      { at: 1500, name: "Live" },
      { at: 2300, name: NAME },
      { at: 2500, name: "Editor" },
    ]);
    expect(watch.seen.faults).toEqual([
      { at: 2300, fault: `${NAME} became the frontmost app` },
      { at: 2400, fault: `a ${NAME} window showed on the user's screen at 0,0 10x10` },
    ]);
    expect(stops).toEqual([`${NAME} became the frontmost app`]);
  });

  it("keeps quiet while the user's own apps take turns in front", () => {
    const stops = [];
    const watch = screenWatch(PID, NAME, (f) => stops.push(f));
    for (const [i, front] of [editor, live, editor].entries()) watch.add(sample(front), i * 1000);
    expect(watch.seen.faults).toEqual([]);
    expect(stops).toEqual([]);
    expect(watch.seen.frontChanges.map((c) => c.name)).toEqual(["Live", "Editor"]);
  });
});

describe("the app's log", () => {
  it("passes a prepareToPlay the hook announced as its deviceless audio", () => {
    expect(logProblems("instance: Standalone in Unknown\nsteps: running /x/steps.js\nsteps: 180 s of audio without a device\nprepare: 48000 Hz, 512 samples\nsteps: done, 0 mouse events from macOS ignored\n")).toEqual([]);
  });

  it("calls any other prepareToPlay an audio device the app opened", () => {
    expect(logProblems("prepare: 44100 Hz, 512 samples\n")).toEqual(["the Standalone opened an audio device (prepare: 44100 Hz, 512 samples)"]);
    expect(logProblems("steps: 180 s of audio without a device\nprepare: 48000 Hz, 512 samples\nprepare: 44100 Hz, 256 samples\n")).toHaveLength(1);
  });

  it("says when the page could not run the steps file", () => {
    expect(logProblems("steps: the file did not run: SyntaxError\n")).toEqual(["steps: the file did not run: SyntaxError"]);
  });
});

describe("the measures taken in the page", () => {
  it("frameStats reports frames, mean and the 50th and 95th percentiles as Chromium's check does", () => {
    const ms = Array.from({ length: 100 }, (_, i) => i / 10);
    expect(frameStats(ms)).toEqual({ frames: 100, mean: 4.95, p50: 5, p95: 9.5, max: 9.9 });
    expect(frameStats([])).toEqual({ frames: 0, mean: null, p50: null, p95: null, max: null });
  });

  it("stepLag puts a head inside the amber step within half a step, and one a step behind at about one", () => {
    const grid = { steps: 16, gridLeft: 100, gridWidth: 640 };
    expect(stepLag({ ...grid, indicatorLeft: 100 + 5 * 40, headX: 100 + 5 * 40 + 30 })).toEqual({ indicatorStep: 5, headStep: 5, lagSteps: -0.25 });
    expect(stepLag({ ...grid, indicatorLeft: 100 + 5 * 40, headX: 100 + 4 * 40 + 20 })).toEqual({ indicatorStep: 5, headStep: 4, lagSteps: 1 });
    // Across the pattern's end: step 0 plays, the head is still at the end of step 15.
    expect(stepLag({ ...grid, indicatorLeft: 100, headX: 100 + 640 - 4 })).toEqual({ indicatorStep: 0, headStep: 15, lagSteps: 0.6 });
  });

  it("busyPerFrame counts the hops the page's work took from an idle page's rate, per animation frame", () => {
    // Idle: 500 hops a ms. Live, 3 s and 180 frames: 1,200,000 hops are 2400 ms of idle, so 600 ms went to the page.
    const idle = [{ hops: 500_000, frames: 60, ms: 1000 }, { hops: 500_000, frames: 60, ms: 1000 }];
    expect(busyPerFrame({ idle, live: { hops: 1_200_000, frames: 180, ms: 3000 } })).toEqual({ frames: 180, idleHopsPerMs: 500, liveHopsPerMs: 400, busyMs: 600, perFrameMs: 3.333 });
    // A live window as free as the idle ones: no work, never below none.
    expect(busyPerFrame({ idle, live: { hops: 1_600_000, frames: 180, ms: 3000 } }).busyMs).toBe(0);
    expect(busyPerFrame({ idle: [], live: { hops: 1, frames: 1, ms: 1 } }).perFrameMs).toBe(null);
  });
});
