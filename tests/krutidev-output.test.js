import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import XLSX from "xlsx";
import JSZip from "jszip";

// Kruti Dev 010 output for Hindi text in PDF to Word / PDF to Excel
// (28 Dec 2026 user requirement: "jahan hindi ho wahan krutidev 010 font
// use ho jaaye pdf to word and excel me, formatting change na ho").
// Hindi segments must be re-encoded from Unicode Devanagari to Kruti Dev
// legacy encoding AND carry the "Kruti Dev 010" font name; English text,
// digits and all formatting (size/bold/italic/alignment/tables/merges)
// must stay exactly as before.
//
// Expected encodings below are the established Kruti Dev codes (the same
// ones krutidevToUnicode inverts), cross-checked against the workspace
// Python converter (krutidev_unicode.unicode_to_kruti) on a 309-word
// corpus - byte-identical.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let sandbox;
beforeAll(() => {
  sandbox = vm.createContext({
    console, XLSX, JSZip, setTimeout, clearTimeout,
    TOOLS: {},
    ensureJSZip: async () => {},
    ensureXLSX: async () => {},
    crypto: globalThis.crypto,
  });
  // Same load order as build/runtime-manifest.js "convert" bundle.
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/pdf-processing-utils.js"), "utf8"), sandbox, { filename: "pdf-processing-utils.js" });
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/doc-export-builders.js"), "utf8"), sandbox, { filename: "doc-export-builders.js" });
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/krutidev-to-unicode.js"), "utf8"), sandbox, { filename: "krutidev-to-unicode.js" });
});

const DEVANAGARI = /[ऀ-ॿ]/;
// Nukta words round-trip to the precomposed form and ः to ":" - the same
// glyphs in Kruti Dev, so compare after normalizing those equivalents.
const normalizeRoundTrip = (s) => s.normalize("NFC").replace(/:/g, "ः");

describe("unicodeToKrutidev conversion", () => {
  const cases = [
    ["सेवा में", "lsok esa"],
    ["हिंदी", "fganh"],
    ["भारत", "Hkkjr"],
    ["प्रदेश", "çns'k"],
    ["विद्यालय", "fo|ky;"],
    ["क्षत्रिय", "{kf=;"],
    ["ज्ञानी", "Kkuh"],
    ["त्रिशूल", "f='kwy"],
    ["द्वार", "}kj"],
    ["कृपा", "—ik"],
    ["धर्म", "/keZ"],
    ["कर्म", "deZ"],
    ["कार्यालय", "dk;kZy;"],
    ["विद्यार्थी", "fo|kFkhZ"],
    ["परीक्षा", "ijh{kk"],
    ["गोंडा", "xksaMk"],
    ["उत्तर प्रदेश", "mÙkj çns'k"],
    ["श्री", "Jh"],
    ["किताब", "fdrkc"],
    ["मित्र", "fe="],
    ["स्त्री", "L=h"],
    ["दृष्टि", "–f\"V"],
    ["कृष्ण", "—\".k"],
    ["संस्कृत", "laL—r"],
    ["चाँद", "pk¡n"],
    ["हँसी", "g¡lh"],
    ["फ़िल्म", "fQ+Ye"],
    ["बड़ा", "cM+k"],
    ["१२३", "ƒ„…"],
    ["राम, श्याम और मोहन।", "jke] ';ke vkSj eksguA"],
    ["नमस्ते", "ueLrs"],
    ["धन्यवाद", "/kU;okn"],
    ["आवेदन पत्र", "vkosnu i="],
  ];
  it("converts known Hindi words to established Kruti Dev codes", () => {
    for (const [hindi, expected] of cases) {
      expect(sandbox.unicodeToKrutidev(hindi), hindi).toBe(expected);
    }
  });
  it("output contains no Unicode Devanagari and round-trips", () => {
    for (const [hindi] of cases) {
      const kruti = sandbox.unicodeToKrutidev(hindi);
      expect(DEVANAGARI.test(kruti), hindi).toBe(false);
      expect(normalizeRoundTrip(sandbox.krutidevToUnicode(kruti)), hindi)
        .toBe(normalizeRoundTrip(hindi));
    }
  });
  it("splitHindiRuns keeps English and digits out of Hindi segments", () => {
    const runs = sandbox.splitHindiRuns("Name: राम कुमार, Age 25, जिला गोंडा");
    expect(runs.filter(r => r.hindi).map(r => r.text)).toEqual(["राम कुमार", "जिला गोंडा"]);
    expect(runs.filter(r => !r.hindi).map(r => r.text).join("")).toBe("Name: , Age 25, ");
    expect(sandbox.splitHindiRuns("Plain English 123")).toEqual([{ text: "Plain English 123", hindi: false }]);
  });
});

