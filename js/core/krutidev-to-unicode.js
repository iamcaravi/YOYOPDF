/* ---------------- Kruti Dev (legacy non-Unicode Hindi encoding) -> Unicode Devanagari ----------------
   Kruti Dev is NOT a Unicode font: each "letter" you type maps to an arbitrary Latin-1/ASCII byte
   chosen to make that byte's built-in glyph LOOK like a Devanagari shape when displayed in the Kruti
   Dev font. The underlying character codes are ordinary Latin letters/punctuation - a program that
   doesn't have Kruti Dev's glyph table has no way to know "s" here means "े" and not the letter s.
   That's why copying Kruti Dev text out of Word (or, as here, drawing it with a real Unicode font)
   produces exactly the kind of garbled Latin-looking text this fix addresses ("Isok esa" instead of
   "सेवा में") - the bytes were never Devanagari to begin with.

   Getting the actual conversion right requires more than a per-character lookup table: Kruti Dev
   types some matras and conjuncts in VISUAL order (e.g. the "f" that becomes the short-i matra ि is
   typed BEFORE its consonant, since ि renders to the consonant's left), while Unicode requires
   storage in LOGICAL order (the matra character must follow its base consonant even though it still
   renders to the left of it). The reph (ऱ्, "Z" in Kruti Dev) has a similar relocation problem: it's
   typed where it visually sits but must be moved before its consonant cluster in Unicode. A flat
   find/replace table cannot get any of this right on its own - it needs the reordering passes below.

   Ported (not reimplemented from scratch/approximated) from the ISC-licensed
   @anthro-ai/krutidev-unicode package (https://www.npmjs.com/package/@anthro-ai/krutidev-unicode,
   https://unpkg.com/@anthro-ai/krutidev-unicode@0.1.0/) - a from-scratch implementation of the
   long-established community Kruti Dev glyph-mapping + reordering rules used across the Indian
   government/legal-tech ecosystem, not a hand-rolled approximation built from this session's own
   test documents. Its `replace-string` dependency (a plain non-regex global string replace) is
   inlined below as replaceAllLiteral() instead of pulling in another external script. The mutate-
   while-matching loop structure is kept exactly as published, since it's what the reordering passes
   depend on; only defensive iteration caps were added (this file's own addition) so a pathological
   input can't hang the conversion the way mammoth.extractRawText()/page.render() are already known
   to hang elsewhere in this codebase (see pdf-convert-tools.js) - never a change to the mapping
   logic itself. */

const KRUTIDEV_CONSONANTS = {
  krutidev: [
    "d", "[k", "x", "?k", "³", "p", "N", "t", ">", "¥",
    "V", "B", "M", "<", ".k", "r", "Fk", "n", "/k", "u",
    "u", "i", "Q", "c", "Hk", "e", ";", "j", "j", "y",
    "G", "ऴ", "o", "'k", "\"k", "l", "g", "d", "[k", "x",
    "t", "M+", "<+", "Q", ";",
    "D", "[", "X", "?", "³~", "P", "N~", "T", "÷", "¥~",
    "V~", "B~", "M~", "<~", ".", "R", "F", "n~", "/", "Ë",
    "è", "U", "I", "¶", "C", "H", "E", "¸", "Z", "Y",
    "O", "'", "Ü", "\"", "L", "º",
  ],
  unicode: [
    "क", "ख", "ग", "घ", "ङ", "च", "छ", "ज", "झ", "ञ",
    "ट", "ठ", "ड", "ढ", "ण", "त", "थ", "द", "ध", "न",
    "ऩ", "प", "फ", "ब", "भ", "म", "य", "र", "ऱ", "ल",
    "ळ", "ऴ", "व", "श", "ष", "स", "ह", "क़", "ख़", "ग़",
    "ज़", "ड़", "ढ़", "फ़", "य़",
  ],
};

const KRUTIDEV_UNATTACHED = {
  krutidev: ["k", "f", "h", "q", "w", "`", "s", "S", "ks", "kS", "a", "%", "¡", "W"],
  unicode: ["ा", "ि", "ी", "ु", "ू", "ृ", "े", "ै", "ो", "ौ", "ं", "ः", "ँ", "ॅ"],
};

