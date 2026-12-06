/**
 * What a shot shows never says an old name (shared/product.json): the page's title, every text the
 * page draws, and every tooltip, accessible name, placeholder and alt it carries. The source half is
 * scripts/visible-names.test.mjs.
 *
 * As a module, namesCheck runs inside shots.mjs on every shot.
 */
import { NAME, oldNamesIn } from "../../../shared/product.mjs";

const ATTRIBUTES = ["title", "aria-label", "placeholder", "alt"];

/** Runs in the page: its title, the text it draws, and each attribute a person reads or hears. */
function shownText(attributes) {
  const attrs = [...document.querySelectorAll(attributes.map((a) => `[${a}]`).join(", "))].flatMap((el) => attributes.map((a) => el.getAttribute(a) ?? ""));
  return [document.title, document.body.innerText, ...attrs].join("\n");
}

export async function namesCheck(page, shot, check) {
  const old = oldNamesIn(await page.evaluate(shownText, ATTRIBUTES));
  check(`${shot}: shows no old name`, old.length === 0, old.join(", "));
}

export async function titleCheck(page, check) {
  check(`the page's title is the product's name, ${NAME}`, (await page.title()) === NAME, await page.title());
}