describe("PDF to Word (buildMixedDocx) Kruti Dev output", () => {
  it("Hindi runs are Kruti-encoded with Kruti Dev 010 font, formatting preserved", async () => {
    const blocks = [
      { type: "paragraph", align: "center", runs: [
        { text: "सेवा में", bold: true, size: 14 },
      ]},
      { type: "paragraph", runs: [
        { text: "Name: राम कुमार, Age 25", size: 11, italic: true },
      ]},
      { type: "table", rows: [[
        { text: "जिला गोंडा", span: 1 },
        { text: "District Gonda", span: 1 },
      ]]},
    ];
    const blob = await sandbox.buildMixedDocx(blocks, { widthPt: 595, heightPt: 842 }, {});
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const doc = await zip.file("word/document.xml").async("string");
    // Hindi converted + font named, bold/size/alignment untouched
    expect(doc).toContain("lsok esa");
    expect(doc).toContain('w:ascii="Kruti Dev 010"');
    expect(doc).toContain('w:hAnsi="Kruti Dev 010"');
    expect(doc).toContain("<w:b/>");
    expect(doc).toContain('<w:sz w:val="26"/>');
    expect(doc).toContain('<w:jc w:val="center"/>');
    // Mixed run split: English/digits stay readable, Hindi converted
    expect(doc).toContain("Name: ");
    expect(doc).toContain("jke dqekj");
    expect(doc).toContain(", Age 25");
    expect(doc).toContain("<w:i/>");
    // Table cell Hindi converted, English cell untouched
    expect(doc).toContain("ftyk xksaMk");
    expect(doc).toContain("District Gonda");
    // No Unicode Devanagari anywhere in the document
    expect(DEVANAGARI.test(doc)).toBe(false);
  });

  it("English-only document is unaffected (no Kruti font, same text)", async () => {
    const blocks = [
      { type: "paragraph", runs: [{ text: "Hello World 123", bold: true, size: 12, fontFamily: "Calibri" }] },
    ];
    const blob = await sandbox.buildMixedDocx(blocks, { widthPt: 595, heightPt: 842 }, {});
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const doc = await zip.file("word/document.xml").async("string");
    expect(doc).toContain("Hello World 123");
    expect(doc).not.toContain("Kruti Dev");
    expect(doc).toContain('w:ascii="Calibri"');
  });
});

describe("PDF to Excel (applyCellFormattingToXlsx) Kruti Dev output", () => {
  async function buildWorkbook(rows, pagesFormatting) {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(sandbox.sanitizeSheetRows(rows));
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    return sandbox.applyCellFormattingToXlsx(wbout, pagesFormatting);
  }

  it("Hindi cells become Kruti rich-text runs; English parts stay readable", async () => {
    const out = await buildWorkbook(
      [["जिला गोंडा", "Name: राम कुमार, Age 25", "Plain English"]],
      [{ gridRanges: [], cellStyles: [{ r: 0, c: 0, bold: true, sizePt: 14 }], rowHeights: {}, cellEdges: [], pageGeometry: null }]
    );
    const zip = await JSZip.loadAsync(out);
    const ss = await zip.file("xl/worksheets/sheet1.xml").async("string");
    expect(ss).toContain('<rFont val="Kruti Dev 010"/>');
    expect(ss).toContain("ftyk xksaMk");
    expect(ss).toContain("jke dqekj");
    expect(ss).toContain("Name: ");
    expect(ss).toContain(", Age 25");
    expect(ss).toContain("Plain English");
    expect(DEVANAGARI.test(ss)).toBe(false);
    expect(ss).toContain('t="inlineStr"');
    // Cell formatting still applied via styles (bold 14pt on A1)
    const styles = await zip.file("xl/styles.xml").async("string");
    expect(styles).toContain("<b/>");
    expect(styles).toContain('<sz val="14"/>');
  });

  it("Hindi converts even with no other formatting to apply", async () => {
    const out = await buildWorkbook(
      [["विद्यालय"]],
      [{ gridRanges: [], cellStyles: [], rowHeights: {}, cellEdges: [], pageGeometry: null }]
    );
    const zip = await JSZip.loadAsync(out);
    const ss = await zip.file("xl/worksheets/sheet1.xml").async("string");
    expect(ss).toContain("fo|ky;");
    expect(ss).toContain('<rFont val="Kruti Dev 010"/>');
    expect(DEVANAGARI.test(ss)).toBe(false);
  });

  it("English-only workbook is returned byte-identical when no formatting", async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([["Hello", 123]]);
    XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
    const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const out = await sandbox.applyCellFormattingToXlsx(wbout,
      [{ gridRanges: [], cellStyles: [], rowHeights: {}, cellEdges: [], pageGeometry: null }]);
    expect(out).toBe(wbout);
  });
});
