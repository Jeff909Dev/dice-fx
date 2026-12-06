// No file of the repository calls the product by a name it had before (shared/product.json
// `previous`), in prose or in a comment. The internal ids keep their old spelling on purpose
// (docs/architecture.md § Names), so only a name written as words counts, never an id such as
// dice-fx, DiceFx or DICEFX_. The dated reports in docs/reports stay as they were written.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PRODUCT } from "../../shared/product.mjs";

const root = new URL("../..", import.meta.url).pathname;

/** "file:line: text" for each line, tracked or new, that writes `name` as words. */
function linesSaying(name) {
  const words = name.trim().split(/\s+/).map((w) => w.replaceAll(".", "\\.")).join("[[:space:]]+");
  const grep = spawnSync(
    "git",
    ["grep", "--untracked", "-I", "-n", "-i", "-w", "-E", "-e", words, "--", ".", ":(exclude)docs/reports", ":(exclude)shared/product.json"],
    { cwd: root, encoding: "utf8" },
  );
  expect(grep.status, grep.stderr).toBeLessThan(2);
  return grep.stdout.split("\n").filter(Boolean);
}

describe("old names in prose", () => {
  it("no doc or comment calls the product by a name it had before", () => {
    expect(PRODUCT.previous.flatMap(linesSaying)).toEqual([]);
  });
});
