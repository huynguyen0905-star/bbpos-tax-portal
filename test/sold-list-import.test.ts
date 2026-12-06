// Synthetic test data only. No live credentials or customer records.
/** Nhập bảng kê bán ra từ Excel của cổng CQT. Dữ liệu tổng hợp, MST giả. */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { CQT_LIST_HEADERS } from '../src/cqt-invoice-list-excel';
import { isCashRegisterSeries, parseSoldListXlsx, toIsoDate } from '../src/sold-list-import';

let n = 0; async function t(name: string, fn: () => Promise<void> | void) { await fn(); n++; console.log('ok -', name); }
async function book(rows: (string | number | Date | null)[][], extraTop = 2): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['DANH SÁCH HÓA ĐƠN']); ws.addRow(['Từ ngày 01/12/2026 đến ngày 06/12/2026']); for (let i = 2; i < extraTop; i++) ws.addRow([]);
  ws.addRow([...CQT_LIST_HEADERS]); for (const r of rows) ws.addRow(r);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
const R = (no: string, series: string, date: string | Date, status = 'Hóa đơn mới', sellerTax = '0000000005') => [1, '1', series, no, date, sellerTax, 'DOANH NGHIỆP MẪU', '0000000009', 'CÔNG TY MẪU KHÁCH HÀNG', 'Địa chỉ mẫu không có thật', 100000, 8000, 0, 0, 108000, 'VND', 1, status, 'Đã kiểm tra'];

(async () => {
  await t('đọc bảng kê: tìm dòng tiêu đề, ngày, tiền, máy tính tiền theo ký hiệu, trạng thái', async () => {
    const r = await parseSoldListXlsx(await book([R('42', 'C26MZZ', '02/12/2026'), R('136', 'C26TBL', '01/12/2026', 'Hóa đơn thay thế')]));
    assert.equal(r.headers.length, 2); assert.equal(r.headerRow, 3);
    const [a, b] = r.headers;
    assert.deepEqual({ no: a.invoiceNo, series: a.series, tpl: a.templateNo, at: a.issuedAt, sub: a.subtotal, vat: a.vat, total: a.total, proc: a.gdtProcessStatus, st: a.gdtInvoiceStatus, buyer: a.buyerName, tax: a.buyerTax },
      { no: '42', series: 'C26MZZ', tpl: '1', at: '2026-12-02', sub: 100000, vat: 8000, total: 108000, proc: '8', st: '1', buyer: 'CÔNG TY MẪU KHÁCH HÀNG', tax: '0000000009' });
    assert.equal(b.gdtProcessStatus, null); assert.equal(b.gdtInvoiceStatus, '2');
  });
  await t('ngày kiểu Date của Excel, số kiểu chuỗi 1.234.567, ký hiệu có mẫu số đầu (1C26MZZ)', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S'); ws.addRow([...CQT_LIST_HEADERS]);
    ws.addRow([1, '', '1C26MZZ', '7', new Date(Date.UTC(2026, 11, 3)), '0000000005', 'DOANH NGHIỆP MẪU', '', '', '', '1.234.567', '98.765', 0, 0, '1.333.332', 'VND', 1, 'Hóa đơn mới', '']);
    const r = await parseSoldListXlsx(new Uint8Array(await wb.xlsx.writeBuffer()));
    const h = r.headers[0]; assert.equal(h.series, 'C26MZZ'); assert.equal(h.templateNo, '1'); assert.equal(h.issuedAt, '2026-12-03'); assert.equal(h.subtotal, 1234567); assert.equal(h.total, 1333332); assert.equal(h.gdtProcessStatus, '8');
  });
  await t('dòng thiếu số/ký hiệu/MST người bán bị bỏ qua và ghi rõ, dòng trống không tính', async () => {
    const r = await parseSoldListXlsx(await book([R('1', 'C26MZZ', '02/12/2026'), R('', 'C26MZZ', '02/12/2026'), R('3', 'C26MZZ', '02/12/2026', 'Hóa đơn mới', ''), [null, null, null]]));
    assert.equal(r.headers.length, 1); assert.equal(r.skipped.length, 2); assert.match(r.skipped[0], /Dòng \d+: thiếu/);
  });
  await t('tệp không phải bảng kê CQT → lỗi rõ; tệp hỏng → lỗi rõ', async () => {
    const wb = new ExcelJS.Workbook(); wb.addWorksheet('x').addRow(['a', 'b']);
    await assert.rejects(parseSoldListXlsx(new Uint8Array(await wb.xlsx.writeBuffer())), /Không thấy dòng tiêu đề/);
    await assert.rejects(parseSoldListXlsx(new Uint8Array([1, 2, 3])), /Không đọc được tệp Excel/);
  });
  await t('toIsoDate / isCashRegisterSeries', () => {
    assert.equal(toIsoDate('2/12/2026'), '2026-12-02'); assert.equal(toIsoDate('2026-12-02T00:00:00'), '2026-12-02'); assert.equal(toIsoDate('abc'), null);
    assert.equal(isCashRegisterSeries('C26MZZ'), true); assert.equal(isCashRegisterSeries('C26TBL'), false);
  });
  console.log(`\n✅ sold-list-import: ${n} tests passed`);
})();
