export const BOOK_STATUS = {
  draft: "draft",
  submitted: "submitted",
  published: "published",
} as const;

export type BookStatus = (typeof BOOK_STATUS)[keyof typeof BOOK_STATUS];
export type ManuscriptMode = "full" | "chapters";

export interface BookChapter {
  id?: string;
  title: string;
  content: string;
  type?: string;
  order?: number;
}

export const countWords = (text = ""): number =>
  text.trim().split(/\s+/).filter(Boolean).length;

export const countBookWords = (book: {
  manuscriptMode?: string;
  content?: string;
  chapters?: BookChapter[];
  sections?: BookChapter[];
}): number => {
  const sections = Array.isArray(book.sections) && book.sections.length ? book.sections : book.chapters;
  if (book.manuscriptMode === "chapters" && Array.isArray(sections)) {
    return sections.reduce((total, chapter) => total + countWords(chapter.content), 0);
  }
  return countWords(book.content || "");
};

export const resolveManuscriptMode = (book: {
  manuscriptMode?: string;
  chapters?: unknown;
  sections?: unknown;
}): ManuscriptMode => {
  if (book.manuscriptMode === "chapters") return "chapters";
  if (!book.manuscriptMode && Array.isArray(book.sections) && book.sections.length > 0) return "chapters";
  // Older books sometimes have chapters but no mode field.
  if (!book.manuscriptMode && Array.isArray(book.chapters) && book.chapters.length > 0) {
    return "chapters";
  }
  return "full";
};

export const mayEditBook = (status?: string): boolean =>
  !status || status === BOOK_STATUS.draft;

export const draftDisplayStatus = (book: { status?: string; reviewStatus?: string }): string => {
  if (book.status === BOOK_STATUS.submitted) return "In review";
  if (book.status === BOOK_STATUS.published) return "Published";
  if (book.reviewStatus === "rejected") return "Needs changes";
  return "Draft";
};
