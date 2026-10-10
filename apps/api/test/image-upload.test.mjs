import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasImageSignature,
  ImgBBRejectedError,
  uploadImageToImgBB,
} from '../dist/image-upload.js';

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
