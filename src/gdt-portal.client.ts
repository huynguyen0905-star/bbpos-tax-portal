import { randomUUID } from 'node:crypto';

export const GDT_PORTAL_ORIGIN = 'https://hoadondientu.gdt.gov.vn';
export const GDT_PORTAL_API = `${GDT_PORTAL_ORIGIN}/api`;
export const GDT_PURCHASE_BRANCHES = ['query', 'sco-query', 'mtt-query'] as const;
export type GdtBranch = typeof GDT_PURCHASE_BRANCHES[number];
export type GdtCookieJar = Record<string, string>;
export interface GdtSession { token: string | null; cookies: GdtCookieJar }
export interface GdtCaptcha { key: string; content: string; cookies: GdtCookieJar }
export interface GdtPage { datas: Record<string, unknown>[]; state: string | null; total: number | null; cookies: GdtCookieJar }

export class GdtPortalError extends Error {
  constructor(message: string, readonly code: string, readonly status?: number) { super(message); this.name = 'GdtPortalError'; }
}
export class GdtPortalSessionExpired extends GdtPortalError {
  constructor() { super('Phiên đăng nhập CQT đã hết hạn; hãy đăng nhập lại và nhập CAPTCHA mới.', 'SESSION_EXPIRED', 401); this.name = 'GdtPortalSessionExpired'; }
}

function cookieJar(headers: Headers, current: GdtCookieJar): GdtCookieJar {
  const next = { ...current };
  const extended = headers as Headers & { getSetCookie?: () => string[] };
  const lines = extended.getSetCookie?.() ?? (headers.get('set-cookie') ? [headers.get('set-cookie')!] : []);
  for (const line of lines) {
    const [pair, ...attrs] = line.split(';');
    const at = pair.indexOf('='); if (at <= 0) continue;
    const name = pair.slice(0, at).trim(); const value = pair.slice(at + 1).trim();
    const expires = attrs.some((x) => /^\s*max-age=0\s*$/i.test(x));
    if (!value || expires) delete next[name]; else next[name] = value;
  }
  return next;
}
const cookieHeader = (cookies: GdtCookieJar) => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const safeMessage = (body: unknown) => {
  if (body && typeof body === 'object') {
    const m = (body as Record<string, unknown>).message;
    if (typeof m === 'string' && m.length <= 240) return m;
  }
  return '';
};
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Client for the observed QuanLyHoaDon 1.7.0 portal contract. Endpoints are version-specific and must remain behind user-assisted sync. */
export class GdtPortalClient {
  private lastRequestAt = 0;
  constructor(private readonly fetchImpl: typeof fetch = fetch, private readonly minIntervalMs = 1000, private readonly retryBaseMs = 1000) {}

