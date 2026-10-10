import { strToU8, zipSync } from 'fflate';

export type RecruitmentMcqExport = {
  domains: Array<{ id: string; name: string; category: string }>;
  subdomains: Array<{
    id: string;
    name: string;
    domainId: string;
    domainName: string;
  }>;
  tests: Array<{
    sourceKey: string;
    name: string;
    round: string;
    domainId: string;
    domainName: string;
    subdomainId: string;
    subdomainName: string;
    questionCount: number;
  }>;
  questions: Array<{
    id: string;
    revisionId: string;
    testKey: string;
    title: string;
    prompt: string;
    durationSeconds: number;
    difficulty: string;
    answerMode: string;
    explanation: string;
    imageUrl: string;
  }>;
  options: Array<{
    questionId: string;
    optionId: string;
    ordinal: number;
    value: string;
    isCorrect: boolean;
    imageUrl: string;
  }>;
};

const testColumns = [
  'Source Test Key',
  'Target Test ID (fill after import)',
  'Name',
  'Round',
  'Source Domain ID',
  'Domain',
  'Source Subdomain ID',
  'Subdomain',
  'Number of Questions',
  'Start Time (required; fill in)',
  'End Time (required; fill in)',
  'Guidelines (required; fill in)',
  'Type (required; confirm with recruitment team)',
  'Preview (required; fill in)',
];

const questionColumns = [
  'Source Question ID',
  'Source Revision ID',
  'Target Question ID (fill after import)',
  'Source Test Key',
  'Question',
  'Duration (seconds)',
  'Max Marks (required; fill in)',
  'Canva Required (required; fill in)',
  'Drive Required (required; fill in)',
  'Figma Required (required; fill in)',
  'GitHub Required (required; fill in)',
  'Image URL',
  'Answer Mode',
  'Explanation',
];

/** Creates a privileged, multi-sheet transfer workbook. Test settings absent from this portal stay blank. */
export function recruitmentMcqXlsx(data: RecruitmentMcqExport): Uint8Array {
  const sheets = recruitmentMcqSheets(data);
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(contentTypes(sheets.length)),
    '_rels/.rels': strToU8(rootRelationships),
    'xl/workbook.xml': strToU8(workbookXml(sheets)),
    'xl/_rels/workbook.xml.rels': strToU8(workbookRelationships(sheets.length)),
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet.rows));
  });
  return zipSync(files, { level: 6 });
}

export function recruitmentMcqSheets(data: RecruitmentMcqExport): Array<{ name: string; rows: Array<Array<string | number | boolean>> }> {
  return [
    {
      name: 'Domains',
      rows: [
        ['Source Domain ID', 'Target Domain ID (fill after import)', 'Name', 'Category'],
        ...data.domains.map((domain) => [domain.id, '', domain.name, domain.category]),
      ],
    },
    {
      name: 'Subdomains',
      rows: [
        ['Source Subdomain ID', 'Target Subdomain ID (fill after import)', 'Name', 'Source Domain ID', 'Domain'],
        ...data.subdomains.map((subdomain) => [subdomain.id, '', subdomain.name, subdomain.domainId, subdomain.domainName]),
      ],
    },
    {
      name: 'Tests',
      rows: [testColumns, ...data.tests.map((test) => [test.sourceKey, '', test.name, test.round, test.domainId, test.domainName, test.subdomainId, test.subdomainName, test.questionCount, '', '', '', '', ''])],
    },
    {
      name: 'Questions',
      rows: [questionColumns, ...data.questions.map((question) => [question.id, question.revisionId, '', question.testKey, question.prompt, question.durationSeconds, '', '', '', '', '', question.imageUrl, question.answerMode, question.explanation])],
    },
    {
      name: 'Options',
      rows: [
        ['Source Question ID', 'Source Option ID', 'Order', 'Option', 'Correct Answer', 'Option Image URL'],
        ...data.options.map((option) => [option.questionId, option.optionId, option.ordinal, option.value, option.isCorrect, option.imageUrl]),
      ],
    },
  ];
}

function worksheetXml(rows: Array<Array<string | number | boolean>>): string {
  const content = rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      const address = `${columnName(columnIndex + 1)}${rowIndex + 1}`;
      if (typeof value === 'boolean')
        return `<c r="${address}" t="b"><v>${value ? 1 : 0}</v></c>`;
      if (typeof value === 'number') return `<c r="${address}"><v>${value}</v></c>`;
      return `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${content}</sheetData></worksheet>`;
}

function workbookXml(sheets: Array<{ name: string }>): string {
  const entries = sheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${entries}</sheets></workbook>`;
}

function workbookRelationships(count: number): string {
  const entries = Array.from({ length: count }, (_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries}</Relationships>`;
}

function contentTypes(count: number): string {
  const sheets = Array.from({ length: count }, (_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets}</Types>`;
}

const rootRelationships = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';

function xmlEscape(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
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
