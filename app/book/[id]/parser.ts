import { Paragraph } from "./types";

const STRUCTURED_CHAPTER_PREFIX = "\u0000WRITHA_CHAPTER:";

// ── DIALOGUE DETECTION ───────────────────────────────────────────────────
// Detects lines that are primarily spoken dialogue
function isDialogue(text: string): boolean {
  const t = text.trim();
  // Starts with opening quote (straight or curly)
  if (/^[""\u201C]/.test(t)) return true;
  // African/Nigerian dialogue style — starts with dash
  if (/^[\u2014\u2013—–]/.test(t)) return true;
  return false;
}

// ── CHAPTER DETECTION ────────────────────────────────────────────────────
function isChapterHeading(trimmed: string): boolean {
  return /^(chapter|prologue|epilogue|part|book|volume)\s+[\w\d\-]+/i.test(trimmed);
}

// ── SUBHEADING DETECTION ─────────────────────────────────────────────────
function isSubHeading(trimmed: string, words: string[], prevBlank: boolean, nextBlank: boolean): boolean {
  if (!prevBlank || !nextBlank) return false;
  if (trimmed.endsWith(".") || trimmed.endsWith(",") || trimmed.endsWith("?") || trimmed.endsWith("!")) return false;
  if (words.length < 2 || words.length > 9) return false;
  if (trimmed.length >= 60) return false;

  // Title Case check — majority of words capitalised
  const capitalisedCount = words.filter((w) => w.length > 0 && w[0] === w[0].toUpperCase()).length;
  return capitalisedCount / words.length >= 0.7;
}