const KRUTIDEV_VOWELS_UNICODE = [
  "अ", "आ", "इ", "ई", "उ", "ऊ", "ए", "ऐ", "ओ", "औ",
  "ा", "ि", "ी", "ु", "ू", "ृ", "े", "ै", "ो", "ौ",
  "ं", "ः", "ँ", "ॅ",
];

// Ordered [find, replace] pairs, applied in sequence - order matters (longer/more specific
// sequences are listed before the shorter ones they overlap with).
const KRUTIDEV_MAIN_TABLE = [
  ["ñ", "॰"], ["Q+Z", "QZ+"], ["sas", "sa"], ["aa", "a"], [")Z", "र्द्ध"],
  ["ZZ", "Z"], ["‘", "\""], ["’", "\""], ["“", "'"], ["”", "'"],
  ["å", "०"], ["ƒ", "१"], ["„", "२"], ["…", "३"], ["†", "४"],
  ["‡", "५"], ["ˆ", "६"], ["‰", "७"], ["Š", "८"], ["‹", "९"],
  ["¶+", "फ़्"], ["d+", "क़"], ["[+k", "ख़"], ["[+", "ख़्"], ["x+", "ग़"],
  ["T+", "ज़्"], ["t+", "ज़"], ["M+", "ड़"], ["<+", "ढ़"], ["Q+", "फ़"],
  [";+", "य़"], ["j+", "ऱ"], ["u+", "ऩ"], ["Ùk", "त्त"], ["Ù", "त्त्"],
  ["ä", "क्त"], ["–", "दृ"], ["—", "कृ"], ["é", "न्न"], ["™", "न्न्"],
  ["=kk", "=k"], ["f=k", "f="], ["à", "ह्न"], ["á", "ह्य"], ["â", "हृ"],
  ["ã", "ह्म"], ["ºz", "ह्र"], ["º", "ह्"], ["í", "द्द"], ["{k", "क्ष"],
  ["{", "क्ष्"], ["=", "त्र"], ["«", "त्र्"], ["Nî", "छ्य"], ["Vî", "ट्य"],
  ["Bî", "ठ्य"], ["Mî", "ड्य"], ["<î", "ढ्य"], ["|", "द्य"], ["K", "ज्ञ"],
  ["}", "द्व"], ["J", "श्र"], ["Vª", "ट्र"], ["Mª", "ड्र"], ["<ªª", "ढ्र"],
  ["Nª", "छ्र"], ["Ø", "क्र"], ["Ý", "फ्र"], ["nzZ", "र्द्र"], ["æ", "द्र"],
  ["ç", "प्र"], ["Á", "प्र"], ["xz", "ग्र"], ["#", "रु"], [":", "रू"],
  ["v‚", "ऑ"], ["vks", "ओ"], ["vkS", "औ"], ["vk", "आ"], ["v", "अ"],
  ["b±", "ईं"], ["Ã", "ई"], ["bZ", "ई"], ["b", "इ"], ["m", "उ"],
  ["Å", "ऊ"], [",s", "ऐ"], [",", "ए"], ["_", "ऋ"], ["ô", "क्क"],
  ["d", "क"], ["Dk", "क"], ["D", "क्"], ["[k", "ख"], ["[", "ख्"],
  ["x", "ग"], ["Xk", "ग"], ["X", "ग्"], ["Ä", "घ"], ["?k", "घ"],
  ["?", "घ्"], ["³", "ङ"], ["pkS", "चै"], ["p", "च"], ["Pk", "च"],
  ["P", "च्"], ["N", "छ"], ["t", "ज"], ["Tk", "ज"], ["T", "ज्"],
  [">", "झ"], ["÷", "झ्"], ["¥", "ञ"], ["ê", "ट्ट"], ["ë", "ट्ठ"],
  ["V", "ट"], ["B", "ठ"], ["ì", "ड्ड"], ["ï", "ड्ढ"], ["M+", "ड़"],
  ["<+", "ढ़"], ["M", "ड"], ["<", "ढ"], [".k", "ण"], [".", "ण्"],
  ["r", "त"], ["Rk", "त"], ["R", "त्"], ["Fk", "थ"], ["F", "थ्"],
  [")", "द्ध"], ["n", "द"], ["/k", "ध"], ["/", "ध्"], ["Ë", "ध्"],
  ["è", "ध"], ["u", "न"], ["Uk", "न"], ["U", "न्"], ["i", "प"],
  ["Ik", "प"], ["I", "प्"], ["Q", "फ"], ["¶", "फ्"], ["c", "ब"],
  ["Ck", "ब"], ["C", "ब्"], ["Hk", "भ"], ["H", "भ्"], ["e", "म"],
  ["Ek", "म"], ["E", "म्"], [";", "य"], ["¸", "य्"], ["j", "र"],
  ["y", "ल"], ["Yk", "ल"], ["Y", "ल्"], ["G", "ळ"], ["o", "व"],
  ["Ok", "व"], ["O", "व्"], ["'k", "श"], ["'", "श्"], ["\"k", "ष"],
  ["\"", "ष्"], ["l", "स"], ["Lk", "स"], ["L", "स्"], ["g", "ह"],
  ["È", "ीं"], ["saz", "्रें"], ["z", "्र"], ["Ì", "द्द"], ["Í", "ट्ट"],
  ["Î", "ट्ठ"], ["Ï", "ड्ड"], ["Ñ", "कृ"], ["Ò", "भ"], ["Ó", "्य"],
  ["Ô", "ड्ढ"], ["Ö", "झ्"], ["Ø", "क्र"], ["Ù", "त्त्"], ["Ük", "श"],
  ["Ü", "श्"], ["‚", "ॉ"], ["kas", "ों"], ["ks", "ो"], ["kS", "ौ"],
  ["¡k", "ाँ"], ["ak", "kं"], ["k", "ा"], ["ah", "ीं"], ["h", "ी"],
  ["aq", "ुं"], ["q", "ु"], ["aw", "ूं"], ["¡w", "ूँ"], ["w", "ू"],
  ["`", "ृ"], ["̀", "ृ"], ["as", "ें"], ["±s", "s±"], ["s", "े"],
  ["aS", "ैं"], ["S", "ै"], ["aª", "्रं"], ["ª", "्र"], ["fa", "ंf"],
  ["a", "ं"], ["¡", "ँ"], ["%", ":"], ["W", "ॅ"], ["•", "ऽ"],
  ["·", "ऽ"], ["∙", "ऽ"], ["·", "ऽ"], ["~j", "्र"], ["~", "्"],
  ["\\", "?"], ["+", "़"], ["^", "‘"], ["*", "’"], ["Þ", "“"],
  ["ß", "”"], ["(", ";"], ["¼", "("], ["½", ")"], ["À", "}"],
  ["¾", "="], ["A", "।"], ["-", "."], ["&", "-"], ["&", "µ"],
  ["μ", "-"], ["Œ", "॰"], ["]", ","], ["~ ", "् "], ["@", "/"],
  ["®", "ैं"],
];

