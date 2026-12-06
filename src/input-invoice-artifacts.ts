/**
 * Hàm thuần cho artifact hóa đơn đầu vào (docs/design/input-invoice-artifacts.md):
 * checksum, kiểm XML an toàn (chống XXE), giải ZIP có giới hạn (chống zip bomb), nhận dạng tệp, đối chiếu định danh & dòng hàng.
 * KHÔNG xác thực chữ ký số — parse được XML không có nghĩa là chứng từ đã được xác thực.
 */
import { createHash } from 'node:crypto';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { parseInputInvoiceXml } from './accounting-xml';

export type ArtifactSource = 'GDT' | 'SELLER' | 'PROVIDER' | 'BBPOS';
export type ArtifactKind = 'XML' | 'PDF' | 'HTML' | 'ZIP';
export type VerificationStatus = 'STRUCTURE_OK' | 'IDENTITY_MATCH' | 'IDENTITY_MISMATCH' | 'INVALID' | 'UNVERIFIED' | 'FAILED';

export const ZIP_LIMITS = { maxCompressed: 10 * 1024 * 1024, maxTotal: 20 * 1024 * 1024, maxEntry: 10 * 1024 * 1024, maxEntries: 50, maxRatio: 100 };
export const MAX_UPLOAD = 10 * 1024 * 1024;

export class ArtifactError extends Error { constructor(message: string, readonly code: string) { super(message); this.name = 'ArtifactError'; } }

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export function sniffKind(bytes: Uint8Array, filename = ''): { kind: ArtifactKind; mime: string } | null {
  const head = Buffer.from(bytes.subarray(0, 512)).toString('latin1');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return { kind: 'ZIP', mime: 'application/zip' };
  if (head.startsWith('%PDF-')) return { kind: 'PDF', mime: 'application/pdf' };
  const t = head.replace(/^\uFEFF|^ï»¿/, '').trimStart().toLowerCase();
  if (t.startsWith('<!doctype html') || t.startsWith('<html') || /\.html?$/i.test(filename)) return { kind: 'HTML', mime: 'text/html' };
  if (t.startsWith('<?xml') || t.startsWith('<')) return { kind: 'XML', mime: 'application/xml' };
  return null;
}

/** Chặn XXE/billion-laughs: hóa đơn TT78 không dùng DTD, nên từ chối mọi DOCTYPE/ENTITY trước khi parse. */
export function assertSafeXml(xml: string) {
  if (/<!DOCTYPE/i.test(xml) || /<!ENTITY/i.test(xml)) throw new ArtifactError('XML chứa DOCTYPE/ENTITY — bị từ chối vì lý do an toàn (XXE).', 'XML_UNSAFE');
}

export function decodeXml(bytes: Uint8Array): string {
  const s = Buffer.from(bytes).toString('utf8');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export type ZipEntry = { name: string; bytes: Uint8Array };
/** Giải ZIP với giới hạn kích thước, số entry, tỉ lệ nén; bỏ entry thư mục và đường dẫn bất thường. */
export function safeUnzip(zip: Uint8Array, limits = ZIP_LIMITS): ZipEntry[] {
  if (zip.length > limits.maxCompressed) throw new ArtifactError('ZIP vượt giới hạn kích thước.', 'ZIP_TOO_LARGE');
  let total = 0; let count = 0; let rejected: string | null = null;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, {
      filter: (f) => {
        if (f.name.endsWith('/')) return false;
        if (f.name.includes('..') || f.name.startsWith('/') || f.name.includes('\\')) { rejected ??= 'ZIP chứa đường dẫn không hợp lệ.'; return false; }
        count++; total += f.originalSize;
        if (count > limits.maxEntries) rejected ??= 'ZIP có quá nhiều tệp.';
        if (f.originalSize > limits.maxEntry || total > limits.maxTotal) rejected ??= 'ZIP giải nén vượt giới hạn (nghi zip bomb).';
        if (f.size > 0 && f.originalSize / f.size > limits.maxRatio) rejected ??= 'ZIP có tỉ lệ nén bất thường (nghi zip bomb).';
        return !rejected;
      },
    });
  } catch { throw new ArtifactError('ZIP hỏng hoặc không đọc được.', 'ZIP_INVALID'); }
  if (rejected) throw new ArtifactError(rejected, 'ZIP_REJECTED');
  // Kiểm lại kích thước thực sau giải nén (header có thể khai sai).
  const out = Object.entries(files).map(([name, bytes]) => ({ name, bytes }));
  if (out.reduce((n, e) => n + e.bytes.length, 0) > limits.maxTotal) throw new ArtifactError('ZIP giải nén vượt giới hạn (nghi zip bomb).', 'ZIP_REJECTED');
  return out;
}

