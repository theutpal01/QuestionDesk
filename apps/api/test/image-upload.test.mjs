import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasImageSignature,
  ImgBBRejectedError,
  uploadImageToImgBB,
} from '../dist/image-upload.js';
import {
  buildPinnedDispatcher,
  fetchRemoteImage,
  isBlockedAddress,
  RemoteImageError,
  remoteImageErrorResponse,
} from '../dist/image-fetch.js';
import { fetch as undiciFetch } from 'undici';

const PNG_MAGIC = [137, 80, 78, 71, 13, 10, 26, 10];

function rejectsWithCode(code) {
  return (err) => {
    assert.ok(
      err instanceof RemoteImageError,
      `expected RemoteImageError, got ${err}`,
    );
    assert.equal(err.code, code);
    return true;
  };
}

function streamResponse(contentType, chunks) {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'content-type': contentType } });
}

test('isBlockedAddress flags loopback/private/link-local/metadata ranges', () => {
  for (const ip of [
    '169.254.169.254',
    '127.0.0.1',
    '10.0.0.5',
    '192.168.1.1',
    '172.16.0.1',
    '0.0.0.0',
    '100.64.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:169.254.169.254',
    '::ffff:127.0.0.1',
    // IPv4-compatible ::/96 embedding a blocked IPv4
    '::127.0.0.1',
    // NAT64 well-known prefix 64:ff9b::/96 embedding blocked IPv4s
    '64:ff9b::7f00:1', // 127.0.0.1
    '64:ff9b::a9fe:a9fe', // 169.254.169.254 (metadata)
  ]) {
    assert.equal(isBlockedAddress(ip), true, `${ip} should be blocked`);
  }

  for (const ip of [
    '93.184.216.34',
    '8.8.8.8',
    '2606:4700:4700::1111',
    // public global-unicast IPv6 must not be over-blocked by the ::/96 decode
    '2001:4860:4860::8888',
    // NAT64-embedded PUBLIC IPv4 (8.8.8.8) must stay allowed
    '64:ff9b::808:808',
  ]) {
    assert.equal(isBlockedAddress(ip), false, `${ip} should be public`);
  }
});

test('remoteImageErrorResponse maps each RemoteImageError code to its status', () => {
  const cases = [
    ['BAD_URL', 400, 'INVALID_URL'],
    ['BLOCKED_HOST', 400, 'BLOCKED_HOST'],
    ['TOO_LARGE', 413, 'IMAGE_TOO_LARGE'],
    ['NOT_IMAGE', 415, 'UNSUPPORTED_IMAGE_TYPE'],
  ];
  for (const [code, status, responseCode] of cases) {
    const result = remoteImageErrorResponse(new RemoteImageError(code, 'x'));
    assert.equal(result.status, status, `${code} status`);
    assert.equal(result.code, responseCode, `${code} code`);
    assert.equal(typeof result.message, 'string');
    assert.ok(result.message.length > 0);
  }
});

test('remoteImageErrorResponse maps an ImgBB failure to 502 IMAGE_PROVIDER_FAILED', () => {
  const result = remoteImageErrorResponse(new ImgBBRejectedError());
  assert.equal(result.status, 502);
  assert.equal(result.code, 'IMAGE_PROVIDER_FAILED');
});

test('remoteImageErrorResponse maps anything else to 502 IMAGE_FETCH_FAILED', () => {
  for (const thrown of [new Error('boom'), 'a string', undefined, null, { code: 'BAD_URL' }]) {
    const result = remoteImageErrorResponse(thrown);
    assert.equal(result.status, 502, `status for ${String(thrown)}`);
    assert.equal(result.code, 'IMAGE_FETCH_FAILED', `code for ${String(thrown)}`);
  }
});

test('fetchRemoteImage rejects non-https URLs with BAD_URL', async () => {
  await assert.rejects(
    fetchRemoteImage('http://i.ibb.co/x.png'),
    rejectsWithCode('BAD_URL'),
  );
  await assert.rejects(
    fetchRemoteImage('not a url'),
    rejectsWithCode('BAD_URL'),
  );
});

test('fetchRemoteImage rejects a host resolving to a blocked IP without fetching', async () => {
  let fetchCalled = false;
  await assert.rejects(
    fetchRemoteImage('https://metadata.test/x', {
      lookup: async () => ['169.254.169.254'],
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('');
      },
    }),
    rejectsWithCode('BLOCKED_HOST'),
  );
  assert.equal(fetchCalled, false, 'fetchImpl must not run for a blocked host');
});

test('fetchRemoteImage rejects a blocked IP-literal host without DNS or fetch', async () => {
  let fetchCalled = false;
  let lookupCalled = false;
  await assert.rejects(
    fetchRemoteImage('https://127.0.0.1/x.png', {
      lookup: async () => {
        lookupCalled = true;
        return ['93.184.216.34'];
      },
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('');
      },
    }),
    rejectsWithCode('BLOCKED_HOST'),
  );
  assert.equal(fetchCalled, false);
  assert.equal(lookupCalled, false);
});

