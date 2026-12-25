const zlib = require('zlib');

const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|xml|x-javascript|xhtml\+xml)|image\/svg\+xml)/i;
const MIN_BYTES = 1024; // Don't compress responses smaller than 1 KB

function brotliCompression(req, res, next) {
  if (req.method === 'HEAD') return next();
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const supportsBr = /\bbr\b/i.test(acceptEncoding);
  const supportsGzip = /\bgzip\b/i.test(acceptEncoding);

  if (!supportsBr && !supportsGzip) return next();

  res.setHeader('Vary', 'Accept-Encoding');

  const origSend = res.send.bind(res);
  res.send = function compressedSend(body) {
    // Skip if already encoded or streaming or small
    if (
      res.headersSent ||
      res.getHeader('Content-Encoding') ||
      body === undefined ||
      body === null
    ) {
      return origSend(body);
    }

    const contentType = String(res.getHeader('Content-Type') || '');
    const buf = Buffer.isBuffer(body)
      ? body
      : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));

    const inferredType =
      contentType || (typeof body === 'object' ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');

    if (buf.length < MIN_BYTES || !COMPRESSIBLE_RE.test(inferredType)) {
      return origSend(body);
    }

    if (!contentType && typeof body === 'object') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }

    try {
      let compressed;
      if (supportsBr) {
        compressed = zlib.brotliCompressSync(buf, {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 4, // fast, strong ratio for dynamic API responses
          },
        });
        res.setHeader('Content-Encoding', 'br');
      } else {
        compressed = zlib.gzipSync(buf, { level: 6 });
        res.setHeader('Content-Encoding', 'gzip');
      }
      res.setHeader('Content-Length', compressed.length);
      return origSend(compressed);
    } catch {
      return origSend(body);
    }
  };

  next();
}

module.exports = brotliCompression;
