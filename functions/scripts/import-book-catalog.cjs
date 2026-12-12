const fs = require("node:fs");
const path = require("node:path");
const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");

const MAX_CHUNK_BYTES = 180 * 1024;
const MAX_BATCH_WRITES = 400;
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const valueAfter = (flag) => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const projectId = args.find((arg) => !arg.startsWith("-") && arg !== valueAfter("--input"))
  || process.env.GCLOUD_PROJECT
  || process.env.GOOGLE_CLOUD_PROJECT;
const inputPath = valueAfter("--input") || path.join(__dirname, "book-catalog.ndjson");

if (!projectId || !fs.existsSync(inputPath)) {
  console.error("Usage: npm run catalog:import -- <firebase-project-id> --input <catalog.ndjson> [--apply]");
  console.error("Without --apply the script validates the file and prints a dry run only.");
  process.exit(1);
}

initializeApp({ credential: applicationDefault(), projectId });
const db = getFirestore();

function splitAtUtf8Boundaries(text, maxBytes = MAX_CHUNK_BYTES) {
  const parts = [];
  let part = "";
  let bytes = 0;
  for (const character of text) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > maxBytes && part) {
      parts.push(part);
      part = "";
      bytes = 0;
    }
    part += character;
    bytes += size;
  }
  if (part) parts.push(part);
  return parts;
}

function normalizeBook(book, lineNumber) {
  const fail = (message) => { throw new Error(`Line ${lineNumber}: ${message}`); };
  if (!book || typeof book !== "object" || Array.isArray(book)) fail("expected a JSON object.");
  const requiredStrings = ["source", "sourceId", "sourceUrl", "title", "authorName", "coverUrl", "coverSourceUrl"];
  for (const field of requiredStrings) {
    if (typeof book[field] !== "string" || !book[field].trim()) fail(`missing ${field}.`);
  }
  for (const field of ["sourceUrl", "coverUrl", "coverSourceUrl"]) {
    if (!/^https:\/\//i.test(book[field])) fail(`${field} must be an HTTPS link.`);
  }
  if (book.rightsReviewedFor !== "NG" || book.rightsStatus !== "approved" || !book.rightsNotes?.trim()) {
    fail("rights must be reviewed for Nigeria and include rightsStatus=approved and rightsNotes.");
  }
  if (book.coverRightsStatus !== "approved" || !book.coverRightsNotes?.trim()) {
    fail("cover image rights must be approved and documented separately.");
  }
  if (!Array.isArray(book.chapters) || book.chapters.length === 0) fail("chapters must contain the full readable text.");

  const chapters = [];
  let wordCount = 0;
  let order = 0;
  for (let chapterIndex = 0; chapterIndex < book.chapters.length; chapterIndex++) {
    const chapter = book.chapters[chapterIndex];
    if (!chapter || typeof chapter.content !== "string" || !chapter.content.trim()) {
      fail(`chapter ${chapterIndex + 1} has no text.`);
    }
    const title = typeof chapter.title === "string" && chapter.title.trim()
      ? chapter.title.trim()
      : `Chapter ${chapterIndex + 1}`;
    wordCount += chapter.content.trim().split(/\s+/).filter(Boolean).length;
    const chunks = splitAtUtf8Boundaries(chapter.content);
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      chapters.push({
        id: `${String(chapterIndex).padStart(5, "0")}_${String(chunkIndex).padStart(5, "0")}`,
        chapterIndex,
        chunkIndex,
        order: order++,
        title,
        content: chunks[chunkIndex],
      });
    }
  }
  if (chapters.length > 5000) fail("book is split into too many chunks; review the source file.");

  const sourceKey = String(book.source).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 60);
  const sourceIdKey = String(book.sourceId).trim().replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100);
  if (!sourceKey || !sourceIdKey) fail("source and sourceId must form a document ID.");
  const id = `catalog_${sourceKey}_${sourceIdKey}`;
  const title = book.title.trim();
  const authorName = book.authorName.trim();
  const metadata = {
    title,
    titleLower: title.toLocaleLowerCase(),
    authorName,
    authorNameLower: authorName.toLocaleLowerCase(),
    genre: typeof book.genre === "string" && book.genre.trim() ? book.genre.trim() : "Classic Literature",
    description: typeof book.description === "string" ? book.description.trim().slice(0, 4000) : "",
    coverUrl: book.coverUrl.trim(),
    cover: book.coverUrl.trim(),
    coverSourceUrl: book.coverSourceUrl.trim(),
    language: typeof book.language === "string" ? book.language : "en",
    status: "published",
    reviewStatus: "approved",
    isPublished: true,
    isCatalogBook: true,
    catalogSource: book.source.trim(),
    catalogSourceId: String(book.sourceId).trim(),
    sourceUrl: book.sourceUrl.trim(),
    rightsReviewedFor: "NG",
    rightsStatus: "approved",
    rightsNotes: book.rightsNotes.trim(),
    coverRightsStatus: "approved",
    coverRightsNotes: book.coverRightsNotes.trim(),
    price: 0,
    currency: "NGN",
    manuscriptMode: "chapters",
    contentStorage: "chapterSubcollectionV1",
    joinWrappedLines: true,
    chapterCount: book.chapters.length,
    contentChunkCount: chapters.length,
    wordCount,
    updatedAt: FieldValue.serverTimestamp(),
  };
  return { id, metadata, chapters };
}

