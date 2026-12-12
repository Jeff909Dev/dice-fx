/**
 * The page on the JUCE bridge, in Chromium: a stand-in for window.__JUCE__ plays the engine. It
 * answers every dfx_command, sends a dfx_state, then dfx_transport and dfx_spectrum frames, and
 * records what the page invokes. The page must send ui.ready, draw the engine's state rather than
 * the mock's, send param.set and transport commands as the contract spells them, and meter the
 * frames it gets.
 *
 * As a module, bridgeChecks runs inside shots.mjs.
 */
import { DEFAULT_PRESET, PARAMS, SINGLE_FX_KINDS, SINGLE_FX_SPECS, SPECTRUM_BANDS, STEP_FX_KINDS, STEP_FX_SPECS } from "../../../shared/contract.ts";
import { freshBuild } from "../../src/bridge/mock/banks.ts";

/** A state as a host would send it: STEP FX mode (or `mode`), a host clock at 126 BPM, every kind at its defaults. */
export function engineState(mode = "step") {
  const single = Object.fromEntries(
    SINGLE_FX_KINDS.map((k) => [k, { on: true, amount: SINGLE_FX_SPECS[k].amount.default, a: SINGLE_FX_SPECS[k].a.default, b: SINGLE_FX_SPECS[k].b.default }]),
  );
  const rows = Object.fromEntries(STEP_FX_KINDS.map((k) => [k, { on: true, steps: [], amount: STEP_FX_SPECS[k].amount?.default ?? 0, option: STEP_FX_SPECS[k].option }]));
  return {
    version: 1,
    mode,
    baseMode: mode === "build" ? "single" : mode,
    build: { ...freshBuild(), on: mode === "build" },
    single,
    step: { steps: 16, rate: "1/16", rows },
    global: { mix: 0.75, output: -3, bypass: false },
    preset: { name: DEFAULT_PRESET, modified: false },
    internalBpm: 124,
    transport: { source: "host", bpm: 126, playing: true },
    standalone: false,
  };
}

export async function bridgeChecks({ openPage, baseUrl, check, settle }) {
  const page = await openPage();
  const state = engineState();
  const side = { bands: Array(SPECTRUM_BANDS).fill(-40), min: -0.5, max: 0.5, rms: 0.25 };
  await page.addInitScript(
    ({ state, side }) => {
      const listeners = new Map();
      const invokes = [];
      const emit = (id, payload) => listeners.get(id)?.forEach((fn) => fn(payload));
      window.__invokes = invokes;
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
            invokes.push(payload.params[0]);
            setTimeout(() => {
              emit("__juce__complete", { promiseId: payload.resultId, result: { ok: true } });
              if (payload.params[0].type === "ui.ready") emit("dfx_state", state);
            }, 5);
          },
        },
      };
      let ppq = 8;
      setInterval(() => {
        ppq += 0.07;
        emit("dfx_transport", { ppq, bpm: 126, playing: true, source: "host" });
        emit("dfx_spectrum", { input: side, output: side });
      }, 33);
    },
    { state, side },
  );
  await page.goto(baseUrl);
  await page.waitForSelector("main[data-mode]");
  await settle(page);
  await page.waitForTimeout(300);

  const invokes = () => page.evaluate(() => window.__invokes);
  check("the page sends ui.ready through dfx_command", (await invokes())[0]?.type === "ui.ready", JSON.stringify((await invokes())[0]));
  check("it draws the engine's state: STEP FX", (await page.getAttribute("main", "data-mode")) === "step");
  const header = await page.evaluate(() => document.querySelector("header")?.textContent ?? "");
  check("the header shows the plugin's build id", header.includes("1.0.0 (7) · abc1234"), header);
  check("a host clock shows HOST and no play button", header.includes("HOST") && (await page.getByRole("button", { name: "Play" }).count()) === 0);
  check("MIX reads the engine's 75 %", (await page.getByRole("slider", { name: "MIX", exact: true }).getAttribute("aria-valuetext")) === "75 %");
  const meters = await page.evaluate(() => [...document.querySelectorAll("[data-meter-peak]")].map((el) => el.style.clipPath));
  check("the meters draw the frames", meters.every((c) => c !== "inset(100% 0 0 0)"), meters.join(" | "));

  await page.getByRole("button", { name: /^Bypass/ }).click();
  await page.getByRole("radio", { name: "SINGLE" }).click();
  const mix = page.getByRole("slider", { name: "MIX", exact: true });
  await mix.focus();
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(500);
  const sent = (await invokes()).slice(1);
  const mode = PARAMS.find((p) => p.id === "mode");
  check("BYPASS sends param.set bypass 1", sent.some((c) => c.type === "param.set" && c.id === "bypass" && c.value === 1), JSON.stringify(sent));
  check("selecting SINGLE sends param.set build.on 0", sent.some((c) => c.type === "param.set" && c.id === "build.on" && c.value === 0), JSON.stringify(sent));
  check("the mode switch sends param.set mode 0", mode && sent.some((c) => c.type === "param.set" && c.id === "mode" && c.value === 0), JSON.stringify(sent));
  const mixCommands = sent.filter((c) => c.id === "mix").map((c) => c.type === "param.gesture" ? `gesture ${c.begin}` : `set ${c.value}`);
  check("a MIX key press is one host gesture around its param.set", mixCommands.join(", ") === "gesture true, set 0.76, gesture false", mixCommands.join(", "));
  await page.close();
}