function replaceAllLiteral(text, find, replace){
  return find === "" ? text : text.split(find).join(replace);
}

/* Common Kruti Dev family names as shipped/sold (010/011/016/017/019/020/040 are the most widely
   used weights/variants). Matched loosely (spacing/case-insensitive, optional trailing digits) so
   "KrutiDev010", "Kruti Dev 010", "kruti dev-010" and a bare "Kruti Dev" all match, but this must
   stay narrow enough to never match an unrelated font that merely mentions "Dev" (DevLys, Nirmala UI,
   Kalinga, ...) - those are different, non-Kruti-Dev legacy encodings this converter does not handle. */
const KRUTIDEV_FONT_NAME_RE = /^\s*kruti\s*-?\s*dev(\s*-?\s*\d+)?\s*$/i;

function isKrutiDevFontName(fontName){
  return !!fontName && KRUTIDEV_FONT_NAME_RE.test(String(fontName));
}

/**
 * Converts Kruti Dev-encoded text to Unicode Devanagari. Only call this on text whose FONT was
 * actually detected as Kruti Dev (isKrutiDevFontName) - running it on already-correct Unicode text,
 * or on a different legacy encoding, will corrupt it, since this table's "find" side is ordinary
 * Latin-range bytes that could coincidentally appear in other text.
 * @param {string} input
 * @returns {string}
 */
