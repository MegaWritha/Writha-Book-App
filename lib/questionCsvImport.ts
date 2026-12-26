export type CsvQuestion = {
  exam: string;
  subject: string;
  questionText: string;
  options: [string, string, string, string];
  answerIndex: number;
  topic: string;
  difficulty: string;
  explanation: string;
  source: string;
  imageUrl: string;
};

export type CsvQuestionRow = { line: number; question: CsvQuestion };
export type CsvRejectedRow = { line: number; reason: string };
export type CsvImportPreview = { valid: CsvQuestionRow[]; rejected: CsvRejectedRow[] };

type CsvRecord = { line: number; cells: string[]; error?: string };

function parseRecords(source: string): CsvRecord[] {
  const text = source.replace(/^\uFEFF/, "");
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let afterQuote = false;
  let line = 1;
  let recordLine = 1;
  let recordError = "";
  const endRecord = () => {
    cells.push(cell.trim());
    if (cells.some((value) => value.length) || recordError) records.push({ line: recordLine, cells, error: recordError || undefined });
    cells = [];
    cell = "";
    afterQuote = false;
    recordError = "";
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const newline = char === "\n" || char === "\r";
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { inQuotes = false; afterQuote = true; }
      else {
        if (char === "\r" || char === "\n") {
          if (char === "\r" && text[i + 1] === "\n") i++;
          cell += "\n";
          line++;
        } else cell += char;
      }
      continue;
    }

    if (newline) {
      endRecord();
      if (char === "\r" && text[i + 1] === "\n") i++;
      line++;
      recordLine = line;
      continue;
    }
    if (afterQuote) {
      if (char === ",") { cells.push(cell.trim()); cell = ""; afterQuote = false; }
      else if (char === " " || char === "\t") { /* allow spaces after a closing quote */ }
      else { recordError ||= "Unexpected text after a quoted CSV value."; cell += char; afterQuote = false; }
      continue;
    }
    if (char === ",") { cells.push(cell.trim()); cell = ""; }
    else if (char === '"') {
      if (cell.length === 0) inQuotes = true;
      else { recordError ||= "Quote inside an unquoted CSV value."; cell += char; }
    } else cell += char;
  }

  if (inQuotes) recordError ||= "CSV row has an unclosed quote.";
  if (cell.length || cells.length || recordError || text.endsWith(",")) endRecord();
  return records;
}

export function previewQuestionCsv(source: string): CsvImportPreview {
  const records = parseRecords(source);
  if (!records.length) return { valid: [], rejected: [{ line: 1, reason: "The CSV file is empty." }] };
  const header = records[0].cells.map((value) => value.trim().toLowerCase());
  const required = ["exam", "subject", "question", "optiona", "optionb", "optionc", "optiond", "answerindex"];
  const allowed = new Set([...required, "topic", "difficulty", "explanation", "source", "imageurl"]);
  const seen = new Set<string>();
  const duplicateHeaders = header.filter((value, index) => header.indexOf(value) !== index);
  const missingHeaders = required.filter((name) => !header.includes(name));
  const unknownHeaders = header.filter((name) => !allowed.has(name));
  if (duplicateHeaders.length || missingHeaders.length) {
    const reasons = [
      ...(missingHeaders.length ? [`Missing columns: ${missingHeaders.join(", ")}.`] : []),
      ...(duplicateHeaders.length ? [`Repeated columns: ${Array.from(new Set(duplicateHeaders)).join(", ")}.`] : []),
      ...(unknownHeaders.length ? [`Unsupported columns: ${Array.from(new Set(unknownHeaders)).join(", ")}.`] : []),
    ];
    return { valid: [], rejected: [{ line: 1, reason: reasons.join(" ") }] };
  }
  const at = (name: string) => header.indexOf(name.toLowerCase());
  const value = (cells: string[], name: string) => cells[at(name)]?.trim() || "";
  const valid: CsvQuestionRow[] = [];
  const rejected: CsvRejectedRow[] = [];
  const questionRecords = records.slice(1);

  questionRecords.forEach((record, index) => {
    if (index >= 450) { rejected.push({ line: record.line, reason: "Import limit is 450 question rows per file." }); return; }
    if (record.error) { rejected.push({ line: record.line, reason: record.error }); return; }
    const requiredPositions = required.map((name) => header.indexOf(name));
    if (record.cells.length > header.length || requiredPositions.some((position) => position >= record.cells.length)) {
      rejected.push({ line: record.line, reason: `Expected the ${header.length} header columns (optional trailing values may be left blank); found ${record.cells.length}.` });
      return;
    }
    const paddedCells = [...record.cells, ...Array.from({ length: header.length - record.cells.length }, () => "")];
    const exam = value(paddedCells, "exam");
    const subject = value(paddedCells, "subject");
    const questionText = value(paddedCells, "question");
    const optionValues = ["optionA", "optionB", "optionC", "optionD"].map((name) => value(paddedCells, name));
    const answerCell = value(paddedCells, "answerIndex").toUpperCase();
    const answerIndex = /^[A-D]$/.test(answerCell) ? answerCell.charCodeAt(0) - 65 : /^[0-3]$/.test(answerCell) ? Number(answerCell) : -1;
    const problems: string[] = [];
    if (!exam) problems.push("exam is missing");
    if (!subject) problems.push("subject is missing");
    if (!questionText) problems.push("question is missing");
    if (optionValues.some((option) => !option)) problems.push("one or more answer options are missing");
    if (answerIndex < 0) problems.push("answerIndex must be A, B, C, D, 0, 1, 2, or 3");
    if (problems.length) { rejected.push({ line: record.line, reason: problems.join("; ") + "." }); return; }

    const duplicateKey = `${exam.trim().toLowerCase()}|${subject.trim().toLowerCase()}|${questionText.trim().toLowerCase()}`;
    if (seen.has(duplicateKey)) { rejected.push({ line: record.line, reason: "Duplicate question in this CSV file." }); return; }
    seen.add(duplicateKey);
    valid.push({
      line: record.line,
      question: {
        exam, subject, questionText,
        options: optionValues as [string, string, string, string],
        answerIndex,
        topic: value(paddedCells, "topic"),
        difficulty: value(paddedCells, "difficulty"),
        explanation: value(paddedCells, "explanation"),
        source: value(paddedCells, "source"),
        imageUrl: value(paddedCells, "imageUrl"),
      },
    });
  });
  return { valid, rejected };
}

export async function questionCsvDocumentId(question: CsvQuestion): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error("This browser cannot safely check repeated imports. Open Writha over HTTPS or use a current browser.");
  const normalized = [question.exam, question.subject, question.questionText]
    .map((part) => part.trim().toLocaleLowerCase())
    .join("\u001f");
  const bytes = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized));
  const hex = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `csv_${hex}`;
}
