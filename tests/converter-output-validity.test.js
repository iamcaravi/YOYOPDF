import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve, posix } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import * as pdfLib from "pdf-lib";
import { PDFDocument, StandardFonts, rgb, PDFPage } from "pdf-lib";
import XLSX from "xlsx";
import JSZip from "jszip";

// Regression tests for the 28 Dec 2026 converter-output audit: a PDF to
// Word .docx that Microsoft Word 2010 refused to open ("problems with
// the contents"), extended to PDF to Excel, Excel to PDF and Word to
// PDF. Root causes were illegal XML control characters from extracted
// PDF text, schema-order violations in DOCX property elements, zero
// image extents, stale XLSX dimensions, out-of-range row heights/font
// sizes, <drawing> after <legacyDrawing>, and StandardFont measurement
// throwing on non-WinAnsi text (₹/Hindi) in italic runs.
//
// The shipped classic scripts run unmodified in a vm sandbox, the same
// harness as tests/parity-convert.test.js.
class SandboxPDFDocument extends PDFDocument {
  static async create(...args) {
    const d = await super.create(...args);
    Object.setPrototypeOf(d, SandboxPDFDocument.prototype);
    return d;
  }
  addPage(page) {
    return super.addPage(Array.isArray(page) ? Array.from(page) : page);
  }
}
const _drawLine = PDFPage.prototype.drawLine;
PDFPage.prototype.drawLine = function (options) {
  return _drawLine.call(this, { ...options, start: { ...options.start }, end: { ...options.end } });
};
const _drawRectangle = PDFPage.prototype.drawRectangle;
PDFPage.prototype.drawRectangle = function (options) {
  return _drawRectangle.call(this, { ...options });
};
const _drawText = PDFPage.prototype.drawText;
PDFPage.prototype.drawText = function (text, options) {
  return _drawText.call(this, text, { ...options });
};
const _drawImage = PDFPage.prototype.drawImage;
PDFPage.prototype.drawImage = function (image, options) {
  return _drawImage.call(this, image, { ...options });
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let sandbox;
beforeAll(() => {
  sandbox = vm.createContext({
    console, XLSX, JSZip, setTimeout, clearTimeout,
    PDFLib: pdfLib, PDFDocument: SandboxPDFDocument, StandardFonts, rgb,
    TOOLS: {},
    ensureJSZip: async () => {},
    ensureXLSX: async () => {},
    ensureFontkit: async () => {
      if (!sandbox.fontkit) {
        vm.runInContext(readFileSync(resolve(ROOT, "assets/vendor/regenerator-runtime/0.14.1/runtime.js"), "utf8"), sandbox);
        vm.runInContext(readFileSync(resolve(ROOT, "assets/vendor/pdf-lib-fontkit/1.1.1/fontkit.umd.min.js"), "utf8"), sandbox);
      }
    },
    fetch: async (url) => {
      const bytes = readFileSync(resolve(ROOT, String(url)));
      return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    },
    crypto: globalThis.crypto,
  });
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/pdf-processing-utils.js"), "utf8"), sandbox, { filename: "pdf-processing-utils.js" });
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/doc-export-builders.js"), "utf8"), sandbox, { filename: "doc-export-builders.js" });
  vm.runInContext(readFileSync(resolve(ROOT, "js/tools/pdf-convert-tools.js"), "utf8"), sandbox, { filename: "pdf-convert-tools.js" });
});

const ILLEGAL_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;
const EVIL = "A & B <tag> \"q\" 'a' \u0000\u0001\u0008\u000B\u000C\u001F\uFFFE\uFFFF end \uD800 lone";
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

// Minimal XML well-formedness check (tag balance + no illegal chars +
// no raw & outside entities). Enough to catch the defect class; the
// audit additionally validated with a real XML parser.
function assertWellFormedXml(xml, part) {
  expect(ILLEGAL_XML.test(xml), `${part} contains illegal XML characters`).toBe(false);
  expect(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(xml), `${part} has a raw &`).toBe(false);
  const stack = [];
  const tagRe = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  let m, lastIndex = 0;
  while ((m = tagRe.exec(xml))) {
    lastIndex = tagRe.lastIndex;
    if (m[2] === undefined) continue;
    if (m[1] === "/") expect(stack.pop(), `${part} closing </${m[2]}>`).toBe(m[2]);
    else if (m[4] !== "/") stack.push(m[2]);
  }
  expect(stack, `${part} unclosed tags`).toEqual([]);
  expect(xml.slice(lastIndex).trim(), `${part} trailing junk`).toBe("");
}

async function assertPackageValid(bytes, label) {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const contentTypes = await zip.file("[Content_Types].xml").async("string");
  for (const name of names) {
    if (/\.(xml|rels)$/.test(name)) assertWellFormedXml(await zip.file(name).async("string"), `${label}:${name}`);
    // Every part must be covered by a Default extension or an Override.
    const ext = name.includes(".") ? name.split(".").pop() : "";
    const covered = contentTypes.includes(`Extension="${ext}"`) || contentTypes.includes(`PartName="/${name}"`);
    expect(covered, `${label}:${name} missing from [Content_Types].xml`).toBe(true);
  }
  // Every relationship target must resolve to a real part.
  for (const name of names.filter((n) => n.endsWith(".rels"))) {
    const relsXml = await zip.file(name).async("string");
    const base = name.includes("/_rels/") ? posix.dirname(posix.dirname(name)) : "";
    for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
      const target = /Target="([^"]*)"/.exec(m[0])[1];
      if (/TargetMode="External"/.test(m[0]) || /^https?:/.test(target)) continue;
      const resolved = base ? posix.normalize(posix.join(base, target)) : target.replace(/^\//, "");
      expect(names, `${label}:${name} -> ${target}`).toContain(resolved);
    }
  }
  return zip;
}

