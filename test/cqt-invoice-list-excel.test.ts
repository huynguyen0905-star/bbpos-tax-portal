// Synthetic test data only. No live credentials or customer records.
/** Hồi quy: xuất danh sách hóa đơn đầu vào đúng mẫu bảng kê CQT. Dữ liệu mẫu tổng hợp. */
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { cqtCheckLabel, cqtStatusLabel, buildCqtListRows, CQT_LIST_HEADERS, cqtInvoiceNo, splitForm, writeCqtListXlsx } from '../src/cqt-invoice-list-excel';

let n = 0;
async function t(name: string, fn: () => void | Promise<void>) { await fn(); n++; console.log('ok -', name); }

const inv = { sellerTax: '0000000010', sellerName: 'CÔNG TY MẪU BÊN BÁN', series: '1C26TZZ', invoiceNo: '00000042', issuedAt: '2026-10-29',
  buyerTax: '0000000011', buyerName: 'CÔNG TY MẪU BÊN MUA', subtotal: '3000000', vat: '240000', total: '3240000',
  currency: 'VND', exchangeRate: '1', gdtInvoiceStatus: 'Hóa đơn mới', certStatus: 'Đã cấp mã hóa đơn' };

async function main() {
await t('mẫu có đúng 19 cột, đúng thứ tự', () => {
  assert.equal(CQT_LIST_HEADERS.length, 19);
  assert.equal(CQT_LIST_HEADERS[0], 'STT'); assert.equal(CQT_LIST_HEADERS[3], 'Số hóa đơn'); assert.equal(CQT_LIST_HEADERS[18], 'Kết quả kiểm tra hóa đơn');
});
await t('số hóa đơn bỏ số 0 đầu như CQT; "0" giữ nguyên', () => {
  assert.equal(cqtInvoiceNo('00000042'), '42');
  assert.equal(cqtInvoiceNo('0'), '0');
});
await t('tách mẫu số khỏi ký hiệu', () => {
  assert.deepEqual(splitForm('1C26TZZ'), { form: '1', symbol: 'C26TZZ' });
  assert.deepEqual(splitForm('C26TZZ', '1'), { form: '1', symbol: 'C26TZZ' });
  assert.deepEqual(splitForm('C26TZZ', null), { form: '', symbol: 'C26TZZ' });
});
await t('một dòng khớp mẫu CQT với dữ liệu giả', () => {
  const [row] = buildCqtListRows([inv]);
  assert.deepEqual(row, [1, '1', 'C26TZZ', '42', '29/10/2026', '0000000010', 'CÔNG TY MẪU BÊN BÁN', '0000000011',
    'CÔNG TY MẪU BÊN MUA', null, 3000000, 240000, null, null, 3240000, 'VND', 1, 'Hóa đơn mới', 'Đã cấp mã hóa đơn']);
});
await t('mã trạng thái lạ giữ nguyên, không đoán nhãn', () => {
  const [row] = buildCqtListRows([{ ...inv, gdtInvoiceStatus: '99', certStatus: null }]);
  assert.equal(row[17], '99'); assert.equal(row[18], null);
});
await t('file xlsx: tiêu đề, khoảng ngày, tiêu đề cột, dữ liệu từ dòng 4', async () => {
  const buf = await writeCqtListXlsx([inv], '2026-10-29', '2026-11-01');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  assert.equal(ws.getRow(1).getCell(1).value, 'DANH SÁCH HÓA ĐƠN');
  assert.equal(ws.getRow(2).getCell(1).value, 'Từ ngày 29/10/2026 đến ngày 01/11/2026');
  assert.equal(ws.getRow(3).getCell(4).value, 'Số hóa đơn');
  assert.equal(ws.getRow(4).getCell(4).value, '42');
});
await t('nhãn trạng thái CQT: chỉ mã đã thấy trên bảng kê thật, mã khác giữ nguyên', () => {
  assert.equal(cqtStatusLabel('1'), 'Hóa đơn mới'); assert.equal(cqtStatusLabel('2'), 'Hóa đơn thay thế'); assert.equal(cqtStatusLabel('3'), 'Hóa đơn điều chỉnh');
  assert.equal(cqtStatusLabel('9'), '9'); assert.equal(cqtStatusLabel(null), null); assert.equal(cqtCheckLabel('5'), '5');
});
console.log(`\n✅ cqt-invoice-list-excel: ${n} tests passed`);

}
main().catch((error) => { console.error(error); process.exitCode = 1; });
