import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Regression: a 58 MB, 30-page scanned map PDF (page 1 is 1619x1145pt)
// failed PDF to JPG at High quality with "Cannot read properties of null
// (reading 'sendWithPromise')" - the ~16.7 megapixel canvas crashed the
// pdf.js worker. cappedRenderScale keeps one page's canvas bounded while
// leaving ordinary pages at the requested scale.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let sb;
const get = (expr) => vm.runInContext(expr, sb);

beforeAll(() => {
  const source = readFileSync(resolve(ROOT, "js/core/pdf-canvas-widgets.js"), "utf8");
  sb = vm.createContext({ setTimeout, clearTimeout });
  vm.runInContext(source, sb, { filename: "pdf-canvas-widgets.js" });
});

describe("cappedRenderScale", () => {
  it("leaves an A4 page at High quality (scale 3) unchanged", () => {
    expect(get("cappedRenderScale(595, 842, 3)")).toBe(3);
  });

  it("caps the 1619x1145pt map page at High quality to ~12 megapixels", () => {
    const s = get("cappedRenderScale(1619.31, 1144.62, 3)");
    expect(s).toBeLessThan(3);
    expect(1619.31 * s * 1144.62 * s).toBeLessThanOrEqual(12000000 + 1);
  });

  it("caps a very wide page by dimension", () => {
    const s = get("cappedRenderScale(5000, 200, 3)");
    expect(5000 * s).toBeLessThanOrEqual(8192 + 1);
  });

  it("passes through invalid input unchanged", () => {
    expect(get("cappedRenderScale(0, 100, 2)")).toBe(2);
  });
});