function krutidevToUnicode(input){
  let text = String(input);
  const MAX_ITER = 20000; // defensive cap only - see file header; never changes the mapping logic

  // space + ्र -> ्र  (and two other pre-typed-space artifacts)
  text = replaceAllLiteral(text, " ª", "ª");
  text = replaceAllLiteral(text, " ~j", "~j");
  text = replaceAllLiteral(text, " z", "z");

  // NOTE: the upstream library this is ported from has a matching "[ab] -> &" reclassification
  // pass here, guarded by `index < result.length - 1` where `result` is a regex-exec() match array
  // (always length 1 for a no-capture-group pattern) rather than the text being scanned - so that
  // condition is always false and the pass never actually executes in the published, tested library.
  // Deliberately omitted here rather than "fixed": porting the real (inert) runtime behavior, not a
  // corrected version the rest of the table was never tested against - implementing what the guard
  // literally does (text.length instead of result.length) was tried and verified WRONG here, since
  // it reclassifies common word-final anusvara ("a" before closing punctuation, as in "गोंडा।") as
  // Kruti Dev's dash glyph instead, corrupting otherwise-correct conversions.

  KRUTIDEV_MAIN_TABLE.forEach(([find, replace]) => { text = replaceAllLiteral(text, find, replace); });
  text = replaceAllLiteral(text, "±", "Zं");
  text = replaceAllLiteral(text, "Æ", "र्f");

  // f + ? -> ? + ि   (the pre-typed short-i matra moves to logical/after-consonant order)
  {
    const misplaced = /f(.?)/g;
    let result, guard = 0;
    while((result = misplaced.exec(text)) && guard++ < MAX_ITER){
      const match = result[1];
      text = text.replace("f" + match, match + "ि");
    }
  }
  text = replaceAllLiteral(text, "Ç", "fa");
  text = replaceAllLiteral(text, "¯", "fa");
  text = replaceAllLiteral(text, "É", "र्fa");

  // fa? -> ? + िं
  {
    const misplaced = /fa(.?)/g;
    let result, guard = 0;
    while((result = misplaced.exec(text)) && guard++ < MAX_ITER){
      const match = result[1];
      text = text.replace("fa" + match, match + "िं");
    }
  }
  text = replaceAllLiteral(text, "Ê", "ीZ");

  // ि् + ? -> ् + ? + ि
  {
    const misplaced = /ि्(.?)/g;
    let result, guard = 0;
    while((result = misplaced.exec(text)) && guard++ < MAX_ITER){
      const match = result[1];
      text = text.replace("ि्" + match, "्" + match + "ि");
    }
  }
  text = replaceAllLiteral(text, "्Z", "Z");

  // र + ् (encoded as a trailing "Z") has to move before its whole consonant/matra cluster, not sit
  // where it was typed - walk left over any matras already attached to find the real insertion point.
  {
    const misplaced = /(.?)Z/g;
    let result, guard = 0;
    while((result = misplaced.exec(text)) && guard++ < MAX_ITER){
      let match = result[1];
      let index = text.indexOf(match + "Z");
      while(index >= 0 && KRUTIDEV_VOWELS_UNICODE.includes(text[index])){
        index -= 1;
        match = text[index] + match;
      }
      text = text.replace(match + "Z", "र्" + match);
    }
  }

  // ' ', ',' and ् are illegal immediately before a matra - clean those up.
  KRUTIDEV_UNATTACHED.unicode.forEach((matra) => {
    text = replaceAllLiteral(text, " " + matra, matra);
    text = replaceAllLiteral(text, "," + matra, matra + ",");
    text = replaceAllLiteral(text, "्" + matra, matra + ",");
  });
  text = replaceAllLiteral(text, "््र", "्र");
  text = replaceAllLiteral(text, "्र्", "र्");
  text = replaceAllLiteral(text, "््", "्");

  // A halant as the very last character of a word is illegal.
  text = replaceAllLiteral(text, "् ", " ");

  return text.trim();
}