function childOrder(xml, parentTag) {
  const orders = [];
  const re = new RegExp(`<${parentTag}>([\\s\\S]*?)</${parentTag}>`, "g");
  let m;
  while ((m = re.exec(xml))) {
    const kids = [...m[1].matchAll(/<(w:\w+)/g)].map((k) => k[1]);
    // Only direct children matter; nested border sides etc. appear after
    // their parent in document order, so check the known sequence ranks.
    orders.push(kids);
  }
  return orders;
}
function expectOrdered(kids, rank, label) {
  const ranks = kids.filter((k) => k in rank).map((k) => rank[k]);
  const sorted = [...ranks].sort((a, b) => a - b);
  expect(ranks, `${label}: ${kids.join(",")}`).toEqual(sorted);
}

describe("PDF to Word output validity", () => {
  it("buildMixedDocx survives adversarial text, tables, images, header/footer", async () => {
    const blocks = [
      { type: "paragraph", headingLevel: 1, align: "center", spacingBeforePt: 12, lineSpacingPt: 20,
        runs: [{ text: EVIL, bold: true, italic: true, underline: true, size: 14, color: [200, 30, 30], fontFamily: 'Evil"Font&Co' }] },
      { type: "paragraph", listItem: true, align: "right", spacingBeforePt: -5,
        runs: [{ text: "हिंदी पाठ ₹1,000 — test", size: 11 }] },
      { type: "table", borderHex: "FF0000", shadeHex: "FFF2CC", rows: [
        [{ text: EVIL, span: 2 }],
        [{ text: "c1" }, { text: "c2 & <x>" }],
      ]},
      { type: "gridtable", nRows: 2, nCols: 2, colWidthsPt: [100, 100], bordered: true,
        rowBounds: [200, 150, 100],
        cells: [
          { r0: 0, c0: 0, rowSpan: 2, colSpan: 1, text: EVIL, align: "center", vAlign: "center", shadeHex: "DDEBF7",
            images: [{ pngBase64: PNG_1PX, widthPt: 0, heightPt: 0 }] },
          { r0: 0, c0: 1, rowSpan: 1, colSpan: 1, text: "top right" },
          { r0: 1, c0: 1, rowSpan: 1, colSpan: 1, text: "bottom right" },
        ]},
      { type: "columns", shadeHex: "EEEEEE",
        left: [{ type: "paragraph", runs: [{ text: "left & <" }] }],
        right: [{ type: "paragraph", runs: [{ text: "right" }] }] },
      { type: "separator" },
      { type: "image", pngBase64: PNG_1PX, widthPt: 100, heightPt: 50, placement: "anchored", xPt: 10, yFromTopPt: 10 },
      { type: "pagelayout", pageSize: { widthPt: 595, heightPt: 842 },
        blocks: [
          { type: "paragraph", xLeft: 50, xRight: 250, _y: 700, runs: [{ text: "band left" }] },
          { type: "paragraph", xLeft: 320, xRight: 540, _y: 700, runs: [{ text: "band right" }] },
          { type: "paragraph", xLeft: 50, xRight: 540, _y: 650, runs: [{ text: "full width & <evil> \u0002" }] },
        ]},
    ];
    const blob = await sandbox.buildMixedDocx(blocks, { widthPt: 595, heightPt: 842 },
      { headerRuns: [{ text: "Header & <x> \u0003" }], footerRuns: [{ text: "Footer" }] });
    const zip = await assertPackageValid(await blob.arrayBuffer(), "docx");
    const doc = await zip.file("word/document.xml").async("string");
    // Schema child order Word 2010 enforces.
    for (const kids of childOrder(doc, "w:pPr"))
      expectOrdered(kids, { "w:pStyle": 0, "w:pBdr": 1, "w:spacing": 2, "w:ind": 3, "w:jc": 4 }, "pPr");
    for (const kids of childOrder(doc, "w:rPr"))
      expectOrdered(kids, { "w:rFonts": 0, "w:b": 1, "w:i": 2, "w:color": 3, "w:sz": 4, "w:u": 5 }, "rPr");
    for (const kids of childOrder(doc, "w:tblPr"))
      expectOrdered(kids, { "w:tblW": 0, "w:tblBorders": 1, "w:tblLayout": 2, "w:tblCellMar": 3 }, "tblPr");
    for (const kids of childOrder(doc, "w:tcPr"))
      expectOrdered(kids, { "w:tcW": 0, "w:gridSpan": 1, "w:vMerge": 2, "w:tcBorders": 3, "w:shd": 4, "w:tcMar": 5, "w:vAlign": 6 }, "tcPr");
    // Image extents must be positive.
    for (const m of doc.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"/g)) {
      expect(Number(m[1])).toBeGreaterThan(0);
      expect(Number(m[2])).toBeGreaterThan(0);
    }
    expect(doc).toContain("हिंदी");
  });

  it("buildBasicDocx strips illegal characters and tolerates empty input", async () => {
    const blob = await sandbox.buildBasicDocx([EVIL, "", null, "plain & simple"]);
    await assertPackageValid(await blob.arrayBuffer(), "basic-docx");
    const empty = await sandbox.buildBasicDocx([]);
    await assertPackageValid(await empty.arrayBuffer(), "empty-docx");
  });

  it("sectPr clamps oversized page dimensions", () => {
    const xml = sandbox.sectPrXml({ widthPt: 5000, heightPt: 4000 }, null, null);
    const m = /w:w="(\d+)" w:h="(\d+)"/.exec(xml);
    expect(Number(m[1])).toBeLessThanOrEqual(31680);
    expect(Number(m[2])).toBeLessThanOrEqual(31680);
  });
});

