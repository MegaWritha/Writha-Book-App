import { Paragraph } from "./types";

const STRUCTURED_CHAPTER_PREFIX = "\u0000WRITHA_CHAPTER:";
const STRUCTURED_SECTION_PREFIX = "\u0000WRITHA_SECTION:";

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
export function classifyParagraphs(raw: string, joinWrappedLines = false, workType?: string): Paragraph[] {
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
    const isPlaySpeaker = workType === "Play" &&
      /^[A-Z][A-Z0-9 .’'-]{0,27}$/.test(trimmed) && words.length <= 4 &&
      i < lines.length - 1 && !!lines[i + 1] && !/^[A-Z][A-Z0-9 .’'-]{0,27}$/.test(lines[i + 1]);
    const structuredChapter = trimmed.startsWith(STRUCTURED_CHAPTER_PREFIX);
    const structuredSection = trimmed.startsWith(STRUCTURED_SECTION_PREFIX);
    const sectionHeading = /^(act|scene|chapter|part|poem|essay|entry|section|story|prologue|epilogue|book|volume)\s+[\w\d\-]+/i.test(trimmed);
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

    if (structuredSection) {
      flushBody();
      const encoded = trimmed.slice(STRUCTURED_SECTION_PREFIX.length).trim();
      try {
        const section = JSON.parse(encoded) as { title?: string; type?: string };
        const title = typeof section.title === "string" ? section.title : "Section";
        const type = String(section.type || "section").toLowerCase();
        result.push({ type: type === "chapter" ? "chapter" : "section_heading", text: title, index: idx++ });
      } catch {
        result.push({ type: "section_heading", text: encoded || "Section", index: idx++ });
      }
      continue;
    }

    if (/^(\(.*\)|\[.*\])$/.test(trimmed)) {
      flushBody();
      result.push({ type: "stage_direction", text: trimmed, index: idx++ });
      continue;
    }

    if (isPlaySpeaker) {
      flushBody();
      result.push({ type: "speaker", text: trimmed, index: idx++ });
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

/** Build swipe pages from real rendered paragraph heights. The source manuscript
 * remains untouched; view fragments split only at rendered line edges. */
export function buildMeasuredPages(
  paragraphs: Paragraph[],
  paragraphHeights: Record<number, number>,
  availableHeight: number,
  renderedLines: Record<number, string[]> = {},
  lineHeight = 29,
  paragraphGap = 16,
): Paragraph[][] {
  const pages: Paragraph[][] = [];
  let current: Paragraph[] = [];
  let usedHeight = 0;

  const pushPage = () => {
    if (!current.length) return;
    pages.push(current);
    current = [];
    usedHeight = 0;
  };

  for (let i = 0; i < paragraphs.length; i++) {
    const paragraph = paragraphs[i];
    if (paragraph.type === "blank") continue;
    const height = Math.max(1, paragraphHeights[paragraph.index] || 1);
    const lines = renderedLines[paragraph.index];

    // Let prose use the remaining page area rather than moving a whole paragraph
    // to the next page. Break only at the renderer's actual line edges. Joining
    // the resulting fragments reproduces the original paragraph text exactly.
    if ((paragraph.type === "body" || paragraph.type === "dialogue") &&
        height > availableHeight - usedHeight && lines?.length && lines.join("") === paragraph.text) {
      if (current.length && availableHeight - usedHeight < lineHeight * 2) pushPage();
      let lineIndex = 0;
      while (lineIndex < lines.length) {
        let lineCapacity = Math.floor((availableHeight - usedHeight - paragraphGap) / lineHeight);
        if (lineCapacity < 2 && current.length) {
          pushPage();
          lineCapacity = Math.floor((availableHeight - paragraphGap) / lineHeight);
        }
        lineCapacity = Math.max(1, lineCapacity);
        const remaining = lines.length - lineIndex;
        // The remaining text fits on this page; retain the original whole
        // paragraph when it has not been split yet, including its true measured
        // height, or add only the final continuation fragment.
        if (remaining <= lineCapacity) {
          if (lineIndex === 0) {
            current.push(paragraph);
            usedHeight += height;
          } else {
            const finalLines = lines.slice(lineIndex);
            current.push({ ...paragraph, text: finalLines.join("") });
            usedHeight += finalLines.length * lineHeight + paragraphGap;
          }
          lineIndex = lines.length;
          continue;
        }
        if (remaining > lineCapacity && remaining - lineCapacity === 1 && lineCapacity > 2) lineCapacity--;
        const chunkLines = lines.slice(lineIndex, lineIndex + lineCapacity);
        const chunk: Paragraph = { ...paragraph, text: chunkLines.join("") };
        current.push(chunk);
        usedHeight += chunkLines.length * lineHeight + paragraphGap;
        lineIndex += chunkLines.length;
        if (lineIndex < lines.length) pushPage();
      }
      continue;
    }
    const next = paragraphs[i + 1];
    const isHeading = paragraph.type === "chapter" || paragraph.type === "section_heading" || paragraph.type === "sub_heading" || paragraph.type === "speaker" || paragraph.type === "stage_direction";
    const nextHeight = next && next.type !== "blank"
      ? Math.max(1, paragraphHeights[next.index] || 1)
      : 0;

    if (paragraph.type === "chapter" && current.length) pushPage();
    if (paragraph.type === "chapter" && current.length === 0) usedHeight = 44;

    // Avoid leaving a heading at the foot of a page without its first paragraph.
    const keepWithNext = isHeading && !!next && next.type !== "chapter";
    const groupHeight = height + (keepWithNext ? nextHeight : 0);
    if (current.length && usedHeight + groupHeight > availableHeight) pushPage();

    current.push(paragraph);
    usedHeight += height;
  }

  pushPage();
  return pages;
}

// ── EXTRACT CONTENT ──────────────────────────────────────────────────────
export function extractContent(data: any): string {
  const storedSections = Array.isArray(data.sections) && data.sections.length > 0
    ? data.sections
    : Array.isArray(data.chapters) ? data.chapters : [];
  const hasChapters = storedSections.length > 0;
  const fromChapters = () => storedSections
    .map((ch: any) => {
      const title = ch.title
        ? `${STRUCTURED_SECTION_PREFIX}${JSON.stringify({ title: String(ch.title).trim(), type: String(ch.type || "chapter") })}\n`
        : "";
      const content = ch.content || ch.text || ch.body || "";
      return title + content;
    })
    .join("\n\n");

  if ((data.manuscriptMode === "chapters" || data.contentMode === "sections" || (!data.manuscriptMode && Array.isArray(data.sections) && data.sections.length > 0)) && hasChapters) return fromChapters();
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
  sourceStart: number;
  snippet:    string;
}

export function searchInPages(
  pages:  Paragraph[][],
  query:  string,
): SearchResult[] {
  if (!query.trim()) return [];
  const results: SearchResult[] = [];
  const sourceOffsets = new Map<number, number>();
  const q = query.toLowerCase().trim();

  pages.forEach((page, pageIndex) => {
    page.forEach((para, paraIndex) => {
      const lower = para.text.toLowerCase();
      const sourceOffset = sourceOffsets.get(para.index) || 0;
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
          sourceStart: sourceOffset + idx,
          snippet:    (snippetStart > 0 ? "..." : "") +
                      para.text.slice(snippetStart, snippetEnd) +
                      (snippetEnd < para.text.length ? "..." : ""),
        });
        idx = lower.indexOf(q, idx + 1);
      }
      sourceOffsets.set(para.index, sourceOffset + para.text.length);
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
    const first = page.find((p) => p.type === "chapter" || p.type === "section_heading");
    if (first) {
      chapters.push({ title: first.text, pageIndex });
    }
  });
  return chapters;
}
