type Environment = {
  ASSETS: Fetcher;
  AUDIO_BUCKET: R2Bucket;
  UPLOAD_LIMITER: RateLimit;
  SHARE_READ_LIMITER: RateLimit;
  AUDIO_READ_LIMITER: RateLimit;
};

type ShareMetadata = {
  name: string;
  duration: number;
  createdAt: string;
  expiresAt: string;
};

const SHARE_PREFIX = 'shares/';
const CANONICAL_HOST = 'slax.studio';
const LEGACY_HOST = 'slax-studio.cesare-nq.workers.dev';
const SHARE_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const MAX_AUDIO_BYTES = 95 * 1024 * 1024;
const SHARE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function requestKey(request: Request) {
  return request.headers.get('CF-Connecting-IP') ?? 'local';
}

function rateLimited(message: string, asJson = true) {
  const headers = {
    'Cache-Control': 'no-store',
    'Retry-After': '60',
    'X-Content-Type-Options': 'nosniff',
  };
  return asJson
    ? Response.json({ error: message }, { status: 429, headers })
    : new Response(message, { status: 429, headers });
}

function getShareId(pathname: string) {
  const match = pathname.match(/^\/api\/shares\/([^/]+)(?:\/audio)?$/);
  if (!match || !SHARE_ID_PATTERN.test(match[1])) return null;
  return match[1].toLowerCase();
}

function readMetadata(object: R2Object): ShareMetadata | null {
  const metadata = object.customMetadata;
  if (!metadata?.name || !metadata.duration || !metadata.createdAt || !metadata.expiresAt) return null;
  const duration = Number(metadata.duration);
  if (!Number.isFinite(duration)) return null;
  return {
    name: decodeURIComponent(metadata.name),
    duration,
    createdAt: metadata.createdAt,
    expiresAt: metadata.expiresAt,
  };
}

function parseRange(header: string | null, size: number): R2Range | null {
  if (!header) return null;
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return null;
  const startText = match[1];
  const endText = match[2];
  if (!startText && endText) {
    const suffix = Math.min(size, Number(endText));
    return Number.isFinite(suffix) && suffix > 0 ? { offset: size - suffix, length: suffix } : null;
  }
  const start = Number(startText);
  const end = endText ? Math.min(size - 1, Number(endText)) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= size) {
    return null;
  }
  return { offset: start, length: end - start + 1 };
}

async function createShare(request: Request, env: Environment, id: string) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Origin not allowed' }, 403);
  const contentType = request.headers.get('Content-Type')?.split(';')[0].trim() ?? '';
  if (contentType !== 'audio/wav' && contentType !== 'audio/x-wav') {
    return json({ error: 'Only WAV audio is accepted' }, 415);
  }
  const contentLength = Number(request.headers.get('Content-Length') ?? 0);
  if (contentLength > MAX_AUDIO_BYTES) return json({ error: 'Audio exceeds the 95 MiB share limit' }, 413);
  if (!contentLength) return json({ error: 'Audio length is required' }, 411);
  if (!request.body) return json({ error: 'Audio body is required' }, 400);

  const rawName = request.headers.get('X-Slax-Name') ?? 'Shared audio';
  const name = decodeURIComponent(rawName).trim().slice(0, 160) || 'Shared audio';
  const rawOwnerId = request.headers.get('X-Slax-Owner') ?? '';
  const ownerId = SHARE_ID_PATTERN.test(rawOwnerId) ? rawOwnerId.toLowerCase() : 'anonymous';
  const duration = Number(request.headers.get('X-Slax-Duration') ?? 0);
  if (!Number.isFinite(duration) || duration <= 0) return json({ error: 'Invalid duration' }, 400);
  const rateLimitKey = request.headers.get('CF-Connecting-IP') ?? ownerId;
  const rateLimit = await env.UPLOAD_LIMITER.limit({ key: rateLimitKey });
  if (!rateLimit.success) return rateLimited('Share limit reached. Try again in a minute.');

  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + SHARE_LIFETIME);

  try {
    await env.AUDIO_BUCKET.put(`${SHARE_PREFIX}${id}`, request.body, {
      httpMetadata: {
        contentType: 'audio/wav',
        cacheControl: 'public, max-age=3600',
        contentDisposition: `inline; filename="slax-${id}.wav"`,
      },
      customMetadata: {
        name: encodeURIComponent(name),
        duration: String(duration),
        ownerId,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      },
    });
  } catch {
    return json({ error: 'Upload failed' }, 500);
  }

  const url = new URL(request.url);
  url.pathname = '/';
  url.search = `?share=${id}`;
  return json({ id, url: url.toString(), expiresAt: expiresAt.toISOString() }, 201);
}