describe("PDF to Excel output validity", () => {
  it("sanitizeSheetRows / sanitizeSheetName enforce Excel rules", () => {
    expect(sandbox.sanitizeSheetRows([[EVIL, 5, null]])[0][0]).not.toMatch(ILLEGAL_XML);
    expect(sandbox.sanitizeSheetName("a/b[c]:d*e?f\\g", "Sheet")).toBe("a b c  d e f g");
    expect(sandbox.sanitizeSheetName("", "Page 1")).toBe("Page 1");
    expect(sandbox.sanitizeSheetName("x".repeat(40), "S").length).toBe(31);
  });

  it("formatted + image-embedded workbook stays valid", async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(sandbox.sanitizeSheetRows([[EVIL, "हिंदी", 1234.5], ["a\u0000b\u000Bc", "x & <y>", 42]]));
    ws["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    XLSX.utils.book_append_sheet(wb, ws, sandbox.sanitizeSheetName("Page 1", "Sheet"));
    let wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    wbout = await sandbox.applyCellFormattingToXlsx(wbout, [{
      gridRanges: [{ r0: 0, r1: 5, c0: 0, c1: 4, bordered: true }],
      cellStyles: [{ r: 0, c: 0, bold: true, sizePt: 0.5, comment: "check & <this> \u0001" },
                   { r: 9, c: 9, italic: true, sizePt: 500 }],
      rowHeights: { 0: 900, 3: 30 },
      cellEdges: [], pageGeometry: { paperSize: 9, orientation: "portrait" },
    }]);
    const blob = await sandbox.embedImagesInXlsx(wbout, [{ sheetIndex: 0, row: 2, col: 0, pngBase64: PNG_1PX, widthPx: 100, heightPx: 60 }]);
    const zip = await assertPackageValid(await blob.arrayBuffer(), "xlsx");
    const sheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
    // <drawing> must precede <legacyDrawing> in CT_Worksheet order.
    expect(sheet.indexOf("<drawing ")).toBeGreaterThan(-1);
    expect(sheet.indexOf("<drawing ")).toBeLessThan(sheet.indexOf("<legacyDrawing"));
    // Dimension widened to cover styled cells at J10.
    expect(sheet).toContain('<dimension ref="A1:J10"/>');
    for (const m of sheet.matchAll(/ht="([\d.]+)"/g)) expect(Number(m[1])).toBeLessThanOrEqual(409.5);
    const styles = await zip.file("xl/styles.xml").async("string");
    for (const m of styles.matchAll(/<sz val="([\d.]+)"\/>/g)) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(1);
      expect(Number(m[1])).toBeLessThanOrEqual(409);
    }
    // Round-trips through SheetJS with the Hindi text intact.
    const back = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: "array" });
    expect(back.Sheets[back.SheetNames[0]]["B1"].v).toBe("हिंदी");
  });
});

