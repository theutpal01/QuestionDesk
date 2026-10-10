import type { CandidateQuestion } from './index.js';
import { strToU8, zipSync } from 'fflate';

export type ApprovedBankExportRow = {
  id: string;
  round: string;
  category: string;
  subdomain: string | null;
  difficulty: string;
  tags: string[];
  approvedAt: string;
  candidate: CandidateQuestion;
};

const columns = [
  'Question ID',
  'Round',
  'Category',
  'Subdomain',
  'Type',
  'Difficulty',
  'Tags',
  'Title',
  'Prompt Markdown',
  'Duration seconds',
  'Question image URL',
  'Question image alt text',
  'Code block language',
  'Code block',
  'Coding language',
  'Constraints',
  'Sample input',
  'Sample output',
  'MCQ options JSON',
  'Approved revision date',
];

/** Builds a candidate-safe CSV. Private review, answer-key, and source fields are not accepted. */
export function approvedBankCsv(rows: ApprovedBankExportRow[]): string {
  return `\uFEFF${[columns, ...bankMatrix(rows)].map((record) => record.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Builds a small OpenXML workbook using inline strings; untrusted cells can never become formulas. */
export function approvedBankXlsx(rows: ApprovedBankExportRow[]): Uint8Array {
  const matrix = [columns, ...bankMatrix(rows)];
  const sheetRows = matrix
    .map((record, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const cells = record
        .map((value, columnIndex) => {
          const address = `${columnName(columnIndex + 1)}${rowNumber}`;
          return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join('');
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
      ),
      '_rels/.rels': strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      'xl/workbook.xml': strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Approved Questions" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
      ),
    },
    { level: 6 },
  );
}

function bankMatrix(
  rows: ApprovedBankExportRow[],
): Array<Array<string | number>> {
  return rows.map((row) => {
    const question = row.candidate;
    return [
      row.id,
      row.round,
      row.category,
      row.subdomain ?? '',
      question.type,
      row.difficulty,
      row.tags.join(', '),
      question.title,
      question.prompt,
      question.durationSeconds,
      question.image?.url ?? '',
      question.image?.altText ?? '',
      question.codeBlock?.language ?? '',
      question.codeBlock?.code ?? '',
      question.type === 'coding' ? question.language : '',
      question.type === 'coding' ? question.constraints : '',
      question.type === 'coding' ? question.sampleInput : '',
      question.type === 'coding' ? question.sampleOutput : '',
      question.type === 'mcq' ? JSON.stringify(question.options) : '',
      row.approvedAt,
    ];
  });
}

function csvCell(value: string | number): string {
  const text = String(value);
  // Spreadsheet programs may evaluate cells beginning with formula characters even when quoted.
  const safe = /^[\u0000-\u0020]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function xmlEscape(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function columnName(index: number): string {
  let value = index;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}