async function main() {
  const lines = fs.readFileSync(inputPath, "utf8").split(/\r?\n/).filter((line) => line.trim());
  const books = lines.map((line, index) => {
    try { return normalizeBook(JSON.parse(line), index + 1); }
    catch (error) {
      if (error instanceof SyntaxError) throw new Error(`Line ${index + 1}: invalid JSON.`);
      throw error;
    }
  });
  const ids = new Set();
  const covers = new Set();
  for (const book of books) {
    if (ids.has(book.id)) throw new Error(`Duplicate source ID would overwrite ${book.id}.`);
    const coverUrl = book.metadata.coverUrl;
    if (covers.has(coverUrl)) throw new Error(`Multiple entries use the same cover URL: ${coverUrl}`);
    ids.add(book.id);
    covers.add(coverUrl);
  }

  const totalChunks = books.reduce((total, book) => total + book.chapters.length, 0);
  const totalWrites = books.length + totalChunks;
  console.log(`${apply ? "Import mode" : "Dry run only"}: ${books.length} books, ${totalChunks} chapter text chunks, ${totalWrites} document writes.`);
  console.log(`Input: ${path.resolve(inputPath)}`);
  console.log("Each entry must include separate Nigeria text-rights and cover-rights approval notes.");
  if (!apply) {
    console.log("No Firebase data was changed. Add --apply to write the reviewed catalogue.");
    return;
  }
  if (books.length === 0) throw new Error("The catalogue file contains no books.");

  const operations = [];
  for (const book of books) {
    const bookRef = db.collection("books").doc(book.id);
    const existing = await bookRef.get();
    if (existing.exists && existing.data()?.isCatalogBook !== true) {
      throw new Error(`Refusing to overwrite existing non-catalogue book ${book.id}.`);
    }

    const chapterCollection = bookRef.collection("chapters");
    const oldChapters = existing.exists ? await chapterCollection.get() : null;
    const expectedIds = new Set(book.chapters.map((chapter) => chapter.id));
    operations.push({
      kind: "set",
      ref: bookRef,
      data: {
        ...book.metadata,
        ...(!existing.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
      },
    });
    for (const chapter of book.chapters) {
      operations.push({
        kind: "set",
        ref: chapterCollection.doc(chapter.id),
        data: {
          chapterIndex: chapter.chapterIndex,
          chunkIndex: chapter.chunkIndex,
          order: chapter.order,
          title: chapter.title,
          content: chapter.content,
        },
      });
    }
    oldChapters?.docs.forEach((chapterDoc) => {
      if (!expectedIds.has(chapterDoc.id)) operations.push({ kind: "delete", ref: chapterDoc.ref });
    });
  }

  for (let offset = 0; offset < operations.length; offset += MAX_BATCH_WRITES) {
    const batch = db.batch();
    for (const operation of operations.slice(offset, offset + MAX_BATCH_WRITES)) {
      if (operation.kind === "delete") batch.delete(operation.ref);
      else batch.set(operation.ref, operation.data, { merge: true });
    }
    await batch.commit();
    console.log(`Saved ${Math.min(offset + MAX_BATCH_WRITES, operations.length)} of ${operations.length} documents.`);
  }
  console.log(`Imported ${books.length} catalogue books successfully.`);
}

main().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