export type InvoiceIdentity = { sellerTax: string; series: string; invoiceNo: string };
const normNo = (v: string) => v.trim().replace(/^0+(?=\d)/, '');
// MST: chỉ bỏ khoảng trắng; không xóa chữ để hai MST khác nhau không bị coi là giống nhau.
const normTax = (v: string) => v.replace(/\s/g, '').toUpperCase();
/** Tách ký hiệu HĐ thành mẫu số (chữ số đứng đầu, vd "1" trong "1C26TAA") và phần ký hiệu ("C26TAA"). Mẫu số có thể vắng ở dạng cũ. */
export function splitSeries(raw: string): { form: string | null; symbol: string } {
  const s = raw.trim().toUpperCase();
  const m = s.match(/^(\d{1,2})([A-Z]\d{2}[A-Z0-9]+)$/);
  return m ? { form: m[1], symbol: m[2] } : { form: null, symbol: s };
}
export type IdentityOutcome = 'MATCH' | 'MISMATCH' | 'INCOMPLETE';
/**
 * So khớp định danh. Số HĐ so sánh bỏ số 0 đầu nhưng KHÔNG sửa giá trị đã lưu.
 * Mẫu số được so khi cả hai bên đều có; ký hiệu phải trùng. Thiếu khóa → INCOMPLETE (không tự coi là khớp).
 */
export function identityStatus(a: InvoiceIdentity, b: InvoiceIdentity): IdentityOutcome {
  const keys = [a.sellerTax, a.series, a.invoiceNo, b.sellerTax, b.series, b.invoiceNo];
  if (keys.some((k) => !k || !k.trim())) return 'INCOMPLETE';
  const sa = splitSeries(a.series), sb = splitSeries(b.series);
  const formOk = sa.form === null || sb.form === null || sa.form === sb.form;
  const ok = normTax(a.sellerTax) === normTax(b.sellerTax) && sa.symbol === sb.symbol && formOk && normNo(a.invoiceNo) === normNo(b.invoiceNo);
  return ok ? 'MATCH' : 'MISMATCH';
}
export function identityMatches(a: InvoiceIdentity, b: InvoiceIdentity) {
  return identityStatus(a, b) === 'MATCH';
}

export type XmlCheck = { status: VerificationStatus; reason: string | null; parsed: ReturnType<typeof parseInputInvoiceXml> | null };
export function checkInvoiceXml(xml: string, expected: InvoiceIdentity | null): XmlCheck {
  try { assertSafeXml(xml); } catch (e) { return { status: 'INVALID', reason: (e as Error).message, parsed: null }; }
  let parsed: ReturnType<typeof parseInputInvoiceXml>;
  try { parsed = parseInputInvoiceXml(xml); } catch (e) { return { status: 'INVALID', reason: `XML không đúng cấu trúc hóa đơn: ${(e as Error).message}`.slice(0, 300), parsed: null }; }
  if (!expected) return { status: 'STRUCTURE_OK', reason: null, parsed };
  const outcome = identityStatus(parsed, expected);
  if (outcome === 'INCOMPLETE') return { status: 'UNVERIFIED', reason: 'Thiếu dữ liệu định danh để đối chiếu (MST, ký hiệu hoặc số HĐ).', parsed };
  if (outcome === 'MISMATCH') {
    return { status: 'IDENTITY_MISMATCH', reason: `XML là HĐ ${parsed.sellerTax}/${parsed.series}/${parsed.invoiceNo}, không khớp ${expected.sellerTax}/${expected.series}/${expected.invoiceNo}.`, parsed };
  }
  return { status: 'IDENTITY_MATCH', reason: null, parsed };
}

export type LineLike = { lineNo: number; description: string; qty: number | string; lineTotal: number | string; vatAmount: number | string };
/** Cảnh báo khi dòng hàng CQT và XML khác nhau (số dòng, tổng tiền, thuế). Sai số ≤ 1đ/dòng bỏ qua. */
export function compareLineSources(cqt: LineLike[], xml: LineLike[]): string[] {
  if (!cqt.length || !xml.length) return [];
  const w: string[] = [];
  if (cqt.length !== xml.length) w.push(`Số dòng khác nhau: CQT ${cqt.length}, XML ${xml.length}.`);
  const sum = (ls: LineLike[], k: 'lineTotal' | 'vatAmount') => ls.reduce((n, l) => n + Number(l[k] || 0), 0);
  const tol = Math.max(cqt.length, xml.length);
  for (const [k, label] of [['lineTotal', 'Tổng tiền hàng'], ['vatAmount', 'Tổng tiền thuế']] as const) {
    const a = sum(cqt, k), b = sum(xml, k);
    if (Math.abs(a - b) > tol) w.push(`${label} lệch: CQT ${a.toLocaleString('vi-VN')}, XML ${b.toLocaleString('vi-VN')}.`);
  }
  return w;
}

