// Synthetic test data only. No live credentials or customer records.
import assert from 'node:assert/strict';
import { GdtPortalClient, GdtPortalError, GdtPortalSessionExpired } from '../src/gdt-portal.client';
import { mapSoldDetail, mapSoldRow, syncSoldRange, type SoldHeader } from '../src/gdt-sold';

let n = 0; async function test(name: string, fn: () => Promise<void> | void) { await fn(); n++; console.log('ok -', name); }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const row = (no: string, extra: Record<string, unknown> = {}) => ({ nbmst: '0000000011', khmshdon: '1', khhdon: 'C26MZZ', shdon: no, tdlap: '2026-12-05T00:00:00', nmten: 'CÔNG TY MẪU KHÁCH HÀNG', nmmst: '0000000012', tgtcthue: 61900, tgtthue: 4952, tgtttbso: 66852, tthai: 1, ttxly: 8, ...extra });

async function main() {
  await test('mapSoldRow giữ số HĐ gốc, mẫu số, người mua, tiền, trạng thái thô', () => {
    const h = mapSoldRow(row('42'));
    assert.equal(h.invoiceNo, '42'); assert.equal(h.templateNo, '1'); assert.equal(h.series, 'C26MZZ'); assert.equal(h.sellerTax, '0000000011');
    assert.equal(h.buyerName, 'CÔNG TY MẪU KHÁCH HÀNG'); assert.equal(h.buyerTax, '0000000012'); assert.equal(h.total, 66852);
    assert.equal(h.gdtInvoiceStatus, '1'); assert.equal(h.gdtProcessStatus, '8'); assert.equal(h.issuedAt, '2026-12-05'); assert.equal(h.currency, 'VND');
  });
  await test('mapSoldRow giữ dấu âm của hóa đơn điều chỉnh', () => {
    const h = mapSoldRow(row('43', { tgtcthue: -116400, tgtthue: -9312, tgtttbso: -125712, tthai: 3 }));
    assert.equal(h.subtotal, -116400); assert.equal(h.total, -125712); assert.equal(h.gdtInvoiceStatus, '3');
  });
  await test('mapSoldRow thiếu khóa → MISSING_IDENTITY', () => {
    assert.throws(() => mapSoldRow({ nbmst: '0000000011', khhdon: 'C26MZZ' }), (e: unknown) => e instanceof GdtPortalError && e.code === 'MISSING_IDENTITY');
  });
  await test('sync: phân trang theo cursor, gọi /sold, chỉ nhánh query khi chưa có captcha', async () => {
    const urls: string[] = []; const saved: SoldHeader[] = [];
    const client = new GdtPortalClient(async (input) => {
      const u = new URL(String(input)); urls.push(u.pathname + '?state=' + (u.searchParams.get('state') ?? ''));
      return u.searchParams.get('state') ? json({ datas: [row('2')], state: null, total: 2 }) : json({ datas: [row('1')], state: 'c1', total: 2 });
    }, 0, 0);
    const r = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async (h) => { saved.push(h); return { created: true }; } }, '2026-12-01', '2026-12-06');
    // 3 chuỗi hóa đơn thường (ttxly 5, 6, 7), mỗi chuỗi 2 trang (cursor c1) = 6 lượt gọi.
    assert.equal(urls.length, 6); assert.ok(urls.every((u) => u.startsWith('/api/query/invoices/sold')));
    assert.equal(r.pages, 6); assert.ok(r.warnings.some((w) => /CAPTCHA/.test(w)));
    assert.equal(saved.length, r.found);
  });
  await test('sync: có captcha thì chạy cả sco-query và gửi ckey/cvalue ở trang đầu', async () => {
    const calls: { path: string; ckey: string | null }[] = [];
    const client = new GdtPortalClient(async (input) => { const u = new URL(String(input)); calls.push({ path: u.pathname, ckey: u.searchParams.get('ckey') }); return json({ datas: [], state: null, total: 0 }); }, 0, 0);
    await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: false }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06');
    assert.deepEqual(calls.map((c) => c.path), ['/api/query/invoices/sold', '/api/query/invoices/sold', '/api/query/invoices/sold', '/api/sco-query/invoices/sold']);
    assert.equal(calls[3].ckey, 'K');
  });
  const scoMock = (opts: { maxSize?: number; reuseRejected?: boolean } = {}) => {
    const seen: { size: string | null; state: string | null; ckey: string | null }[] = []; const used = new Set<string>();
    const mk = (n: number) => row(String(n));
    const client = new GdtPortalClient(async (input) => {
      const u = new URL(String(input)); if (!u.pathname.includes('/sco-query/')) return json({ datas: [], state: null, total: 0 });
      const size = u.searchParams.get('size'); const st = u.searchParams.get('state'); const ck = u.searchParams.get('ckey'); seen.push({ size, state: st, ckey: ck });
      if (opts.maxSize && Number(size) > opts.maxSize) return json({ message: 'size không hợp lệ' }, 400);
      if (!ck) return json({ message: 'thiếu ckey' }, 400);
      if (used.has(ck)) return json({}, 401);
      used.add(ck);
      return json(st ? { datas: [mk(3), mk(4)], state: null, total: 4 } : { datas: [mk(1), mk(2)], state: 'NEXT', total: 4 });
    }, 0, 0);
    return { client, seen };
  };
  await test('sync: cổng cho trang lớn thì một captcha là đủ (xin 500, kéo hết trong một yêu cầu)', async () => {
    const seen: string[] = []; const mk = (n: number) => row(String(n));
    const client = new GdtPortalClient(async (input) => { const u = new URL(String(input)); if (u.pathname.includes('/sco-query/')) { seen.push(`${u.searchParams.get('size')}:${u.searchParams.get('ckey')}`); return json({ datas: [mk(1), mk(2), mk(3)], state: null, total: 3 }); } return json({ datas: [], state: null, total: 0 }); }, 0, 0);
    const r = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06');
    assert.deepEqual(seen, ['500:K']); assert.equal(r.byType.cashRegister, 3); assert.equal(r.resume, null);
  });
  await test('sync: cổng không nhận trang lớn thì thang 500→200→100→50 với CÙNG captcha, rồi dừng đúng chỗ khi trang 2 đòi captcha lại', async () => {
    const { client, seen } = scoMock({ maxSize: 50 });
    const r = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06');
    assert.deepEqual(seen.map((x) => `${x.size}|${x.state}|${x.ckey}`), ['500|null|K', '200|null|K', '100|null|K', '50|null|K', '50|NEXT|null']);
    assert.equal(r.byType.cashRegister, 2); assert.equal(r.captchaRequired, true); assert.equal(r.sessionExpired, false);
    assert.equal(r.expected.cashRegister, 4);
    assert.deepEqual(r.resume, { cursor: 'NEXT', size: 50, found: 2, total: 4 });
    assert.ok(r.warnings.some((w) => /đã kéo 2\/4; cần CAPTCHA mới/.test(w)));
  });
  await test('sync: kéo tiếp bằng captcha MỚI từ đúng con trỏ, chỉ nhánh máy tính tiền, đủ số lượng', async () => {
    const { client, seen } = scoMock({ maxSize: 50 });
    const r = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K2', cvalue: 'V2' } }, '2026-12-01', '2026-12-06', { cursor: 'NEXT', size: 50, found: 2, total: 4 });
    assert.deepEqual(seen.map((x) => `${x.size}|${x.state}|${x.ckey}`), ['50|NEXT|K2']);
    assert.equal(r.byType.cashRegister, 2); assert.equal(r.resume, null); assert.equal(r.byType.regular, 0);
    assert.ok(!r.warnings.some((w) => /CQT báo/.test(w)));
  });
  await test('sync: captcha bị cổng từ chối (401) KHÔNG bị hiểu là hết phiên, giữ con trỏ để thử lại', async () => {
    const { client } = scoMock();
    await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06', { cursor: 'NEXT', size: 50, found: 2, total: 4 });
    const again = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06', { cursor: 'NEXT', size: 50, found: 2, total: 4 });
    assert.equal(again.captchaRejected, true); assert.equal(again.sessionExpired, false);
    assert.deepEqual(again.resume, { cursor: 'NEXT', size: 50, found: 2, total: 4 });
  });
  await test('mapSoldDetail: chuẩn hóa người bán/mua, mã CQT, tiền; thiếu trường → null/0', () => {
    const d = mapSoldDetail({ mhdon: ' ABC123 ', nbten: 'DOANH NGHIỆP MẪU', nbmst: '0000000011', nbdchi: 'Địa chỉ mẫu không có thật', nmten: 'CÔNG TY MẪU BÊN MUA', nmmst: '0000000005', nmdchi: 'Địa chỉ mẫu không có thật', thtttoan: 'TM/CK', dvtte: 'VND', tgtcthue: 100000, tgtthue: 8000, tgtttbso: 108000 });
    assert.deepEqual(d.seller, { name: 'DOANH NGHIỆP MẪU', tax: '0000000011', address: 'Địa chỉ mẫu không có thật' }); assert.deepEqual(d.buyer, { name: 'CÔNG TY MẪU BÊN MUA', tax: '0000000005', address: 'Địa chỉ mẫu không có thật' });
    assert.equal(d.mccqt, 'ABC123'); assert.deepEqual(d.totals, { subtotal: 100000, vat: 8000, total: 108000 });
    const e = mapSoldDetail({}); assert.equal(e.mccqt, null); assert.equal(e.buyer.name, null); assert.deepEqual(e.totals, { subtotal: 0, vat: 0, total: 0 });
  });
  await test('sync: phiên hết hạn dừng ngay, một dòng hỏng không dừng cả lượt', async () => {
    const expired = new GdtPortalClient(async () => json({}, 401), 0, 0);
    const r1 = await syncSoldRange({ client: expired, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }) }, '2026-12-01', '2026-12-06');
    assert.equal(r1.sessionExpired, true);
    const mixed = new GdtPortalClient(async () => json({ datas: [{ nbmst: '1' }, row('7')], state: null, total: 2 }), 0, 0);
    const r2 = await syncSoldRange({ client: mixed, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }) }, '2026-12-01', '2026-12-06');
    assert.equal(r2.found, 6); assert.equal(r2.saved, 3); // 3 chuỗi (ttxly 5, 6, 7), mỗi chuỗi 1 dòng hỏng + 1 dòng tốt assert.ok(r2.warnings.some((w) => /không nhận dạng/.test(w)));
  });
  await test('sync từng loại: ttxly 5/6/7 ở query, 8 ở sco-query; đếm riêng thường/máy tính tiền; cảnh báo khi CQT báo nhiều hơn', async () => {
    const searches: string[] = [];
    const client = new GdtPortalClient(async (input) => {
      const u = new URL(String(input)); const search = u.searchParams.get('search') ?? ''; searches.push(`${u.pathname.split('/')[2]}|${/ttxly==(\d)/.exec(search)?.[1]}`);
      if (u.pathname.includes('/sco-query/')) return json({ datas: [row('900', { ttxly: 8 }), row('901', { ttxly: 8 })], state: null, total: 5 });
      return json({ datas: /ttxly==5/.test(search) ? [row('1', { ttxly: 5 })] : [], state: null, total: 1 });
    }, 0, 0);
    const r = await syncSoldRange({ client, session: { token: 'fake-token-not-valid', cookies: {} }, save: async () => ({ created: true }), captcha: { ckey: 'K', cvalue: 'V' } }, '2026-12-01', '2026-12-06');
    assert.deepEqual(searches, ['query|5', 'query|6', 'query|7', 'sco-query|8']);
    assert.deepEqual(r.byType, { regular: 1, cashRegister: 2 });
    assert.ok(r.warnings.some((w) => /sco-query ttxly=8: CQT báo 5 hóa đơn nhưng chỉ kéo được 2/.test(w)));
    assert.ok(r.warnings.some((w) => /query ttxly=6: CQT báo 1 hóa đơn nhưng chỉ kéo được 0/.test(w)));
  });
  void GdtPortalSessionExpired;
  console.log(`\n✅ gdt-sold: ${n} tests passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
