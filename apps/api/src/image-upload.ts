export class ImgBBRejectedError extends Error {
  constructor() {
    super('ImgBB rejected the image upload or returned an unsupported URL.');
  }
}

export async function uploadImageToImgBB(
  bytes: Buffer,
  mediaType: string,
  apiKey: string,
  request: typeof fetch = fetch,
): Promise<string> {
  const form = new URLSearchParams({
    image: bytes.toString('base64'),
    name: 'gdg-question-image',
  });
  const upstream = await request(
    `https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(20_000),
    },
  );
  const result: unknown = await upstream.json();
  const url = getImgBBUrl(result);
  if (!upstream.ok || !url) throw new ImgBBRejectedError();
  return url;
}

export function hasImageSignature(bytes: Buffer, mediaType: string): boolean {
  if (mediaType === 'image/png')
    return (
      bytes.length >= 8 &&
      bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    );
  if (mediaType === 'image/jpeg')
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  if (mediaType === 'image/webp')
    return (
      bytes.length >= 12 &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP'
    );
  return false;
}

function getImgBBUrl(result: unknown): string | null {
  if (typeof result !== 'object' || result === null || !('data' in result))
    return null;
  const data = result.data;
  if (
    typeof data !== 'object' ||
    data === null ||
    !('url' in data) ||
    typeof data.url !== 'string'
  )
    return null;
  try {
    const url = new URL(data.url);
    return url.protocol === 'https:' && url.hostname === 'i.ibb.co'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
