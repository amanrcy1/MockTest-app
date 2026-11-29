const DEFAULT_ALLOWED_ORIGINS =
  'https://mockzam.vercel.app,https://amanrcy.vercel.app,http://localhost:3000,http://localhost:5173';

function getAllowedOrigins() {
  return (process.env.ALLOWED_ORIGINS || DEFAULT_ALLOWED_ORIGINS)
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

function isSameOrigin(req, origin) {
  if (!origin) return true;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!host) return false;

  try {
    const parsed = new URL(origin);
    const defaultProto =
      host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https';
    const proto = (req.headers['x-forwarded-proto'] || defaultProto)
      .split(',')[0]
      .trim()
      .toLowerCase();
    return parsed.protocol === `${proto}:` && parsed.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

/**
 * Apply CORS headers and return whether the request origin is allowed.
 * Permits missing Origin headers, same-origin requests matching the host,
 * and origins listed in ALLOWED_ORIGINS.
 */
export function applyCors(req, res, { methods = 'POST, OPTIONS' } = {}) {
  const origin = req.headers.origin || '';
  const allowedOrigins = getAllowedOrigins();
  const originAllowed = !origin || isSameOrigin(req, origin) || allowedOrigins.includes(origin);

  if (originAllowed && origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  return originAllowed;
}
