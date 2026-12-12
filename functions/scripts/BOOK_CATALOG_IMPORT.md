# Writha catalogue import

The importer keeps full book text out of `books/{bookId}` so catalogue searches return small metadata records. Text is saved in ordered documents under `books/{bookId}/chapters/{chapterChunkId}`. Cover art stays at its HTTPS URL in `coverUrl`; Firebase Storage is not used.

## Input format

Create a UTF-8 newline-delimited JSON file. Each line is one book object:

```json
{
  "source": "Project Gutenberg",
  "sourceId": "pg-BOOK-ID",
  "sourceUrl": "https://www.gutenberg.org/ebooks/BOOK-ID",
  "title": "Book title",
  "authorName": "Author name",
  "genre": "Fiction",
  "description": "Short catalogue description",
  "coverUrl": "https://image-host.example/cover.jpg",
  "coverSourceUrl": "https://image-host.example/source-page",
  "rightsReviewedFor": "NG",
  "rightsStatus": "approved",
  "rightsNotes": "Document the title's Nigerian distribution-rights basis.",
  "coverRightsStatus": "approved",
  "coverRightsNotes": "Document permission or licence for this cover image.",
  "language": "en",
  "chapters": [
    { "title": "Chapter 1", "content": "Full chapter text, unchanged." }
  ]
}
```

Rights fields are deliberate safeguards: Project Gutenberg's US status alone is not approval to distribute a work in Nigeria, and a text's status does not automatically clear its cover art. Only put entries in the import file after both checks are complete.

## Dry run and import

Run from the `functions` folder in PowerShell. Set `GOOGLE_APPLICATION_CREDENTIALS` to the Firebase Admin service-account JSON file on your own computer; never add that key to Git or paste it into chat.

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "$env:USERPROFILE\Downloads\YOUR-ADMIN-KEY.json"
npm run catalog:import -- writhabookapp --input .\scripts\book-catalog.ndjson
```

The first command only validates the file and prints the number of books and text chunks. After reviewing that output, run the same command with `--apply` to write. Imports are repeatable: they use stable catalogue IDs and update only records previously marked as catalogue books. Existing user-created book records are protected.

The importer writes in batches of at most 400 Firestore document operations. Large books are split into UTF-8-safe chunks, and the reader joins them back in order. Keep the NDJSON catalogue file local; `.gitignore` excludes it.
