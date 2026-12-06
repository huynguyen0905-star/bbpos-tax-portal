import { GdtPortalError } from './gdt-portal.client';

const MAX_CAPTCHA_BYTES = 2 * 1024 * 1024;
type CaptchaMime = 'png' | 'jpeg' | 'gif' | 'webp' | 'svg+xml';

function invalidCaptcha(): never { throw new GdtPortalError('Ảnh CAPTCHA từ CQT không đúng định dạng.', 'BAD_CAPTCHA'); }
function safeSvgAttrs(raw: string, allowed: Set<string>, validate: (name: string, value: string) => boolean): string {
  const attrs: string[] = []; const seen = new Set<string>();
  const pattern = /([A-Za-z_:][\w:.-]*)\s*=\s*(["'])(.*?)\2/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw))) {
    const name = match[1]; const value = match[3];
    if (!allowed.has(name) || seen.has(name) || !validate(name, value)) invalidCaptcha();
    seen.add(name); attrs.push(`${name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`);
  }
  if (raw.replace(pattern, '').trim() || !attrs.length) invalidCaptcha();
  return attrs.join(' ');
}

/** Keep only plain SVG geometry from the CQT CAPTCHA; reject scripts, styles and external references. */
function sanitizeCaptchaSvg(svg: string): string {
  if (Buffer.byteLength(svg, 'utf8') > MAX_CAPTCHA_BYTES) return invalidCaptcha();
  const root = svg.match(/^\s*<svg\b([^>]*)>([\s\S]*)<\/svg\s*>\s*$/i);
  if (!root) return invalidCaptcha();
  const rootAttrs = safeSvgAttrs(root[1], new Set(['xmlns', 'width', 'height', 'viewBox']), (name, value) => {
    if (name === 'xmlns') return value === 'http://www.w3.org/2000/svg';
    if (name === 'width' || name === 'height') return /^\d+(?:\.\d+)?(?:px)?$/.test(value);
    return /^[\d.,\s+-]+$/.test(value);
  });
  const inner = root[2];
  const tokens = [...inner.matchAll(/<\/?path\b[^>]*>/gi)];
  if (!tokens.length || inner.replace(/<\/?path\b[^>]*>/gi, '').trim()) return invalidCaptcha();
  let awaitingClose = false;
  const paths: string[] = [];
  for (const token of tokens) {
    const text = token[0];
    if (/^<\/path/i.test(text)) { if (!awaitingClose || !/^<\/path\s*>$/i.test(text)) return invalidCaptcha(); awaitingClose = false; continue; }
    if (awaitingClose) return invalidCaptcha();
    const selfClosing = /\/\s*>$/.test(text);
    const attrsRaw = text.slice(5, selfClosing ? text.lastIndexOf('/') : text.lastIndexOf('>'));
    const pathAttrs = safeSvgAttrs(attrsRaw, new Set(['d', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity']), (name, value) => {
      if (name === 'd') return value.length <= 100_000 && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(value);
      if (name === 'stroke-width') return /^\d+(?:\.\d+)?$/.test(value);
      if (name.endsWith('opacity')) return /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value);
      if (name === 'stroke-linecap') return /^(butt|round|square)$/.test(value);
      if (name === 'stroke-linejoin') return /^(miter|round|bevel)$/.test(value);
      return /^(none|#[\da-f]{3,8}|[a-z]{1,20})$/i.test(value);
    });
    if (!/\bd=/.test(pathAttrs)) return invalidCaptcha();
    paths.push(`<path ${pathAttrs}/>`);
    awaitingClose = !selfClosing;
  }
  if (awaitingClose) return invalidCaptcha();
  return `<svg ${rootAttrs}>${paths.join('')}</svg>`;
}

/** Normalize CQT data URLs/base64 and verify decoded image signatures before returning to the UI. */
export function captchaDataUrl(content: string): string {
  const raw = content.trim();
  const embedded = raw.match(/<img\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/i)?.[2];
  const source = embedded ?? raw;
  if (/^<svg\b/i.test(source)) {
    const svg = sanitizeCaptchaSvg(source);
    return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  }
  const dataUrl = source.match(/^data:image\/([\w.+-]+);base64,([\s\S]+)$/i);
  const declaredMime = dataUrl?.[1].toLowerCase();
  const encoded = (dataUrl?.[2] ?? source).replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!encoded || encoded.length > Math.ceil(MAX_CAPTCHA_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return invalidCaptcha();
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > MAX_CAPTCHA_BYTES) return invalidCaptcha();

  let mime: CaptchaMime | null = null;
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) mime = 'png';
  else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'jpeg';
  else if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) mime = 'gif';
  else if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') mime = 'webp';
  else if (bytes.toString('utf8').trimStart().startsWith('<svg')) mime = 'svg+xml';
  if (!mime) return invalidCaptcha();
  if (mime === 'svg+xml') {
    const svg = sanitizeCaptchaSvg(bytes.toString('utf8'));
    return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  }
  if (declaredMime && declaredMime !== mime && !(declaredMime === 'jpg' && mime === 'jpeg')) return invalidCaptcha();
  return `data:image/${mime};base64,${bytes.toString('base64')}`;
}
