/**
 * Every control of the contract on screen, whole and reachable, at the plugin's default size and at
 * its minimum: each host parameter (PARAMS) has an element carrying its data-param, in the mode that
 * shows it (the chain in SINGLE, the STEP rows in STEP FX, mode, MIX, OUTPUT and BYPASS in both).
 * Each one must be inside the window and inside every box that clips it, and be what the pointer
 * hits at its centre. In STEP FX the grid's own controls (STEPS, RATE, what the dice deals for,
 * DENSITY, the dice, CLEAR) and every cell are held to the same, at 16 and at 32 steps.
 *
 * As a module, controlsChecks runs inside shots.mjs.
 */
import { PARAMS, SINGLE_FX_KINDS } from "../../../shared/contract.ts";

/** Runs in the page: what is wrong with each element `selectors` names, empty when all is well. */
function faults(selectors) {
  const problems = [];
  for (const [name, selector] of selectors) {
    const els = [...document.querySelectorAll(selector)];
    if (els.length === 0) {
      problems.push(`${name}: no element`);
      continue;
    }
    for (const el of els) {
      const r = el.getBoundingClientRect();
      const tag = els.length > 1 ? `${name} #${els.indexOf(el)}` : name;
      if (r.width < 1 || r.height < 1) {
        problems.push(`${tag}: no size`);
        continue;
      }
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) problems.push(`${tag}: hidden`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) problems.push(`${tag}: outside the window`);
      for (let a = el.parentElement; a; a = a.parentElement) {
        const ac = getComputedStyle(a);
        if (ac.overflowX === "visible" && ac.overflowY === "visible") continue;
        const b = a.getBoundingClientRect();
        if (r.left < b.left - 0.5 || r.top < b.top - 0.5 || r.right > b.right + 0.5 || r.bottom > b.bottom + 0.5) {
          problems.push(`${tag}: clipped by ${a.tagName.toLowerCase()}${a.getAttribute("aria-label") ? `[${a.getAttribute("aria-label")}]` : ""}`);
          break;
        }
      }
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !(el === hit || el.contains(hit))) problems.push(`${tag}: covered by ${hit?.tagName.toLowerCase() ?? "nothing"}`);
    }
  }
  return problems;
}

const GRID_CONTROLS = [
  ["STEPS", '[role=radiogroup][aria-label="Steps"]'],
  ["RATE", '[role=radiogroup][aria-label="Rate"]'],
  ["PATTERN FOR", 'button[aria-label^="Pattern for"]'],
  ["DENSITY", '[role=slider][aria-label="DENSITY"]'],
  // Its label is the chosen direction's (step-fx/new-pattern.ts), so the check finds it by its role.
  ["NEW PATTERN", "button[data-new-pattern]"],
  ["CLEAR", 'button[aria-label^="Clear"]'],
  ["every cell", "[data-step-cell]"],
];

const isSingle = (id) => SINGLE_FX_KINDS.some((kind) => id.startsWith(`${kind}.`));
const shown = (mode) => PARAMS.filter((p) => (mode === "step" ? !isSingle(p.id) : !p.id.startsWith("step.")));

export async function controlsChecks({ openPage, baseUrl, check, settle, VIEWPORT, MIN_VIEWPORT }) {
  for (const viewport of [VIEWPORT, MIN_VIEWPORT]) {
    const size = `${viewport.width}x${viewport.height}`;
    const page = await openPage(viewport);
    for (const mode of ["single", "step"]) {
      await page.goto(`${baseUrl}?mode=${mode}&dice=7`);
      await page.waitForSelector(`main[data-mode="${mode}"]`);
      await settle(page);
      const plot = await page.locator("[data-spectrogram]").boundingBox();
      check(`${size} ${mode}: the spectrum is readable and fits in a third of the window height`, plot && plot.height >= 80 && plot.height <= viewport.height / 3, `${plot?.height} px`);
      const params = shown(mode);
      const selectors = params.map((p) => [p.id, `[data-param="${p.id}"]`]);
      if (mode === "step") selectors.push(...GRID_CONTROLS);
      const problems = await page.evaluate(faults, selectors);
      check(`${size} ${mode}: each of its ${params.length} host parameters${mode === "step" ? " and the grid's controls" : ""} is on screen, whole and on top`, problems.length === 0, problems.slice(0, 8).join("; "));
    }
    // 32 steps: twice the cells in the same width.
    await page.getByRole("radio", { name: "32 steps" }).click();
    await page.waitForFunction(() => document.querySelectorAll("[data-step-cell]").length === 8 * 32);
    const problems = await page.evaluate(faults, GRID_CONTROLS);
    check(`${size} step, 32 steps: every cell and the grid's controls are on screen, whole and on top`, problems.length === 0, problems.slice(0, 8).join("; "));
    await page.close();
  }
}