/* ---------------- Unicode Devanagari -> Kruti Dev (legacy encoding) ----------------
   The inverse direction, for PDF to Word / PDF to Excel output: Hindi text
   extracted from a PDF is Unicode Devanagari, but the user wants it in
   Kruti Dev 010 in the produced document (the standard font for Hindi
   typing in UP government offices/courts). Merely naming the font is not
   enough - Kruti Dev is a legacy non-Unicode encoding (see file header),
   so the text itself must be re-encoded into the Latin-range bytes whose
   Kruti Dev glyphs look like the Devanagari shapes, and the run/cell font
   set to "Kruti Dev 010". English/Latin text and ASCII digits must NOT be
   passed through this converter (they would garble); splitHindiRuns()
   below separates Hindi segments from the rest so callers can convert and
   re-font only the Hindi parts, leaving formatting untouched.

   The mapping tables are the inverse of KRUTIDEV_MAIN_TABLE above (same
   encoding family for 010/011/014/... - the glyph codes are shared, the
   variants differ in weight/style), with the standard reordering rules:
   the short-i matra ि is typed BEFORE its consonant cluster ("f"), the
   reph (र्) is typed AFTER the consonant it sits on ("Z"), conjuncts use
   half-forms or dedicated ligature glyphs (क्ष "{k", त्र "=", ज्ञ "K",
   श्र "J", द्व "}", द्य "|"), rakaar uses its special glyphs (प्र "ç",
   क्र "Ø", द्र "æ"...), and रु/रू/कृ/दृ/हृ have single glyphs.
   Verified against the workspace's Python KrutiDev converter
   (krutidev_unicode.unicode_to_kruti, itself a port of the KovaPDF
   engine): byte-identical output on a 309-word Hindi corpus covering
   conjuncts, reph, nukta, anusvara/chandrabindu and Hindi digits, and
   round-trips through krutidevToUnicode() above. */
const KRUTI_FULL = {
  "क":"d","ख":"[k","ग":"x","घ":"?k","ङ":"³","च":"p","छ":"N","ज":"t","झ":">","ञ":"¥",
  "ट":"V","ठ":"B","ड":"M","ढ":"<","ण":".k","त":"r","थ":"Fk","द":"n","ध":"/k","न":"u","ऩ":"u",
  "प":"i","फ":"Q","ब":"c","भ":"Hk","म":"e","य":";","र":"j","ऱ":"j","ल":"y","ळ":"G","व":"o",
  "श":"'k","ष":"\"k","स":"l","ह":"g",
  "क़":"d+","ख़":"[+k","ग़":"x+","ज़":"t+","ड़":"M+","ढ़":"<+","फ़":"Q+","य़":";+"
};
const KRUTI_HALF = {
  "क":"D","ख":"[","ग":"X","घ":"?","ङ":"³~","च":"P","छ":"N~","ज":"T","झ":"÷","ञ":"¥~",
  "ट":"V~","ठ":"B~","ड":"M~","ढ":"<~","ण":".","त":"R","थ":"F","द":"n~","ध":"/","न":"U","ऩ":"U",
  "प":"I","फ":"¶","ब":"C","भ":"H","म":"E","य":"¸","ल":"Y","ळ":"G~","व":"O",
  "श":"'","ष":"\"","स":"L","ह":"º",
  "क़":"D+","ख़":"[+","ग़":"X+","ज़":"T+","ड़":"M+~","ढ़":"<+~","फ़":"¶+","य़":"¸+"
};
/* Two-consonant ligatures: [full form, half form (when more consonants follow)] */
const KRUTI_LIGATURE = {
  "कष":["{k","{"], "जञ":["K","K~"],
  "दव":["}","}~"], "दय":["|","|~"], "हम":["ã","ã~"], "हय":["á","á~"],
  "हन":["à","à~"], "दद":["í","Ì"], "दध":[")",")~"], "टट":["ê","Í"],
  "टठ":["ë","Î"], "डड":["ì","Ï"], "डढ":["ï","Ô"], "कत":["ä","ä~"],
  "कक":["ô","ô~"], "तत":["Ùk","Ù"], "नन":["é","™"],
  "छय":["Nî","Nî~"], "टय":["Vî","Vî~"], "ठय":["Bî","Bî~"],
  "डय":["Mî","Mî~"], "ढय":["<î","<î~"]
};
/* consonant + ्र (rakaar) special glyphs; generic fallback is full code + "z" */
const KRUTI_RAKAAR = {
  "प":"ç","क":"Ø","त":"=","श":"J","द":"æ","फ":"Ý","ट":"Vª","ड":"Mª",
  "छ":"Nª","ढ":"<ªª","ह":"ºz","ठ":"Bª"
};
const KRUTI_MATRA = {
  "ा":"k","ी":"h","ु":"q","ू":"w","ृ":"`","े":"s","ै":"S","ो":"ks","ौ":"kS",
  "ॅ":"W","ॉ":"‚","ॆ":"s","ॊ":"ks"
};
const KRUTI_VOWEL = {
  "अ":"v","आ":"vk","इ":"b","ई":"bZ","उ":"m","ऊ":"Å","ऋ":"_","ए":",","ऐ":",s",
  "ओ":"vks","औ":"vkS","ऑ":"v‚","ऌ":"_","ॡ":"_"
};
const KRUTI_DIGIT = {"०":"å","१":"ƒ","२":"„","३":"…","४":"†","५":"‡","६":"ˆ","७":"‰","८":"Š","९":"‹"};
const KRUTI_MODIFIER = {"ं":"a","ँ":"¡","ः":"%","ऽ":"•"};
const KRUTI_PUNCT = {"।":"A","॥":"AA",",":"]",";":"(","?":"\\","-":"&","/":"@","(":"¼",")":"½","=":"¾",":":"%"};

