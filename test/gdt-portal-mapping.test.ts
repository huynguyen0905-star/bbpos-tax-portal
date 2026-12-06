// Synthetic test data only. No live credentials or customer records.
import assert from 'node:assert/strict';
import { buildPurchaseSearch, dateIso, mapGdtHeader, mapGdtLines, portalDate, purchasePlans } from '../src/gdt-portal.mapping';
import { GdtPortalError } from '../src/gdt-portal.client';

let checks = 0;
function test(name: string, run: () => void) { run(); checks++; console.log('ok -', name); }

test('purchase plan covers default coded/no-code, POS and MTT without guessing MTT detail', () => {
  assert.deepEqual(purchasePlans('2026-10-01', '2026-10-31'), [
    { branch: 'query', processStatus: '5', from: '2026-10-01', to: '2026-10-31' },
    { branch: 'query', processStatus: '6', from: '2026-10-01', to: '2026-10-31' },
    { branch: 'query', processStatus: '7', from: '2026-10-01', to: '2026-10-31' },
    { branch: 'sco-query', processStatus: '8', from: '2026-10-01', to: '2026-10-31' },
  ]);
});

test('missing CQT fields are marked derived, never silently presented as source data', () => {
  const [l] = mapGdtLines({ hdhhdvu: [{ stt: 1, ten: 'Cà phê', thtien: 50000, tsuat: 0.08 }] });
  assert.equal(l.qty, 1); assert.ok(l.derived.includes('qty'));
  assert.ok(l.derived.includes('unitPrice')); assert.ok(l.derived.includes('vatAmount')); assert.equal(l.vatAmount, 4000);
  assert.equal(l.discount, null);
  const [full] = mapGdtLines({ hdhhdvu: [{ stt: 1, ten: 'Trà', dvtinh: 'ly', sluong: 2, dgia: 30000, stckhau: 5000, thtien: 55000, tsuat: 0.1, tthue: 5500 }] });
  assert.deepEqual(full.derived, []); assert.equal(full.discount, 5000); assert.equal(full.unit, 'ly'); assert.equal(full.qty, 2);
  const [zero] = mapGdtLines({ hdhhdvu: [{ ten: 'Phí', sluong: 0, thtien: 100, tthue: 0 }] });
  assert.equal(zero.qty, 0); assert.ok(!zero.derived.includes('qty'));
});

test('search builder uses tdlap time bounds and exact process-status filter', () => {
  assert.equal(portalDate('2026-03-02'), '02/03/2026T00:00:00');
  assert.equal(portalDate('2026-03-02', true), '02/03/2026T23:59:59');
  assert.equal(buildPurchaseSearch('2026-03-02', '2026-03-02', '6'), 'tdlap=ge=02/03/2026T00:00:00;tdlap=le=02/03/2026T23:59:59;ttxly==6');
  assert.equal(buildPurchaseSearch('2026-03-02', '2026-03-02'), 'tdlap=ge=02/03/2026T00:00:00;tdlap=le=02/03/2026T23:59:59');
});

test('invalid dates fail instead of sending malformed search to the portal', () => {
  assert.equal(dateIso('2026-02-03T12:00:00'), '2026-02-03');
  assert.equal(dateIso('2026-09-03T17:00:00Z'), '2026-09-04');
  assert.equal(dateIso('2026-10-18T17:00:00Z'), '2026-10-19');
  assert.equal(dateIso('03/02/2026'), '2026-02-03');
  assert.throws(() => portalDate('not-a-date'), (e: unknown) => e instanceof GdtPortalError && e.code === 'BAD_DATE');
});

test('invoice identity fields are validated; unknown CQT codes remain strings', () => {
  const invoice = mapGdtHeader({ nbmst: '0000000001', khmshdon: '1', khhdon: '1C26TAA', shdon: '00008', tthai: 91, ttxly: 42 });
  assert.equal(invoice.gdtInvoiceStatus, '91'); assert.equal(invoice.gdtProcessStatus, '42');
  assert.equal(invoice.gdtTemplateNo, '1'); assert.equal(invoice.sellerTax, '0000000001');
  assert.throws(() => mapGdtHeader({ khhdon: '1C', shdon: '8' }), /MST người bán/);
});

test('both root-level line arrays and nested detail arrays are parsed', () => {
  const root = mapGdtLines({ details: [{ stt: 1, ten: 'A', sluong: 2, dgia: 50, thtien: 100, tthue: 10, tsuat: 10 }] });
  const nested = mapGdtLines({ datas: { lines: [{ lineNo: 2, description: 'B', quantity: 3, unitPrice: 20, lineTotal: 60, vatAmount: 6, vatRate: 10 }] } });
  assert.equal(root[0].description, 'A'); assert.equal(root[0].lineTotal, 100);
  assert.equal(nested[0].description, 'B'); assert.equal(nested[0].lineTotal, 60);

  const bankFx = mapGdtLines({
    hthdon: 2, ttxly: 6, nbmst: '0000000000', nbten: 'NGÂN HÀNG MẪU', khhdon: 'K26TGA',
    hdhhdvu: [{ stt: 35, ten: null, sluong: 0, ltsuat: 'KCT', thtien: 30000000, tsuat: 0, tthue: 0 }],
  });
  assert.equal(bankFx.length, 1);
  assert.match(bankFx[0].description, /ngoại tệ/i);
  assert.equal(bankFx[0].lineTotal, 30000000);

  const bankFee = mapGdtLines({
    hthdon: 2, ttxly: 6, nbmst: '0000000000', nbten: 'NGÂN HÀNG MẪU', khhdon: 'K26DGD',
    hdhhdvu: [{ stt: 1326, ten: null, sluong: 0, ltsuat: '10%', thtien: 100000, tsuat: 0.1, tthue: 10000 }],
  });
  assert.equal(bankFee.length, 1);
  assert.match(bankFee[0].description, /Phí dịch vụ ngân hàng/i);
  assert.equal(bankFee[0].lineTotal, 100000);
  assert.equal(bankFee[0].vatAmount, 10000);
});

console.log(`\n✅ gdt-portal-mapping: ${checks} checks passed`);