export type ManifestItem = { invoiceId: string; invoiceLabel: string; file: string | null; source: ArtifactSource | null; kind: ArtifactKind | null; sha256: string | null; missing?: string };
export function buildBulkZip(files: { path: string; bytes: Uint8Array }[], manifest: ManifestItem[]): Uint8Array {
  const tree: Record<string, Uint8Array> = {};
  for (const f of files) tree[f.path] = f.bytes;
  tree['manifest.json'] = strToU8(JSON.stringify({ generatedAt: new Date().toISOString(), note: 'source: GDT=Cổng CQT, SELLER=người bán gửi/tải lên, PROVIDER=nhà phát hành, BBPOS=BBPOS tự dựng. Không tệp nào được xác thực chữ ký số.', items: manifest }, null, 2));
  return zipSync(tree, { level: 6 });
}

export const safeName = (v: string) => v.replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'file';

const ASSET_MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf' };
const extOf = (name: string) => (name.split('.').pop() ?? '').toLowerCase();
const dataUri = (e: ZipEntry) => { const mime = ASSET_MIME[extOf(e.name)]; return mime ? `data:${mime};base64,${Buffer.from(e.bytes).toString('base64')}` : null; };
/** Chuỗi an toàn để nhúng trong thẻ <script>/<style>: không cho kết thúc thẻ sớm. */
const safeInline = (code: string, tag: 'script' | 'style') => code.replace(new RegExp(`</${tag}`, 'gi'), `<\\/${tag}`);

/**
 * Ghép bản thể hiện HTML của CQT với script/CSS/ảnh đi kèm trong CÙNG gói ZIP thành MỘT tài liệu tự chứa, để hiển thị đúng như mẫu CQT
 * (logo, nền, chữ ký) mà không phải phục vụ tệp theo đường dẫn tương đối. Chỉ tra cứu tên tệp có trong ZIP (đã qua safeUnzip, không có `..`).
 * Tham chiếu ra ngoài (http, đường dẫn không có trong ZIP) bị bỏ. Thêm CSP chặn mọi tải ngoài. ZIP gốc không bị sửa.
 * Nội dung vẫn là HTML chưa tin cậy: nơi hiển thị PHẢI đặt trong iframe `sandbox="allow-scripts"` (không allow-same-origin).
 */
export function inlineZipHtml(entries: ZipEntry[], htmlName?: string): string {
  const norm = (n: string) => n.trim().replace(/^\.\//, '').replace(/[?#].*$/, '').toLowerCase();
  const byName = new Map(entries.map((e) => [norm(e.name), e]));
  const htmlEntry = htmlName ? byName.get(norm(htmlName)) : entries.find((e) => /\.html?$/i.test(e.name));
  if (!htmlEntry) throw new ArtifactError('ZIP không có tệp HTML bản thể hiện.', 'NO_HTML');
  const find = (ref: string) => (/^(data:|https?:|\/\/|[a-z]+:)/i.test(ref.trim()) ? undefined : byName.get(norm(ref)));
  let out = decodeXml(htmlEntry.bytes);
  out = out.replace(/<script\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1[^>]*>\s*<\/script>/gi, (_m, _q, src: string) => { const e = find(src); return e ? `<script>${safeInline(decodeXml(e.bytes), 'script')}</script>` : ''; });
  out = out.replace(/<link\b[^>]*>/gi, (tag) => {
    const href = /href\s*=\s*(["'])([^"']+)\1/i.exec(tag)?.[2]; const e = href && /stylesheet/i.test(tag) ? find(href) : undefined;
    return e ? `<style>${safeInline(decodeXml(e.bytes), 'style')}</style>` : '';
  });
  const toUri = (ref: string) => { const e = find(ref); return (e && dataUri(e)) || ''; };
  out = out.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_m, _q, ref: string) => (/^data:/i.test(ref) ? _m : `url("${toUri(ref)}")`));
  out = out.replace(/(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi, (_m, pre: string, q: string, ref: string) => (/^data:/i.test(ref) ? _m : `${pre}${q}${toUri(ref)}${q}`));
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
  // CQT không đặt màu nền trang (cổng của họ nền trắng). Nếu khung chạy ở chế độ tối thì phần ngoài ảnh nền lộ xanh đen, chữ đen không đọc được.
  const light = `<meta name="color-scheme" content="light"><style>:root{color-scheme:light}html{background:#fff;color:#000}</style>`;
  out = /<head[^>]*>/i.test(out) ? out.replace(/<head[^>]*>/i, (h) => `${h}${csp}${light}`) : `${csp}${light}${out}`;
  return out;
}