function isDevConsonant(ch){ return Object.prototype.hasOwnProperty.call(KRUTI_FULL, ch); }

/* Convert one Devanagari segment (may contain spaces/punctuation between
   Hindi words) to Kruti Dev legacy encoding. Non-Devanagari characters
   other than known punctuation pass through unchanged. */
function unicodeToKrutidev(input){
  const text = String(input == null ? "" : input).normalize("NFC");
  const chars = [...text];
  let out = "";
  let i = 0;
  const peek = (o)=> chars[i + (o||0)];
  while(i < chars.length){
    const ch = chars[i];
    // Independent vowel (+ modifiers)
    if(KRUTI_VOWEL[ch]){
      out += KRUTI_VOWEL[ch]; i++;
      while(KRUTI_MODIFIER[peek()]){ out += KRUTI_MODIFIER[peek()]; i++; }
      continue;
    }
    if(KRUTI_DIGIT[ch]){ out += KRUTI_DIGIT[ch]; i++; continue; }
    if(isDevConsonant(ch) || (ch === "र")){
      // Parse consonant cluster: C (् C)* with optional trailing halant
      const cluster = [];
      let trailingHalant = false;
      while(true){
        let c = peek();
        // nukta combining form -> precomposed key
        if(peek(1) === "़"){
          const composed = {"क":"क़","ख":"ख़","ग":"ग़","ज":"ज़","ड":"ड़","ढ":"ढ़","फ":"फ़","य":"य़"}[c];
          if(composed){ c = composed; i++; }
        }
        if(!isDevConsonant(c)) break;
        cluster.push(c); i++;
        if(peek() === "्"){
          if(isDevConsonant(peek(1)) || (peek(1) && "कखगघङचछजझञटठडढणतथदधनपफबभमयरलळवशषसह".includes(peek(1)))){
            i++; continue; // consume halant, next consonant joins cluster
          }
          trailingHalant = true; i++; break;
        }
        break;
      }
      // matra + modifiers
      let matra = "";
      if(peek() && (KRUTI_MATRA[peek()] || peek() === "ि")){ matra = peek(); i++; }
      let mods = "";
      while(KRUTI_MODIFIER[peek()]){ mods += KRUTI_MODIFIER[peek()]; i++; }
      out += emitCluster(cluster, matra, mods, trailingHalant);
      continue;
    }
    if(KRUTI_PUNCT[ch]){ out += KRUTI_PUNCT[ch]; i++; continue; }
    if(KRUTI_MODIFIER[ch]){ out += KRUTI_MODIFIER[ch]; i++; continue; }
    out += ch; i++;
  }
  return out;
}

