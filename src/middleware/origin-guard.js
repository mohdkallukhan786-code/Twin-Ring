const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function isSameOriginRequest(req) {
  if (SAFE_METHODS.has(String(req.method || 'GET').toUpperCase())) return true;
  const origin = req.get ? req.get('origin') : req.headers?.origin;
  // Non-browser clients may omit Origin. Browser-supplied cross-origin or opaque
  // origins are rejected; cookie SameSite remains an additional protection.
  if (!origin) return true;
  if (origin === 'null') return false;
  try {
    const supplied = new URL(origin);
    const host = req.get ? req.get('host') : req.headers?.host;
    if (!host) return false;
    const expected = `${req.protocol || 'https'}://${host}`;
    return supplied.origin === new URL(expected).origin;
  } catch {
    return false;
  }
}

function originGuard(req, res, next) {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ error: 'Cross-origin request blocked. Please refresh the page and try again.' });
  }
  next();
}

module.exports = { originGuard, isSameOriginRequest };