  private async request(path: string, options: {
    method?: 'GET' | 'POST'; session?: GdtSession; params?: Record<string, string>; headers?: Record<string, string>; body?: unknown; auth?: boolean; retry?: boolean;
  } = {}): Promise<{ data: unknown; cookies: GdtCookieJar; status: number }> {
    if (!path.startsWith('/') || path.startsWith('//')) throw new GdtPortalError('Đường dẫn CQT không hợp lệ.', 'BAD_PATH');
    const url = new URL(`${GDT_PORTAL_API}${path}`);
    for (const [key, value] of Object.entries(options.params ?? {})) if (value !== '') url.searchParams.set(key, value);
    const method = options.method ?? 'GET'; const canRetry = options.retry ?? method === 'GET';
    const maxAttempts = canRetry ? 3 : 1; let lastStatus = 0;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const pause = Math.max(0, this.minIntervalMs - (Date.now() - this.lastRequestAt));
      if (pause) await wait(pause);
      const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'vi',
        Origin: GDT_PORTAL_ORIGIN,
        Referer: `${GDT_PORTAL_ORIGIN}/`,
        'End-Point': '/tra-cuu/tra-cuu-hoa-don',
        'request-id': randomUUID(),
        ...(options.headers ?? {}),
      };
      if (options.session?.cookies && Object.keys(options.session.cookies).length) headers.Cookie = cookieHeader(options.session.cookies);
      if (options.auth) {
        if (!options.session?.token) throw new GdtPortalSessionExpired();
        headers.Authorization = `Bearer ${options.session.token}`;
      }
      if (options.body !== undefined) headers['content-type'] = 'application/json';
      this.lastRequestAt = Date.now();
      let response: Response;
      try {
        response = await this.fetchImpl(url, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body), redirect: 'manual', signal: AbortSignal.timeout(15_000) });
      } catch (error) {
        if (attempt + 1 >= maxAttempts) throw new GdtPortalError(`Không kết nối được cổng CQT (${error instanceof Error ? error.name : 'network error'}).`, 'NETWORK');
        await wait(Math.min(10_000, 1000 * 2 ** attempt)); continue;
      }
      lastStatus = response.status;
      const cookies = cookieJar(response.headers, options.session?.cookies ?? {});
      if (response.status === 401 || (response.status === 403 && options.auth)) throw new GdtPortalSessionExpired();
      if (response.status === 404) throw new GdtPortalError(`Cổng CQT không hỗ trợ nhánh ${path.split('/')[1] ?? 'yêu cầu này'} (404).`, 'BRANCH_UNAVAILABLE', 404);
      if (response.status === 429 || response.status >= 500) {
        const errBody = await response.clone().json().catch(() => null);
        const errMsg = safeMessage(errBody);
        if (errMsg && /\bckey\b/i.test(errMsg)) {
          throw new GdtPortalError('Nhánh hóa đơn máy tính tiền (sco-query) yêu cầu mã CAPTCHA riêng từ Cổng CQT.', 'CAPTCHA_REQUIRED', response.status);
        }
        if (attempt + 1 < maxAttempts && canRetry) {
          const header = Number(response.headers.get('retry-after'));
          const backoff = Number.isFinite(header) && header > 0 ? header * 1000 : this.retryBaseMs * 2 ** attempt;
          await wait(Math.min(120_000, backoff)); continue;
        }
        throw new GdtPortalError(response.status === 429 ? 'Cổng CQT đang giới hạn tần suất (429); hãy thử lại sau.' : (errMsg ? `Cổng CQT trả lỗi (HTTP ${response.status}): ${errMsg}` : `Cổng CQT tạm lỗi (HTTP ${response.status}).`), response.status === 429 ? 'RATE_LIMITED' : 'PORTAL_HTTP', response.status);
      }
      if (!response.ok) {
        const message = safeMessage(await response.clone().json().catch(() => null));
        if (message && /\bckey\b/i.test(message)) {
          throw new GdtPortalError('Nhánh hóa đơn máy tính tiền (sco-query) yêu cầu mã CAPTCHA riêng từ Cổng CQT.', 'CAPTCHA_REQUIRED', response.status);
        }
        throw new GdtPortalError(message || `Cổng CQT trả lỗi HTTP ${response.status}.`, 'PORTAL_HTTP', response.status);
      }
      const type = response.headers.get('content-type') ?? '';
      if (!type.includes('json')) throw new GdtPortalError('Phản hồi cổng CQT không phải JSON.', 'BAD_RESPONSE', response.status);
      const data: unknown = await response.json();
      return { data, cookies, status: response.status };
    }
    throw new GdtPortalError(`Yêu cầu cổng CQT thất bại (HTTP ${lastStatus}).`, 'PORTAL_HTTP', lastStatus);
  }

  async startCaptcha(): Promise<GdtCaptcha> {
    const r = await this.request('/captcha', { method: 'GET', retry: true });
    const data = r.data as Record<string, unknown>;
    const key = String(data.key ?? '').trim();
    const content = String(data.content ?? data.image ?? '').trim();
    if (!key || !content) throw new GdtPortalError('Cổng CQT không trả mã/ảnh CAPTCHA hợp lệ.', 'BAD_CAPTCHA');
    return { key, content, cookies: r.cookies };
  }

  async login(input: { username: string; password: string; captcha: string; key: string; cookies: GdtCookieJar }): Promise<{ token: string; cookies: GdtCookieJar }> {
    if (!input.username.trim() || !input.password || !input.captcha.trim() || !input.key.trim()) throw new GdtPortalError('Cần tài khoản, mật khẩu và CAPTCHA.', 'LOGIN_INPUT');
    const r = await this.request('/security-taxpayer/authenticate', { method: 'POST', retry: false, session: { token: null, cookies: input.cookies }, body: { username: input.username.trim(), password: input.password, cvalue: input.captcha.trim(), ckey: input.key } });
    const token = String((r.data as Record<string, unknown>)?.token ?? '').trim();
    if (!token) throw new GdtPortalError(safeMessage(r.data) || 'CQT không cấp phiên đăng nhập; kiểm tra CAPTCHA/tài khoản.', 'LOGIN_REJECTED');
    return { token, cookies: r.cookies };
  }

  /**
   * Danh sách hóa đơn theo nhánh. direction='purchase' (mua vào) là luồng đã dùng thật. direction='sold' (bán ra) dùng đường dẫn `/invoices/sold` theo hợp đồng
   * cổng CQT mô tả ở các nguồn cộng đồng: CHƯA kiểm với phiên CQT thật, chỉ có test bằng phản hồi giả. Không dùng cho dữ liệu thật khi chưa kiểm.
   */
  async queryPage(session: GdtSession, input: { branch: GdtBranch; search: string; state?: string | null; size?: number; /** chỉ bật khi cố ý thử trang lớn (mặc định giới hạn 50) */ allowLargeSize?: boolean; captcha?: { ckey: string; cvalue: string } | null; direction?: 'purchase' | 'sold' }): Promise<GdtPage> {
    const size = Math.min(input.allowLargeSize ? 500 : 50, Math.max(1, input.size ?? 50));
    const captchaParams: Record<string, string> = input.captcha?.ckey && input.captcha?.cvalue ? { ckey: input.captcha.ckey, cvalue: input.captcha.cvalue } : {};
    const r = await this.request(`/${input.branch}/invoices/${input.direction === 'sold' ? 'sold' : 'purchase'}`, { method: 'GET', session, auth: true, retry: !input.captcha,
      params: { search: input.search, size: String(size), sort: 'tdlap:asc', ...(input.state ? { state: input.state } : {}), ...captchaParams },
      headers: captchaParams });
    const data = r.data as Record<string, unknown>;
    const datas = Array.isArray(data.datas) ? data.datas.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : null;
    if (!datas) throw new GdtPortalError('Danh sách hóa đơn CQT không đúng định dạng dự kiến.', 'BAD_RESPONSE');
    const totalRaw = data.total ?? data.totalItems ?? data.totalRecords ?? data.totalElements;
    const total = Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : null;
    return { datas, state: typeof data.state === 'string' && data.state ? data.state : null, total, cookies: r.cookies };
  }

  async detail(session: GdtSession, branch: 'query' | 'sco-query', invoice: Record<string, unknown>): Promise<{ data: Record<string, unknown>; cookies: GdtCookieJar }> {
    const params: Record<string, string> = {
      nbmst: String(invoice.nbmst ?? '').trim(),
      khhdon: String(invoice.khhdon ?? '').trim(),
      shdon: String(invoice.shdon ?? '').trim(),
      khmshdon: String(invoice.khmshdon ?? '1').trim() || '1',
    };
    const r = await this.request(`/${branch}/invoices/detail`, { method: 'GET', session, auth: true, retry: true, params });
    if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) throw new GdtPortalError('Chi tiết hóa đơn CQT không đúng định dạng.', 'BAD_RESPONSE');
    return { data: r.data as Record<string, unknown>, cookies: r.cookies };
  }

  /**
   * Tải tệp XML chính thức (ZIP gồm invoice.xml + bản thể hiện HTML theo quan sát cộng đồng) từ phiên CQT của chính DN.
   * Endpoint `/{branch}/invoices/export-xml` CHƯA được kiểm với phản hồi thật trong repo — mọi phản hồi phải qua kiểm tra cấu trúc ở tầng gọi.
   */
  async exportXml(session: GdtSession, branch: 'query' | 'sco-query', invoice: { nbmst: string; khhdon: string; shdon: string; khmshdon?: string | null }, maxBytes = 10 * 1024 * 1024): Promise<{ bytes: Uint8Array; contentType: string; cookies: GdtCookieJar }> {
    if (!session.token) throw new GdtPortalSessionExpired();
    const url = new URL(`${GDT_PORTAL_API}/${branch}/invoices/export-xml`);
    url.searchParams.set('nbmst', invoice.nbmst.trim()); url.searchParams.set('khhdon', invoice.khhdon.trim());
    url.searchParams.set('shdon', invoice.shdon.trim()); url.searchParams.set('khmshdon', (invoice.khmshdon ?? '1').trim() || '1');
    const pause = Math.max(0, this.minIntervalMs - (Date.now() - this.lastRequestAt)); if (pause) await wait(pause);
    this.lastRequestAt = Date.now();
    const headers: Record<string, string> = { Accept: 'application/zip, application/octet-stream, */*', Origin: GDT_PORTAL_ORIGIN, Referer: `${GDT_PORTAL_ORIGIN}/`, 'End-Point': '/tra-cuu/tra-cuu-hoa-don', 'request-id': randomUUID(), Authorization: `Bearer ${session.token}` };
    if (Object.keys(session.cookies).length) headers.Cookie = cookieHeader(session.cookies);
    let response: Response;
    try { response = await this.fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) }); }
    catch (error) { throw new GdtPortalError(`Không kết nối được cổng CQT (${error instanceof Error ? error.name : 'network error'}).`, 'NETWORK'); }
    const cookies = cookieJar(response.headers, session.cookies);
    if (response.status === 401 || response.status === 403) throw new GdtPortalSessionExpired();
    if (response.status === 404) throw new GdtPortalError('Cổng CQT không cung cấp tệp XML cho hóa đơn/nhánh này (404).', 'XML_UNAVAILABLE', 404);
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || type.includes('json')) {
      const message = safeMessage(await response.json().catch(() => null));
      throw new GdtPortalError(message ? `CQT không trả tệp XML: ${message}` : `CQT không trả tệp XML (HTTP ${response.status}).`, 'XML_UNAVAILABLE', response.status);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) throw new GdtPortalError('Tệp CQT vượt giới hạn kích thước.', 'TOO_LARGE');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > maxBytes) throw new GdtPortalError('Tệp CQT vượt giới hạn kích thước.', 'TOO_LARGE');
    if (!bytes.length) throw new GdtPortalError('CQT trả tệp rỗng.', 'XML_UNAVAILABLE');
    return { bytes, contentType: type || 'application/octet-stream', cookies };
  }
}
