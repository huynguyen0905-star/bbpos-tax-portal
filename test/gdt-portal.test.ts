// Synthetic test data only. No live credentials or customer records.
import assert from 'node:assert/strict';
import { GdtPortalClient, GdtPortalError, GdtPortalSessionExpired, GDT_PORTAL_ORIGIN } from '../src/gdt-portal.client';
import { buildPurchaseSearch, mapGdtHeader, mapGdtLines, purchasePlans } from '../src/gdt-portal.mapping';
import { captchaDataUrl } from '../src/gdt-portal-captcha';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) { await fn(); passed++; console.log('ok -', name); }
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

async function main() {
  await test('fixed portal origin and purchase plans preserve all three source/status chains', () => {
    assert.equal(GDT_PORTAL_ORIGIN, 'https://hoadondientu.gdt.gov.vn');
    assert.deepEqual(purchasePlans('2026-01-01', '2026-01-31').map((p) => [p.branch, p.processStatus]), [
      ['query', '5'], ['query', '6'], ['query', '7'], ['sco-query', '8'], // mtt-query chưa từng được executeSync chạy → đã bỏ
    ]);
    assert.match(buildPurchaseSearch('2026-01-02', '2026-01-03', '5'), /ttxly==5/);
    assert.match(buildPurchaseSearch('2026-01-02', '2026-01-03'), /tdlap=ge=02\/01\/2026T00:00:00/);
  });

  await test('header mapping preserves unknown raw CQT status and template number', () => {
    const header = mapGdtHeader({ nbmst: '0000000001', nbten: 'Công ty mẫu tổng hợp A', khhdon: '1C26TAA', shdon: '00008', khmshdon: '1', tthai: 99, ttxly: 'UNKNOWN', tgtttbso: 1100, tgtcthue: 1000, tgtthue: 100 });
    assert.equal(header.gdtInvoiceStatus, '99');
    assert.equal(header.gdtProcessStatus, 'UNKNOWN');
    assert.equal(header.gdtTemplateNo, '1');
    assert.equal(header.total, 1100);
  });

  await test('captcha normalizes image/jpg, raw JPEG base64, embedded images and rejects invalid bytes', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
    const jpgDataUrl = `data:image/jpg;base64,${jpeg.toString('base64')}`;
    assert.equal(captchaDataUrl(jpgDataUrl), `data:image/jpeg;base64,${jpeg.toString('base64')}`);
    assert.equal(captchaDataUrl(jpeg.toString('base64')), `data:image/jpeg;base64,${jpeg.toString('base64')}`);
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    assert.equal(captchaDataUrl(`<img src='data:image/png;base64,${png.toString('base64')}'>`), `data:image/png;base64,${png.toString('base64')}`);
    assert.throws(() => captchaDataUrl(Buffer.from('not an image'.repeat(12)).toString('base64')), (e: unknown) => e instanceof GdtPortalError && e.code === 'BAD_CAPTCHA');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40" viewBox="0 0 200 40"><path fill="#111" d="M1 2L3 4"></path></svg>';
    const safeSvg = Buffer.from(captchaDataUrl(svg).split(',')[1], 'base64').toString('utf8');
    assert.match(safeSvg, /<path fill="#111" d="M1 2L3 4"\/>/);
    assert.throws(() => captchaDataUrl('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'), (e: unknown) => e instanceof GdtPortalError && e.code === 'BAD_CAPTCHA');
  });

  await test('line mapping converts detail amounts and hdhhdvu/ltsuat without guessing missing descriptions', () => {
    const lines = mapGdtLines({ details: [{ stt: 1, ten: 'Sản phẩm', dvtinh: 'Cái', sluong: '2', dgia: '500', thtien: '1000', tsuat: '10', tthue: '100' }, { stt: 2, ten: '' }] });
    assert.equal(lines.length, 1);
    assert.deepEqual(lines[0], { lineNo: 1, description: 'Sản phẩm', unit: 'Cái', qty: 2, unitPrice: 500, lineTotal: 1000, vatRate: 10, vatAmount: 100, discount: null, derived: [] });
    const gdtLines = mapGdtLines({ hdhhdvu: [{ stt: 1, ten: 'Dịch vụ vận chuyển mẫu', dvtinh: 'Chuyến', sluong: 1, dgia: 60185, thtien: 60185, ltsuat: '8%' }] });
    assert.equal(gdtLines.length, 1);
    assert.deepEqual(gdtLines[0], { lineNo: 1, description: 'Dịch vụ vận chuyển mẫu', unit: 'Chuyến', qty: 1, unitPrice: 60185, lineTotal: 60185, vatRate: 8, vatAmount: 4815, discount: null, derived: ['vatAmount'] });
  });

  await test('detail uses GET with query params nbmst, khhdon, shdon, khmshdon', async () => {
    let request: Request | undefined;
    const client = new GdtPortalClient(async (input, init) => { request = new Request(input, init); return json({ hdhhdvu: [{ stt: 1, ten: 'Hàng A', sluong: 1, dgia: 100, thtien: 100, ltsuat: '10%' }] }, 200); }, 0, 0);
    await client.detail({ token: 'fake-token-not-valid', cookies: {} }, 'sco-query', { nbmst: '0000000002', khhdon: 'C26MZZ', shdon: '42', khmshdon: '1' });
    const url = new URL(request!.url);
    assert.equal(request!.method, 'GET');
    assert.equal(url.pathname, '/api/sco-query/invoices/detail');
    assert.equal(url.searchParams.get('nbmst'), '0000000002');
    assert.equal(url.searchParams.get('khhdon'), 'C26MZZ');
    assert.equal(url.searchParams.get('shdon'), '42');
    assert.equal(url.searchParams.get('khmshdon'), '1');
  });

  await test('captcha request starts without auth and retains set-cookie for login session', async () => {
    let request: Request | undefined;
    const client = new GdtPortalClient(async (input, init) => { request = new Request(input, init); return json({ key: 'CAP-1', content: Buffer.from('captcha').toString('base64') }, 200, { 'set-cookie': 'JSESSIONID=fake-cookie-before-login; Path=/; HttpOnly' }); }, 0, 0);
    const captcha = await client.startCaptcha();
    assert.equal(new URL(request!.url).pathname, '/api/captcha');
    assert.equal(request!.headers.get('authorization'), null);
    assert.equal(captcha.cookies.JSESSIONID, 'fake-cookie-before-login');
  });

  await test('login posts user-entered CAPTCHA, fixed origin, cookies and a fresh request id', async () => {
    let request: Request | undefined;
    const client = new GdtPortalClient(async (input, init) => { request = new Request(input, init); return json({ token: 'fake-token-not-valid' }, 200, { 'set-cookie': 'sid=fake-cookie-after-login; Path=/' }); }, 0, 0);
    const result = await client.login({ username: 'fake-user-not-valid', password: 'fake-password-not-valid', captcha: '9ACD', key: 'challenge', cookies: { JSESSIONID: 'fake-cookie-before-login' } });
    const body = await request!.json() as Record<string, string>;
    assert.equal(new URL(request!.url).origin, GDT_PORTAL_ORIGIN);
    assert.equal(new URL(request!.url).pathname, '/api/security-taxpayer/authenticate');
    assert.equal(request!.headers.get('cookie'), 'JSESSIONID=fake-cookie-before-login');
    assert.ok(request!.headers.get('request-id'));
    assert.deepEqual(body, { username: 'fake-user-not-valid', password: 'fake-password-not-valid', cvalue: '9ACD', ckey: 'challenge' });
    assert.equal(result.token, 'fake-token-not-valid');
    assert.equal(result.cookies.sid, 'fake-cookie-after-login');
  });

  await test('query page carries bearer session and cursor and maps cookie rotation', async () => {
    let request: Request | undefined;
    const client = new GdtPortalClient(async (input, init) => { request = new Request(input, init); return json({ datas: [{ shdon: '1' }], state: 'cursor-next', total: 1 }, 200, { 'set-cookie': 'sid=fake-cookie-rotated; Path=/' }); }, 0, 0);
    const page = await client.queryPage({ token: 'fake-token-not-valid', cookies: { sid: 'fake-cookie-old' } }, { branch: 'sco-query', search: 'tdlap=ge=01/01/2026T00:00:00', state: 'cursor-prev', size: 500 });
    const url = new URL(request!.url);
    assert.equal(url.pathname, '/api/sco-query/invoices/purchase');
    assert.equal(url.searchParams.get('state'), 'cursor-prev');
    assert.equal(url.searchParams.get('size'), '50');
    assert.equal(request!.headers.get('authorization'), 'Bearer fake-token-not-valid');
    assert.equal(page.state, 'cursor-next'); assert.equal(page.total, 1); assert.equal(page.cookies.sid, 'fake-cookie-rotated');
  });

  await test('bán ra dùng /invoices/sold, mua vào mặc định giữ /invoices/purchase (bán ra CHƯA kiểm với CQT thật)', async () => {
    const paths: string[] = [];
    const client = new GdtPortalClient(async (input) => { paths.push(new URL(String(input)).pathname); return json({ datas: [], state: null, total: 0 }); }, 0, 0);
    await client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'query', search: 'x', direction: 'sold' });
    await client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'query', search: 'x' });
    assert.deepEqual(paths, ['/api/query/invoices/sold', '/api/query/invoices/purchase']);
  });

  await test('401 becomes explicit session-expired and does not retry', async () => {
    let calls = 0;
    const client = new GdtPortalClient(async () => { calls++; return json({ message: 'expired' }, 401); }, 0, 0);
    await assert.rejects(() => client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'query', search: 'x' }), GdtPortalSessionExpired);
    assert.equal(calls, 1);
  });

  await test('optional branch 404 is classified separately from missing invoices', async () => {
    const client = new GdtPortalClient(async () => new Response('', { status: 404 }), 0, 0);
    await assert.rejects(() => client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'mtt-query', search: 'x' }), (error: unknown) => error instanceof GdtPortalError && error.code === 'BRANCH_UNAVAILABLE');
  });

  await test('429 honors Retry-After and retries only the read request', async () => {
    let calls = 0; let firstAt = 0; let secondAt = 0;
    const client = new GdtPortalClient(async () => { calls++; if (calls === 1) { firstAt = Date.now(); return json({}, 429, { 'retry-after': '0.01' }); } secondAt = Date.now(); return json({ datas: [], state: null }); }, 0, 0);
    await client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'query', search: 'x' });
    assert.equal(calls, 2); assert.ok(secondAt - firstAt >= 5);
  });

  await test('non-GET authentication request is never automatically retried', async () => {
    let calls = 0;
    const client = new GdtPortalClient(async () => { calls++; return json({}, 503); }, 0, 0);
    await assert.rejects(() => client.login({ username: 'fake-user-not-valid', password: 'fake-password-not-valid', captcha: 'c', key: 'k', cookies: {} }), GdtPortalError);
    assert.equal(calls, 1);
  });

  await test('HTTP 500 with missing ckey is classified as CAPTCHA_REQUIRED without retrying', async () => {
    let calls = 0;
    const client = new GdtPortalClient(async () => {
      calls++;
      return json({ timestamp: '08/11/2026 16:46:36', message: "Required request parameter 'ckey' for method parameter type String is not present", path: 'uri=/invoices/purchase' }, 500);
    }, 0, 0);
    await assert.rejects(
      () => client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'sco-query', search: 'x' }),
      (error: unknown) => error instanceof GdtPortalError && error.code === 'CAPTCHA_REQUIRED',
    );
    assert.equal(calls, 1);
  });

  await test('queryPage forwards sco-query captcha ckey/cvalue in params and headers', async () => {
    let request: Request | undefined;
    const client = new GdtPortalClient(async (input, init) => { request = new Request(input, init); return json({ datas: [], state: null, total: 0 }, 200); }, 0, 0);
    await client.queryPage({ token: 'fake-token-not-valid', cookies: {} }, { branch: 'sco-query', search: 'x', captcha: { ckey: 'K123', cvalue: 'ABCD' } });
    const url = new URL(request!.url);
    assert.equal(url.searchParams.get('ckey'), 'K123');
    assert.equal(url.searchParams.get('cvalue'), 'ABCD');
    assert.equal(request!.headers.get('ckey'), 'K123');
    assert.equal(request!.headers.get('cvalue'), 'ABCD');
  });

  console.log(`\n✅ gdt-portal: ${passed} tests passed`);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
