// No text the UI shows says an old name (shared/product.json): a name the product had before, or one
// it must never say. This is the source half: every string a UI source file could put on screen,
// never its comments or its imports. The other half runs on what is drawn: every shot of
// `npm run shots` (scripts/checks/names.mjs).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { NAME, OLD_NAMES, PRODUCT, fillNames, oldNamesIn } from "../../shared/product.mjs";

const ui = new URL("..", import.meta.url).pathname;
const root = join(ui, "..");

const sources = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [path] : [];
  });

/** Every text a source file could show: string literals, template pieces, JSX text, JSX attribute strings. */
function shownTexts(file) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, kind);
  const texts = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node))
      texts.push({ text: node.text, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return texts;
}

/** A lower-case token with no spaces is an id (a command type, a query parameter, a key), never text a person reads. */
const isId = (text) => /^[a-z][\w.-]*$/.test(text);

/** "file:line: text" for each text that says an old name. */
const offenders = (file, texts) =>
  texts.filter((t) => !isId(t.text) && oldNamesIn(t.text).length > 0).map((t) => `${relative(root, file)}:${t.line}: ${t.text.trim()}`);

describe("visible names", () => {
  it("catches each old name however it is written, and never the names of now", () => {
    for (const old of OLD_NAMES)
      for (const written of [old, old.toUpperCase(), old.toLowerCase().replaceAll(" ", "-"), old.replaceAll(" ", ""), `${old}'s`])
        expect(oldNamesIn(`it says ${written} here`), written).toHaveLength(1);
    expect(oldNamesIn(`${NAME}, ${NAME.toUpperCase()}, ${NAME.toLowerCase()}`)).toEqual([]);
  });

  it("counts whole words only, never one inside a dotted id", () => {
    expect(oldNamesIn("indices, diced, paradice, DiceFxMark, com.stepista.dicefx")).toEqual([]);
    expect(oldNamesIn("step.dice needs a whole seed")).toEqual([]);
    expect(oldNamesIn("Roll the dice. DICE FOR")).toEqual(["dice", "DICE"]);
  });

  it("product.json says what the product is called now, and never calls it an old name", () => {
    expect(NAME).toBe(PRODUCT.name);
    expect(oldNamesIn(NAME)).toEqual([]);
  });

  it("no string a UI source file can show says an old name", () => {
    const found = sources(join(ui, "src")).flatMap((f) => offenders(f, shownTexts(f)));
    expect(found).toEqual([]);
  });

  it("the page titles come from product.json: the UI's and the placeholder the bundles carry without it", () => {
    for (const page of [join(ui, "index.html"), join(root, "plugin/placeholder/index.html")]) {
      const html = readFileSync(page, "utf8");
      expect(oldNamesIn(html), relative(root, page)).toEqual([]);
      expect(html, relative(root, page)).toContain("<title>%PRODUCT_NAME%</title>");
    }
  });

  it("no factory preset's name, which the preset menu shows, or description says an old name", () => {
    const { presets } = JSON.parse(readFileSync(join(root, "shared/presets.json"), "utf8"));
    const found = presets.filter((p) => oldNamesIn(`${p.name} ${fillNames(p.description)}`).length > 0).map((p) => `${p.name}: ${p.description}`);
    expect(found).toEqual([]);
  });
});
