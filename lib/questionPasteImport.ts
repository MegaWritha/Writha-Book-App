import type { CsvImportPreview, CsvQuestion, CsvQuestionRow, CsvRejectedRow } from "./questionCsvImport";

const FIELD_NAMES = new Set([
  "EXAM", "SUBJECT", "TOPIC", "DIFFICULTY", "QUESTION", "ANSWER", "EXPLANATION", "SOURCE",
]);

/** Parse the labelled, copy-and-paste format used by the admin question bank. */
export function previewPastedQuestions(source: string): CsvImportPreview {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const starts: number[] = [];
  lines.forEach((line, index) => {
    if (/^\s*EXAM\s*:/i.test(line)) starts.push(index);
  });
  if (!starts.length) {
    return { valid: [], rejected: [{ line: 1, reason: "No question blocks found. Each question must start with EXAM:." }] };
  }

  const valid: CsvQuestionRow[] = [];
  const rejected: CsvRejectedRow[] = [];
  if (lines.slice(0, starts[0]).some((line) => line.trim())) {
    rejected.push({ line: 1, reason: "Text before the first EXAM: question block was ignored." });
  }

  starts.forEach((start, blockIndex) => {
    const lineNumber = start + 1;
    if (blockIndex >= 450) {
      rejected.push({ line: lineNumber, reason: "Import limit is 450 question blocks per paste." });
      return;
    }

    const end = starts[blockIndex + 1] ?? lines.length;
    const fields: Record<string, string> = {};
    const seen = new Set<string>();
    const problems: string[] = [];
    let current = "";

    for (let index = start; index < end; index++) {
      const raw = lines[index];
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const option = trimmed.match(/^([A-D])\.\s*(.*)$/i);
      if (option) {
        const key = option[1].toUpperCase();
        if (seen.has(key)) problems.push(`Option ${key} is repeated`);
        seen.add(key);
        fields[key] = option[2].trim();
        current = key;
        continue;
      }

      const field = trimmed.match(/^([A-Z]+)\s*:\s*(.*)$/i);
      if (field && FIELD_NAMES.has(field[1].toUpperCase())) {
        const key = field[1].toUpperCase();
        if (seen.has(key)) problems.push(`${key.toLowerCase()} is repeated`);
        seen.add(key);
        fields[key] = field[2].trim();
        current = key;
        continue;
      }

      if (current) fields[current] = `${fields[current] || ""}${fields[current] ? "\n" : ""}${trimmed}`;
      else problems.push(`Unrecognised line: ${trimmed.slice(0, 80)}`);
    }

    const exam = (fields.EXAM || "").trim();
    const subject = (fields.SUBJECT || "").trim();
    const questionText = (fields.QUESTION || "").trim();
    const options = (["A", "B", "C", "D"] as const).map((key) => (fields[key] || "").trim());
    const answer = (fields.ANSWER || "").trim().toUpperCase();
    if (!exam) problems.push("exam is missing");
    if (!subject) problems.push("subject is missing");
    if (!questionText) problems.push("question is missing");
    if (options.some((option) => !option)) problems.push("all four answer options are required");
    if (!/^[A-D]$/.test(answer)) problems.push("answer must be exactly one letter: A, B, C or D");

    if (problems.length) {
      rejected.push({ line: lineNumber, reason: `${Array.from(new Set(problems)).join("; ")}.` });
      return;
    }

    const question: CsvQuestion = {
      exam,
      subject,
      questionText,
      options: options as [string, string, string, string],
      answerIndex: answer.charCodeAt(0) - 65,
      topic: (fields.TOPIC || "").trim(),
      difficulty: (fields.DIFFICULTY || "").trim(),
      explanation: (fields.EXPLANATION || "").trim(),
      source: (fields.SOURCE || "").trim(),
      imageUrl: "",
    };
    valid.push({ line: lineNumber, question });
  });

  const seenQuestions = new Set<string>();
  const unique = valid.filter((entry) => {
    const key = `${entry.question.exam}|${entry.question.subject}|${entry.question.questionText}`.toLocaleLowerCase();
    if (seenQuestions.has(key)) {
      rejected.push({ line: entry.line, reason: "Duplicate question in this pasted set." });
      return false;
    }
    seenQuestions.add(key);
    return true;
  });
  return { valid: unique, rejected };
}
