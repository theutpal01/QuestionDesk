import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { upsertRow } from '../dist/sheets-worker.js';

test('retries an ambiguous Sheets append by updating the existing question row instead of duplicating it', async () => {
  const previousFetch = globalThis.fetch;
  const previousAccount = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: 'sheets-test@example.test',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    token_uri: 'https://oauth2.googleapis.com/token',
  });

  const integration = {
    id: 'integration-test',
    spreadsheet_id: 'spreadsheet-test',
    round0_tab: 'Round 0',
    round1_tab: 'Round 1',
    export_answer_keys: false,
    export_explanations: false,
    export_attachment_urls: false,
  };
  const questionId = 'question-123';
  const revisionId = 'revision-456';
  const row = [questionId, revisionId, 'R1', ...Array(22).fill('')];
  const remoteRowsByTab = new Map([
    ['Round 0', [['question_id', 'revision_id']]],
    ['Round 1', [['question_id', 'revision_id']]],
  ]);
  const accessedTabs = new Set();
  let appendAttempts = 0;
  let updateAttempts = 0;

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token')
      return Response.json({
        access_token: 'mock-access-token',
        expires_in: 3600,
      });
    const requestUrl = new URL(url);
    const method = init.method ?? 'GET';
    if (requestUrl.pathname.includes('/values/')) {
      const range = decodeURIComponent(
        requestUrl.pathname.split('/values/')[1] ?? '',
      );
      const tab = range.slice(0, range.indexOf('!')).replaceAll("'", '');
      const remoteRows = remoteRowsByTab.get(tab);
      if (!remoteRows) throw new Error(`Unexpected Google Sheets tab: ${tab}`);
      accessedTabs.add(tab);
      if (method === 'GET' && range.includes('A1:Y1'))
        return Response.json({ values: [['question_id', 'revision_id']] });
      if (method === 'GET') return Response.json({ values: remoteRows });
      if (method === 'POST' && range.endsWith(':append')) {
        appendAttempts += 1;
        remoteRows.push(JSON.parse(init.body).values[0]);
        if (appendAttempts === 1)
          throw new TypeError(
            'Connection closed after Google accepted the append.',
          );
        return Response.json({
          updates: {
            updatedRange: `'${tab}'!A${remoteRows.length}:Y${remoteRows.length}`,
          },
        });
      }
      if (method === 'PUT') {
        updateAttempts += 1;
        const rowIndex = Number(range.match(/A(\d+):Y/)?.[1]);
        remoteRows[rowIndex - 1] = JSON.parse(init.body).values[0];
        return Response.json({ updatedRows: 1 });
      }
    }
    if (method === 'GET' && requestUrl.searchParams.has('fields')) {
      return Response.json({
        sheets: [
          { properties: { title: 'Round 0', sheetId: 6 } },
          { properties: { title: 'Round 1', sheetId: 7 } },
        ],
      });
    }
    throw new Error(`Unexpected mocked Google request: ${method} ${url}`);
  };

  try {
    await assert.rejects(
      upsertRow(integration, 'R1', questionId, revisionId, row),
      /Connection closed/,
    );
    const retry = await upsertRow(
      integration,
      'R1',
      questionId,
      revisionId,
      row,
    );
    assert.deepEqual(retry, { rowNumber: 2 });
    assert.equal(appendAttempts, 1);
    assert.equal(updateAttempts, 1);
    const round1Rows = remoteRowsByTab.get('Round 1');
    assert.equal(
      round1Rows.filter((existing) => existing[0] === questionId).length,
      1,
    );
    assert.equal(round1Rows[1][1], revisionId);

    const round0QuestionId = 'question-r0-789';
    const round0RevisionId = 'revision-r0-012';
    const round0Row = [
      round0QuestionId,
      round0RevisionId,
      'R0',
      ...Array(22).fill(''),
    ];
    const round0Append = await upsertRow(
      integration,
      'R0',
      round0QuestionId,
      round0RevisionId,
      round0Row,
    );
    assert.deepEqual(round0Append, { rowNumber: 2 });
    assert.equal(
      remoteRowsByTab
        .get('Round 0')
        .filter((existing) => existing[0] === round0QuestionId).length,
      1,
    );
    assert.ok(accessedTabs.has('Round 0'));
    assert.ok(accessedTabs.has('Round 1'));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousAccount === undefined)
      delete process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON = previousAccount;
  }
});