describe("Word to PDF output validity", () => {
  const para = (text, style) => ({
    type: "paragraph",
    tokens: [{ kind: "text", text, style: style || {} }],
  });
  it("italic ₹/Hindi/emoji text does not throw and PDF reloads", async () => {
    const sections = [{
      section: { widthPt: 595.3, heightPt: 841.9, landscape: false,
        marginTopPt: 72, marginBottomPt: 72, marginLeftPt: 72, marginRightPt: 72,
        headerPt: 36, footerPt: 36, header: null, footer: null },
      blocks: [
        para("Heading हिंदी", { bold: true, sizePt: 18 }),
        para("Italic price ₹1,000 and emoji 😀 and control \u0000\u000B chars", { italic: true }),
        para("Normal English paragraph with a hyperlink token."),
        { type: "table", gridColsPt: [200, 200], rows: [[
          { gridSpan: 1, paragraphs: [para("कोशिका एक")] },
          { gridSpan: 1, paragraphs: [para("Cell two ₹500", { italic: true })] },
        ]]},
      ],
    }];
    const bytes = await sandbox.buildWordPdfBytes(sections, async () => null);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("missing section dimensions and empty document still produce a PDF", async () => {
    const bytes = await sandbox.buildWordPdfBytes(
      [{ section: { widthPt: null, heightPt: null, marginTopPt: null, marginBottomPt: null,
                    marginLeftPt: null, marginRightPt: null, headerPt: null, footerPt: null,
                    header: null, footer: null },
         blocks: [para("No geometry")] }],
      async () => null);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    const empty = await sandbox.buildWordPdfBytes([], async () => null);
    expect((await PDFDocument.load(empty)).getPageCount()).toBe(1);
  });
});

describe("Excel to PDF output validity", () => {
  it("multi-sheet Hindi/wide/merged/dates/empty workbook renders", async () => {
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ["नाम", "राशि ₹", "तिथि", "टिप्पणी"],
      ["राम कुमार", 1500.5, new Date(2026, 11, 28), "italic ₹ note \u0001"],
      ["सीता देवी", 2750, new Date(2026, 0, 15), "emoji 😀"],
    ]);
    ws1["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    XLSX.utils.book_append_sheet(wb, ws1, "हिंदी शीट");
    const wide = XLSX.utils.aoa_to_sheet([Array.from({ length: 30 }, (_, i) => `Col ${i + 1}`),
                                         Array.from({ length: 30 }, (_, i) => i * 100)]);
    XLSX.utils.book_append_sheet(wb, wide, "Wide");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([]), "Empty");
    const bytes = await sandbox.buildExcelWorkbookPdfBytes(wb, null);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
  });

  it("cell text keeps Hindi instead of question marks", () => {
    const ws = XLSX.utils.aoa_to_sheet([["हिंदी ₹500"]]);
    expect(sandbox.excelPdfCellText(ws, 0, 0)).toBe("हिंदी ₹500");
  });
});