// ── SECTION BREAK DETECTION ──────────────────────────────────────────────
function isSectionBreak(trimmed: string): boolean {
  return (
    /^[\*\-_~=#✦•◆▪]{3,}$/.test(trimmed) ||
    trimmed === "***" ||
    trimmed === "---" ||
    trimmed === "* * *" ||
    trimmed === "• • •" ||
    trimmed === "✦ ✦ ✦"
  );
}

// ── MAIN CLASSIFIER ──────────────────────────────────────────────────────
export function classifyParagraphs(raw: string, joinWrappedLines = false): Paragraph[] {
  const normalised = raw
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ");
  const lines = normalised.split("\n").map((line) => line.trim());
  const result: Paragraph[] = [];
  let idx = 0;
  let bodyLines: string[] = [];

  const flushBody = () => {
    if (!bodyLines.length) return;
    const text = bodyLines.reduce((joined, line) => {
      if (!joined) return line;
      return /[-\u2010\u00ad]$/.test(joined) && /^[a-z]/.test(line)
        ? `${joined.slice(0, -1)}${line}`
        : `${joined} ${line}`;
    }, "").replace(/\s+/g, " ").trim();
    if (text) result.push({ type: isDialogue(text) ? "dialogue" : "body", text, index: idx++ });
    bodyLines = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i];
    if (!trimmed) {
      flushBody();
      continue;
    }

    if (isSectionBreak(trimmed)) {
      flushBody();
      result.push({ type: "section_break", text: "✦ ✦ ✦", index: idx++ });
      continue;
    }

    const words = trimmed.split(/\s+/);
    const prevBlank = i === 0 || !lines[i - 1];
    const nextBlank = i === lines.length - 1 || !lines[i + 1];
    const structuredChapter = trimmed.startsWith(STRUCTURED_CHAPTER_PREFIX);
    const sectionHeading = /^(act|scene|section)\s+[\w\d\-]+/i.test(trimmed);
    const standaloneChapterNumber =
      (/^(I{1,3}|IV|VI{0,3}|IX|X{0,3}|XL|L|XC|C)\b\.?$/.test(trimmed) ||
        /^(\d{1,3}\.?)$/.test(trimmed)) && prevBlank && nextBlank;
    const allCapsChapter =
      trimmed === trimmed.toUpperCase() &&
      /^[A-Z0-9\s'’:-]+$/.test(trimmed) &&
      trimmed.length <= 56 && words.length >= 2 && words.length <= 7 &&
      !/^(ACT|SCENE|SECTION)\b/.test(trimmed) &&
      !/[.!?]$/.test(trimmed) && prevBlank && nextBlank;

    if (structuredChapter || isChapterHeading(trimmed) || standaloneChapterNumber || allCapsChapter) {
      flushBody();
      const title = structuredChapter
        ? trimmed.slice(STRUCTURED_CHAPTER_PREFIX.length).trim()
        : trimmed;
      result.push({ type: "chapter", text: title, index: idx++ });
      continue;
    }

    if (sectionHeading) {
      flushBody();
      result.push({ type: "sub_heading", text: trimmed, index: idx++ });
      continue;
    }

    if (isSubHeading(trimmed, words, prevBlank, nextBlank)) {
      flushBody();
      result.push({ type: "sub_heading", text: trimmed, index: idx++ });
      continue;
    }

    if (isDialogue(trimmed)) {
      flushBody();
      result.push({ type: "dialogue", text: trimmed, index: idx++ });
      continue;
    }

    if (!joinWrappedLines) flushBody();
    bodyLines.push(trimmed);
  }

  flushBody();
  return result;
}

// ── STRIP LEADING BLANKS ─────────────────────────────────────────────────
export function stripLeadingBlanks(paragraphs: Paragraph[]): Paragraph[] {
  let start = 0;
  while (start < paragraphs.length && paragraphs[start].type === "blank") {
    start++;
  }
  return start > 0 ? paragraphs.slice(start) : paragraphs;
}

// ── BUILD PAGES ──────────────────────────────────────────────────────────
// Splits paragraphs into pages based on estimated visual weight.
// Weight is calculated per paragraph type so chapter headings and
// dialogue take up the right amount of visual space.
export function buildPages(
  paragraphs: Paragraph[],
  fontSize:   number    = 18,
  margins:    number    = 26,
): Paragraph[][] {
  const pages:   Paragraph[][] = [];
  let current: Paragraph[] = [];
  let lineCount = 0;
  const contentWidth = Math.max(180, 360 - margins * 2);
  const charactersPerLine = Math.max(18, Math.floor(contentWidth / (fontSize * 0.52)));
  const linesPerPage = Math.max(10, Math.floor(570 / (fontSize * 1.65)));

  for (const p of paragraphs) {
    if (p.type === "blank") continue;

    const textLines = Math.max(1, Math.ceil(p.text.length / charactersPerLine));
    const weight = p.type === "chapter" ? 4 : p.type === "sub_heading" ? 2 :
      p.type === "section_break" ? 1.5 : textLines + 0.75;

    if (p.type === "chapter" && current.length > 0) {
      pages.push(current);
      current   = [];
      lineCount = 0;
    }

    const previousParagraph = current[current.length - 1];
    const keepHeadingWithFollowingText =
      previousParagraph?.type === "chapter" || previousParagraph?.type === "sub_heading";
    if (current.length > 0 && lineCount + weight > linesPerPage && !keepHeadingWithFollowingText) {
      pages.push(current);
      current = [];
      lineCount = 0;
    }

    current.push(p);
    lineCount += weight;
  }

  if (current.length > 0) pages.push(current);
  return pages;
}

// ── EXTRACT CONTENT ──────────────────────────────────────────────────────
export function extractContent(data: any): string {
  const hasChapters = Array.isArray(data.chapters) && data.chapters.length > 0;
  const fromChapters = () => data.chapters
    .map((ch: any) => {
      const title = ch.title ? `${STRUCTURED_CHAPTER_PREFIX}${String(ch.title).trim()}\n` : "";
      const content = ch.content || ch.text || ch.body || "";
      return title + content;
    })
    .join("\n\n");

  if (data.manuscriptMode === "chapters" && hasChapters) return fromChapters();
  if (typeof data.content === "string" && data.content.trim()) return data.content;
  if (typeof data.text    === "string" && data.text.trim())    return data.text;
  if (typeof data.body    === "string" && data.body.trim())    return data.body;

  if (hasChapters) return fromChapters();

  return "";
}

// ── SEARCH IN BOOK ───────────────────────────────────────────────────────
export interface SearchResult {
  pageIndex:  number;
  paraIndex:  number;
  paragraph:  Paragraph;
  matchStart: number;
  matchEnd:   number;
  snippet:    string;
}

export function searchInPages(
  pages:  Paragraph[][],
  query:  string,
): SearchResult[] {
  if (!query.trim()) return [];
  const results: SearchResult[] = [];
  const q = query.toLowerCase().trim();

  pages.forEach((page, pageIndex) => {
    page.forEach((para, paraIndex) => {
      const lower = para.text.toLowerCase();
      let idx = lower.indexOf(q);
      while (idx !== -1) {
        const snippetStart = Math.max(0, idx - 40);
        const snippetEnd   = Math.min(para.text.length, idx + q.length + 40);
        results.push({
          pageIndex,
          paraIndex,
          paragraph:  para,
          matchStart: idx,
          matchEnd:   idx + q.length,
          snippet:    (snippetStart > 0 ? "..." : "") +
                      para.text.slice(snippetStart, snippetEnd) +
                      (snippetEnd < para.text.length ? "..." : ""),
        });
        idx = lower.indexOf(q, idx + 1);
      }
    });
  });

  return results;
}

// ── CHAPTER MAP ──────────────────────────────────────────────────────────
export interface ChapterEntry {
  title:     string;
  pageIndex: number;
}

export function buildChapterMap(pages: Paragraph[][]): ChapterEntry[] {
  const chapters: ChapterEntry[] = [];
  pages.forEach((page, pageIndex) => {
    const first = page.find((p) => p.type === "chapter");
    if (first) {
      chapters.push({ title: first.text, pageIndex });
    }
  });
  return chapters;
}