test('fetchRemoteImage rejects a blocked IPv6-literal host without DNS or fetch', async () => {
  for (const url of [
    'https://[::1]/x.png',
    'https://[::ffff:169.254.169.254]/x.png',
  ]) {
    let fetchCalled = false;
    let lookupCalled = false;
    await assert.rejects(
      fetchRemoteImage(url, {
        lookup: async () => {
          lookupCalled = true;
          return ['93.184.216.34'];
        },
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('');
        },
      }),
      rejectsWithCode('BLOCKED_HOST'),
      `expected BLOCKED_HOST for ${url}`,
    );
    assert.equal(fetchCalled, false, `fetchImpl must not run for ${url}`);
    assert.equal(lookupCalled, false, `lookup must not run for ${url}`);
  }
});

test('fetchRemoteImage rejects a non-image content-type with NOT_IMAGE', async () => {
  await assert.rejects(
    fetchRemoteImage('https://cdn.test/x', {
      lookup: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response('<html></html>', {
          headers: { 'content-type': 'text/html' },
        }),
    }),
    rejectsWithCode('NOT_IMAGE'),
  );
});

test('fetchRemoteImage rejects when bytes do not match the image signature', async () => {
  await assert.rejects(
    fetchRemoteImage('https://cdn.test/x', {
      lookup: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8]), {
          headers: { 'content-type': 'image/png' },
        }),
    }),
    rejectsWithCode('NOT_IMAGE'),
  );
});

test('fetchRemoteImage rejects a body larger than 5 MB with TOO_LARGE', async () => {
  const oneMb = new Uint8Array(1024 * 1024);
  oneMb.set(PNG_MAGIC);
  const chunks = Array.from({ length: 6 }, () => oneMb);
  await assert.rejects(
    fetchRemoteImage('https://cdn.test/big.png', {
      lookup: async () => ['93.184.216.34'],
      fetchImpl: async () => streamResponse('image/png', chunks),
    }),
    rejectsWithCode('TOO_LARGE'),
  );
});

test('fetchRemoteImage resolves a valid PNG', async () => {
  const png = Buffer.from([...PNG_MAGIC, 1, 2, 3, 4]);
  const result = await fetchRemoteImage('https://cdn.test/ok.png', {
    lookup: async () => ['93.184.216.34'],
    fetchImpl: async () =>
      new Response(png, {
        headers: { 'content-type': 'image/png; name=ok.png' },
      }),
  });
  assert.equal(result.mediaType, 'image/png');
  assert.ok(result.bytes.equals(png));
});

test('validates image signatures and stores uploads on ImgBB with a public CDN URL', async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
  assert.equal(hasImageSignature(png, 'image/png'), true);
  assert.equal(hasImageSignature(png, 'image/jpeg'), false);

  let sentForm;
  const url = await uploadImageToImgBB(
    png,
    'image/png',
    'mock-api-key',
    async (input, init) => {
      assert.equal(
        String(input),
        'https://api.imgbb.com/1/upload?key=mock-api-key',
      );
      assert.equal(init.method, 'POST');
      sentForm = new URLSearchParams(init.body);
      return Response.json({
        data: { url: 'https://i.ibb.co/abc123/question.png' },
      });
    },
  );

  assert.equal(url, 'https://i.ibb.co/abc123/question.png');
  assert.equal(sentForm.get('image'), png.toString('base64'));
  assert.equal(sentForm.get('name'), 'gdg-question-image');
});

// Walk an Error's `cause` chain into one string so we can assert on the block
// reason regardless of how fetch wraps the underlying connect error.
function errorChainText(err) {
  let text = '';
  let current = err;
  for (let i = 0; i < 5 && current; i += 1) {
    if (current.message) text += ` ${current.message}`;
    current = current.cause;
  }
  return text;
}

// The Important proof: undici's own fetch (the one the server uses, pinned to
// the installed undici so it is version-matched to the dispatcher's Agent on
// any Node runtime) must honor a dispatcher built from that same undici. A stub
// resolver returning a blocked IP makes connect.lookup call back an error
// BEFORE any socket or real DNS, so fetch rejects. If fetch ever ignored the
// dispatcher, this would pass through (no block) and the test would fail —
// catching a silent no-op pin.
test('undici fetch honors buildPinnedDispatcher and blocks a resolved bad IP (no socket, no DNS)', async () => {
  const dispatcher = buildPinnedDispatcher(async () => ['169.254.169.254']);
  try {
    await assert.rejects(
      undiciFetch('https://blocked.invalid/x.png', { dispatcher, redirect: 'error' }),
      (err) => {
        assert.ok(
          /blocked address/i.test(errorChainText(err)),
          `expected a blocked-host rejection, got chain: ${errorChainText(err)}`,
        );
        return true;
      },
    );
  } finally {
    await dispatcher.destroy();
  }
});

test('buildPinnedDispatcher rejects when the resolver returns no addresses', async () => {
  const dispatcher = buildPinnedDispatcher(async () => []);
  try {
    await assert.rejects(
      undiciFetch('https://empty.invalid/x.png', { dispatcher, redirect: 'error' }),
      (err) => {
        assert.ok(
          /blocked address/i.test(errorChainText(err)),
          `expected a blocked-host rejection, got chain: ${errorChainText(err)}`,
        );
        return true;
      },
    );
  } finally {
    await dispatcher.destroy();
  }
});

test('rejects non-ImgBB or non-HTTPS image URLs returned by the provider', async () => {
  await assert.rejects(
    uploadImageToImgBB(
      Buffer.from('image'),
      'image/png',
      'mock-api-key',
      async () =>
        Response.json({ data: { url: 'https://attacker.example/image.png' } }),
    ),
    ImgBBRejectedError,
  );
});