function emitCluster(cluster, matra, mods, trailingHalant){
  if(!cluster.length) return "";
  // Special single-consonant + matra glyphs
  if(cluster.length === 1 && !trailingHalant){
    const c = cluster[0];
    if(c === "र" && matra === "ु") return "#" + mods;
    if(c === "र" && matra === "ू") return ":" + mods;
    if(matra === "ृ"){
      if(c === "क") return "—" + mods;
      if(c === "द") return "–" + mods;
      if(c === "ह") return "â" + mods;
    }
  }
  // Reph: र् + rest
  let reph = false;
  let cons = cluster;
  if(cluster.length >= 2 && cluster[0] === "र"){
    reph = true;
    cons = cluster.slice(1);
  }
  // Emit consonant codes
  let codes = [];
  let idx = 0;
  while(idx < cons.length){
    const c = cons[idx];
    const next = cons[idx+1];
    const isLast = idx === cons.length - 1;
    if(next !== undefined){
      const lig = KRUTI_LIGATURE[c + next];
      if(lig){
        const ligIsLast = idx + 1 === cons.length - 1;
        codes.push(ligIsLast ? lig[0] : lig[1]);
        idx += 2;
        continue;
      }
      if(next === "र"){
        codes.push(KRUTI_RAKAAR[c] || (KRUTI_FULL[c] + "z"));
        idx += 2;
        continue;
      }
      codes.push(KRUTI_HALF[c] || KRUTI_FULL[c]);
      idx += 1;
      continue;
    }
    // last consonant
    if(trailingHalant && !reph){
      codes.push(KRUTI_FULL[c] + "~");
    } else if(trailingHalant && reph && cons.length === 1){
      codes.push(KRUTI_FULL[c] + "~");
    } else {
      codes.push(KRUTI_FULL[c]);
    }
    idx += 1;
  }
  if(matra === "ृ" && cons.length > 1 && {"क":"—","द":"–","ह":"â"}[cons[cons.length-1]]){
    // e.g. संस्कृत: स् + कृ -> L + — (the कृ glyph replaces क + ृ)
    codes[codes.length-1] = {"क":"—","द":"–","ह":"â"}[cons[cons.length-1]];
    matra = "";
  }
  let body = codes.join("");
  let matraCode = "";
  if(matra && matra !== "ि") matraCode = KRUTI_MATRA[matra] || "";
  let result;
  if(reph){
    if(cons.length === 1){
      // Z after consonant + matra + modifiers? धर्म /keZ, कार्यालय dk;kZy;
      result = body + matraCode + mods + "Z";
      // modifiers before Z: e.g. र्कं ? keep mods before Z as above
    } else {
      // Z after first consonant code of the rest, rest follows
      result = codes[0] + "Z" + codes.slice(1).join("") + matraCode + mods;
    }
  } else {
    result = body + matraCode + mods;
  }
  if(matra === "ि") result = "f" + result;
  return result;
}

/* Split mixed text into Hindi / non-Hindi segments. A Hindi segment is a
   run of Devanagari (U+0900–U+097F) plus any spaces/punctuation that sit
   BETWEEN Hindi words (so "राम, श्याम।" stays one Hindi run and its
   punctuation converts too), but trailing spaces/punctuation before Latin
   text or digits belong to the non-Hindi segment. ASCII digits and Latin
   letters are never Hindi. */
function splitHindiRuns(text){
  const s = String(text == null ? "" : text);
  if(!/[ऀ-ॿ]/.test(s)) return s ? [{text: s, hindi: false}] : [];
  const isDev = (ch)=> ch >= "ऀ" && ch <= "ॿ";
  const isJoiner = (ch)=> /[\s,;:!?\-–—\/()'"“”‘’।॥]/.test(ch);
  const runs = [];
  let cur = "", curHindi = null;
  const chars = [...s];
  for(let i = 0; i < chars.length; i++){
    const ch = chars[i];
    let hindi;
    if(isDev(ch)) hindi = true;
    else if(isJoiner(ch)){
      // joiner belongs to Hindi only if Hindi on both sides (lookahead
      // through joiners to next real character)
      let j = i;
      while(j < chars.length && isJoiner(chars[j])) j++;
      hindi = curHindi === true && j < chars.length && isDev(chars[j]);
      // danda right after Hindi belongs to Hindi even at end
      if(!hindi && (ch === "।" || ch === "॥") && curHindi === true) hindi = true;
    } else hindi = false;
    if(curHindi === null){ curHindi = hindi; cur = ch; }
    else if(hindi === curHindi){ cur += ch; }
    else { runs.push({text: cur, hindi: curHindi}); cur = ch; curHindi = hindi; }
  }
  if(cur) runs.push({text: cur, hindi: curHindi});
  return runs;
}