async function getShare(request: Request, env: Environment, id: string) {
  const rateLimit = await env.SHARE_READ_LIMITER.limit({ key: requestKey(request) });
  if (!rateLimit.success) return rateLimited('Share request limit reached. Try again in a minute.');
  const object = await env.AUDIO_BUCKET.head(`${SHARE_PREFIX}${id}`);
  if (!object) return json({ error: 'Share not found' }, 404);
  const metadata = readMetadata(object);
  if (!metadata) return json({ error: 'Share metadata is unavailable' }, 500);
  if (Date.parse(metadata.expiresAt) <= Date.now()) {
    await env.AUDIO_BUCKET.delete(object.key);
    return json({ error: 'This share has expired' }, 410);
  }
  return json({ id, ...metadata });
}

async function streamShare(request: Request, env: Environment, id: string) {
  const rateLimit = await env.AUDIO_READ_LIMITER.limit({ key: requestKey(request) });
  if (!rateLimit.success) return rateLimited('Audio request limit reached. Try again in a minute.', false);
  const key = `${SHARE_PREFIX}${id}`;
  const head = await env.AUDIO_BUCKET.head(key);
  if (!head) return new Response('Not found', { status: 404 });
  const metadata = readMetadata(head);
  if (!metadata || Date.parse(metadata.expiresAt) <= Date.now()) {
    await env.AUDIO_BUCKET.delete(key);
    return new Response('Expired', { status: 410 });
  }

  const rangeHeader = request.headers.get('Range');
  const range = parseRange(rangeHeader, head.size);
  if (rangeHeader && !range) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${head.size}` } });
  }
  const object = await env.AUDIO_BUCKET.get(key, range ? { range } : undefined);
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.set('ETag', object.httpEtag);
  headers.set('X-Content-Type-Options', 'nosniff');
  if (range && 'offset' in range && range.offset !== undefined && 'length' in range && range.length) {
    headers.set('Content-Length', String(range.length));
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
  } else {
    headers.set('Content-Length', String(head.size));
  }
  return new Response(request.method === 'HEAD' ? null : object.body, {
    status: range ? 206 : 200,
    headers,
  });
}

async function deleteExpiredShares(env: Environment) {
  let cursor: string | undefined;
  do {
    const page = await env.AUDIO_BUCKET.list({
      prefix: SHARE_PREFIX,
      cursor,
      limit: 1000,
      include: ['customMetadata'],
    });
    const expired = page.objects
      .filter((object) => {
        const expiresAt = object.customMetadata?.expiresAt;
        return !expiresAt || Date.parse(expiresAt) <= Date.now();
      })
      .map((object) => object.key);
    if (expired.length) await env.AUDIO_BUCKET.delete(expired);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === LEGACY_HOST) {
      url.protocol = 'https:';
      url.hostname = CANONICAL_HOST;
      url.port = '';
      return Response.redirect(url.toString(), 308);
    }
    const id = getShareId(url.pathname);
    if (id && url.pathname.endsWith('/audio') && (request.method === 'GET' || request.method === 'HEAD')) {
      return streamShare(request, env, id);
    }
    if (id && request.method === 'PUT') return createShare(request, env, id);
    if (id && request.method === 'GET') return getShare(request, env, id);
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    return env.ASSETS.fetch(request);
  },
  async scheduled(_controller, env, context) {
    context.waitUntil(deleteExpiredShares(env));
  },
} satisfies ExportedHandler<Environment>;
