import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IconBlend, IconShuffle } from "./icons";

/**
 * The BLEND glyph: two rings of radius 4.6 at
 * (7.4, 10) and (12.6, 10) on the 20x20 grid, a Venn of two circles, two tracks in a blend.
 */
const TWO_RINGS = "M12 10a4.6 4.6 0 1 1 -9.2 0a4.6 4.6 0 1 1 9.2 0M17.2 10a4.6 4.6 0 1 1 -9.2 0a4.6 4.6 0 1 1 9.2 0";

describe("IconBlend", () => {
  it("draws the two overlapping rings, untransformed, as a stroke with no fill", () => {
    const svg = renderToStaticMarkup(<IconBlend size={14} />);
    const paths = svg.match(/<path\b[^>]*>/g) ?? [];
    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain(`d="${TWO_RINGS}"`);
    expect(svg).not.toContain("transform");
    expect(svg).toMatch(/<svg[^>]*\bfill="none"/);
  });
});

type Point = { x: number; y: number };
type Piece = { a: Point; b: Point; sub: number };

/** A path's strokes as straight pieces (a cubic split in 16), each with the index of its subpath. */
function pieces(d: string): Piece[] {
  const tokens = d.match(/[MmLlHhVvCc]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const out: Piece[] = [];
  let cmd = "", i = 0, sub = -1, p: Point = { x: 0, y: 0 };
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const token = tokens[i] ?? "";
    if (/[a-z]/i.test(token)) {
      cmd = token;
      i++;
    }
    const rel = cmd === cmd.toLowerCase(), o = rel ? p : { x: 0, y: 0 };
    const to = (q: Point) => { out.push({ a: p, b: q, sub }); p = q; };
    switch (cmd.toLowerCase()) {
      case "m": p = { x: o.x + num(), y: o.y + num() }; sub++; cmd = rel ? "l" : "L"; break;
      case "l": to({ x: o.x + num(), y: o.y + num() }); break;
      case "h": to({ x: o.x + num(), y: p.y }); break;
      case "v": to({ x: p.x, y: o.y + num() }); break;
      case "c": {
        const point = () => ({ x: o.x + num(), y: o.y + num() });
        const s = p, c1 = point(), c2 = point(), e = point();
        for (let k = 1; k <= 16; k++) {
          const t = k / 16, u = 1 - t, [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] as const;
          to({ x: w0 * s.x + w1 * c1.x + w2 * c2.x + w3 * e.x, y: w0 * s.y + w1 * c1.y + w2 * c2.y + w3 * e.y });
        }
        break;
      }
      default: throw new Error(`no path command ${cmd} in this test`);
    }
  }
  return out;
}

const near = (p: Point, a: Point, b: Point) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const gap = (s: Piece, r: Piece) => Math.min(near(s.a, r.a, r.b), near(s.b, r.a, r.b), near(r.a, s.a, s.b), near(r.b, s.a, s.b));

/**
 * Each arrowhead (a subpath of two arms, its ends one above the other) at 14 px: how deep it is, and
 * how close its arms come to the arrows' lines, centre to centre. Its own tail, the piece that ends
 * at its tip, and the other arrowhead do not count.
 */
function arrowheads(d: string) {
  const all = pieces(d);
  const subs = [...new Set(all.map((q) => q.sub))].map((s) => all.filter((q) => q.sub === s));
  const heads = subs.flatMap(([arm1, arm2, ...rest]) => (arm1 && arm2 && !rest.length && arm1.a.x === arm2.b.x ? [[arm1, arm2] as const] : []));
  const headSubs = new Set(heads.map(([arm1]) => arm1.sub));
  const px = (units: number) => (units * 14) / 20;
  return heads.map(([arm1, arm2]) => {
    const tip = arm1.b;
    const isTail = (q: Piece) => [q.a, q.b].some((e) => Math.hypot(e.x - tip.x, e.y - tip.y) < 1e-9);
    const lines = all.filter((q) => !headSubs.has(q.sub) && !isTail(q));
    return { depth: px(Math.abs(tip.x - arm1.a.x)), clearance: px(Math.min(...lines.flatMap((q) => [gap(arm1, q), gap(arm2, q)]))) };
  });
}

const shuffle = renderToStaticMarkup(<IconShuffle size={14} />).match(/\bd="([^"]+)"/)?.[1] ?? "";

describe("IconShuffle", () => {
  // At 14 px on a 1x screen a unit of the 20x20 grid is 0.7 px. A 2-unit arrowhead is 1.4 px deep,
  // under the 1.5 px stroke, and the arrows read as a cross; at 2 px or more they stay arrows.
  it("draws both arrowheads at least 2 px deep at 14 px, so the arrows read on a 1x screen", () => {
    const heads = arrowheads(shuffle);
    expect(heads).toHaveLength(2);
    for (const { depth } of heads) expect(depth).toBeGreaterThanOrEqual(2);
  });

  // A deep arrowhead still fuses when a line runs into its arms. More than a stroke (1.5 px) apart,
  // centre to centre, the strokes do not touch.
  it("keeps the lines more than a stroke away from each arrowhead at 14 px, so they do not fuse on a 1x screen", () => {
    for (const { clearance } of arrowheads(shuffle)) expect(clearance).toBeGreaterThan(1.5);
  });

  it("measures what fuses: curved arrows whose lines run into their heads come within 1 px and fail", () => {
    const curved = "M3 5h2c4 0 6 10 10 10h2m-3-3 3 3-3 3M3 15h2c1.7 0 3-1.6 4.3-3.8M11 8.5C12.3 6.4 13.5 5 15 5h2m-3-3 3 3-3 3";
    const heads = arrowheads(curved);
    expect(heads.map((h) => h.depth)).toEqual([2.1, 2.1]);
    for (const { clearance } of heads) expect(clearance).toBeLessThan(1.5);
  });
});
