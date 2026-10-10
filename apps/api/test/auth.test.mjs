import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import {
  allowedEmailDomains,
  exchangeAndVerifyGoogleCode,
  isAllowedEmailDomain,
} from '../dist/auth.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const exportedJwk = publicKey.export({ format: 'jwk' });
const jwk = {
  kid: 'test-google-key',
  kty: 'RSA',
  use: 'sig',
  alg: 'RS256',
  n: exportedJwk.n,
  e: exportedJwk.e,
};
const config = {
  clientId: 'client-id-for-tests.apps.googleusercontent.com',
  clientSecret: 'test-secret',
  redirectUri: 'http://localhost:3000/api/v1/auth/google/callback',
  webOrigin: 'http://localhost:5173',
};
const transaction = {
  nonce: 'expected-nonce',
  pkce_verifier: 'test-pkce-verifier',
};

function makeToken(
  overrides = {},
  signingKey = privateKey,
  headerOverrides = {},
) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: jwk.kid, typ: 'JWT', ...headerOverrides };
  const claims = {
    iss: 'https://accounts.google.com',
    aud: config.clientId,
    azp: config.clientId,
    sub: 'google-subject-for-tests',
    email: 'allowed@example.test',
    email_verified: true,
    name: 'Test Member',
    nonce: transaction.nonce,
    iat: now,
    exp: now + 300,
    ...overrides,
  };
  const signingInput = `${Buffer.from(JSON.stringify(header)).toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}`;
  return `${signingInput}.${sign('RSA-SHA256', Buffer.from(signingInput), signingKey).toString('base64url')}`;
}

function dependencies(idToken, signingKeys = [jwk]) {
  return {
    fetcher: async (url, init) => {
      assert.equal(String(url), 'https://oauth2.googleapis.com/token');
      assert.equal(init.method, 'POST');
      const body = new URLSearchParams(init.body);
      assert.equal(body.get('code'), 'test-authorization-code');
      assert.equal(body.get('code_verifier'), transaction.pkce_verifier);
      assert.equal(body.get('client_id'), config.clientId);
      return new Response(JSON.stringify({ id_token: idToken }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    loadJwks: async () => signingKeys,
  };
}

test('mocked Google OIDC exchange verifies the RS256 signature, nonce, audience and verified email', async () => {
  const claims = await exchangeAndVerifyGoogleCode(
    'test-authorization-code',
    transaction,
    config,
    dependencies(makeToken()),
  );
  assert.equal(claims.sub, 'google-subject-for-tests');
  assert.equal(claims.email, 'allowed@example.test');
});

test('domain allowlist normalizes configured domains and matches email domains exactly', () => {
  const previous = process.env.GOOGLE_ALLOWED_DOMAINS;
  process.env.GOOGLE_ALLOWED_DOMAINS =
    ' @VITSTUDENT.AC.IN, example.org, invalid domain ';
  try {
    assert.deepEqual(allowedEmailDomains(), [
      'vitstudent.ac.in',
      'example.org',
    ]);
    assert.equal(isAllowedEmailDomain('Member@VitStudent.Ac.In'), true);
    assert.equal(isAllowedEmailDomain('member@sub.vitstudent.ac.in'), false);
    assert.equal(isAllowedEmailDomain('member@notvitstudent.ac.in'), false);
  } finally {
    if (previous === undefined) delete process.env.GOOGLE_ALLOWED_DOMAINS;
    else process.env.GOOGLE_ALLOWED_DOMAINS = previous;
  }
});

for (const [name, overrides] of [
  ['nonce', { nonce: 'another-nonce' }],
  ['issuer', { iss: 'https://attacker.example' }],
  ['audience', { aud: 'some-other-client.apps.googleusercontent.com' }],
  ['authorized party', { azp: 'some-other-client.apps.googleusercontent.com' }],
  ['expiry', { exp: Math.floor(Date.now() / 1000) - 1 }],
  ['issued-at', { iat: Math.floor(Date.now() / 1000) + 301 }],
  ['email verification', { email_verified: false }],
]) {
  test(`rejects an OIDC token with an invalid ${name}`, async () => {
    await assert.rejects(
      exchangeAndVerifyGoogleCode(
        'test-authorization-code',
        transaction,
        config,
        dependencies(makeToken(overrides)),
      ),
    );
  });
}

test('rejects a token signed with a key absent from Google JWKS', async () => {
  const unrelated = generateKeyPairSync('rsa', { modulusLength: 2048 });
  await assert.rejects(
    exchangeAndVerifyGoogleCode(
      'test-authorization-code',
      transaction,
      config,
      dependencies(makeToken({}, unrelated.privateKey)),
    ),
  );
});

test('rejects an RSA key advertised for a different signature algorithm', async () => {
  await assert.rejects(
    exchangeAndVerifyGoogleCode(
      'test-authorization-code',
      transaction,
      config,
      dependencies(makeToken(), [{ ...jwk, alg: 'PS256' }]),
    ),
  );
});

test('rejects unsupported signature algorithms', async () => {
  const token = makeToken({}, privateKey, { alg: 'none' });
  await assert.rejects(
    exchangeAndVerifyGoogleCode(
      'test-authorization-code',
      transaction,
      config,
      dependencies(token),
    ),
  );
});
