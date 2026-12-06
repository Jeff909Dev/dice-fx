/**
 * The app shell on the mock engine, as a user meets it: the mode switch, the preset menu, BYPASS,
 * the internal clock's play button and tempo, MIX and OUTPUT from the keyboard, the meters while it
 * plays, and every header and footer control at every width the plugin allows.
 *
 * As a module, shellChecks runs inside shots.mjs.
 */

import { readFileSync } from "node:fs";

/** The factory presets' names, in the menu's order (shared/presets.json). */
const PRESET_NAMES = JSON.parse(readFileSync(new URL("../../../shared/presets.json", import.meta.url), "utf8")).presets.map((p) => p.name);

/** The header and the footer hold every control, whole, from the minimum width to the maximum. */
async function widths(page, check, MIN_VIEWPORT) {
  const overflows = [];
  for (let width = MIN_VIEWPORT.width; width <= 1600; width += 20) {
    await page.setViewportSize({ width, height: MIN_VIEWPORT.height });
    const fits = await page.evaluate(() =>
      ["header", "footer"].every((sel) => {
        const bar = document.querySelector(sel);
        const right = bar.getBoundingClientRect().right;
        return bar.scrollWidth <= bar.clientWidth && [...bar.querySelectorAll("button, [role=slider]")].every((b) => b.getBoundingClientRect().right <= right + 0.5);
      }),
    );
    if (!fits) overflows.push(width);
  }
  check(`the header and the footer hold every control at each width from ${MIN_VIEWPORT.width} to 1600 px`, overflows.length === 0, overflows.join(", "));
}

export async function shellChecks({ openPage, baseUrl, check, settle, VIEWPORT, MIN_VIEWPORT }) {
  const page = await openPage(VIEWPORT);
  await page.goto(baseUrl);
  await page.waitForSelector("main[data-mode]");
  await settle(page);

  // The mode switch is the `mode` parameter.
  await page.getByRole("radio", { name: "STEP FX" }).click();
  check("STEP FX switches the mode", (await page.getAttribute("main", "data-mode")) === "step");
  await page.getByRole("radio", { name: "SINGLE" }).click();
  check("SINGLE switches it back", (await page.getAttribute("main", "data-mode")) === "single");

  // The preset menu loads a preset and names it; the menu lists every factory preset.
  await page.getByRole("button", { name: "Preset" }).click();
  const options = await page.getByRole("option").allTextContents();
  check(
    `the preset menu lists the ${PRESET_NAMES.length} factory presets in order, INIT first`,
    options.length === PRESET_NAMES.length && options.every((o, i) => o.includes(PRESET_NAMES[i])) && options[0]?.includes("INIT"),
    options.join(" | "),
  );
  await page.getByRole("option", { name: "FILTER RIDE" }).click();
  check("choosing a preset loads it", (await page.getByRole("button", { name: "Preset" }).getAttribute("aria-label")) === "Preset: FILTER RIDE");

  // BYPASS is a toggle, and MIX and OUTPUT dim while it is on.
  const bypass = page.getByRole("button", { name: /^Bypass/ });
  await bypass.click();
  check("BYPASS turns on", (await bypass.getAttribute("aria-pressed")) === "true");
  const mix = page.getByRole("slider", { name: "MIX", exact: true });
  check("MIX says why it does not sound while BYPASS is on", ((await mix.getAttribute("title")) ?? (await page.evaluate(() => document.querySelector("[role=slider]")?.closest("[title]")?.getAttribute("title")))) !== null);
  await bypass.click();
  check("BYPASS turns off", (await bypass.getAttribute("aria-pressed")) === "false");

  // MIX and OUTPUT from the keyboard.
  await mix.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(500);
  check("MIX moves with the arrows", (await mix.getAttribute("aria-valuetext")) === "98 %", await mix.getAttribute("aria-valuetext"));
  const output = page.getByRole("slider", { name: /OUTPUT/ });
  await output.focus();
  await page.keyboard.press("Shift+ArrowUp");
  await page.waitForTimeout(500);
  check("OUTPUT moves ten steps with Shift", (await output.getAttribute("aria-valuetext")) === "+1.0 dB", await output.getAttribute("aria-valuetext"));
  await page.keyboard.press("End");
  await page.waitForTimeout(500);
  check("OUTPUT tops out at +12 dB", (await output.getAttribute("aria-valuetext")) === "+12.0 dB", await output.getAttribute("aria-valuetext"));

  // The internal clock: play moves the position and the meters; stop goes back to 1.1.
  const position = () => page.evaluate(() => document.querySelector("header [aria-label*='BPM'] span.w-8")?.textContent);
  await page.getByRole("button", { name: "Play" }).click();
  await page.waitForTimeout(1300);
  const moved = await position();
  const meters = await page.evaluate(() => [...document.querySelectorAll("[data-meter-peak]")].map((el) => el.style.clipPath));
  check("Play runs the internal clock: the position moves past 1.1", moved !== "1.1", moved);
  check("the IN and OUT meters show the demo while it plays", meters.length === 2 && meters.every((c) => c !== "inset(100% 0 0 0)"), meters.join(" | "));
  await page.getByRole("button", { name: "Stop" }).click();
  await page.waitForTimeout(200);
  check("Stop goes back to 1.1", (await position()) === "1.1", await position());

  // The tempo knob of the internal clock.
  const tempo = page.getByRole("slider", { name: /TEMPO/ });
  await tempo.focus();
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(300);
  check("TEMPO sets the internal clock's BPM", (await page.evaluate(() => document.querySelector("header [aria-label*='BPM']")?.getAttribute("aria-label"))).startsWith("125.0 BPM"));

  await widths(page, check, MIN_VIEWPORT);
  await page.close();
}
