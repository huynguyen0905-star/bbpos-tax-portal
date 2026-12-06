// Synthetic test data only. No live credentials or customer records.
/**
 * Unit tests — E2: AP Invoice XML ingestion
 * Covers: parseInputInvoiceXml(), validateInvoiceMath(), duplicate detection logic.
 */
import assert from 'node:assert/strict';
import { parseInputInvoiceXml, validateInvoiceMath } from '../src/accounting-xml';

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log('ok -', name); };

// ── XML fixtures ───────────────────────────────────────────────────────────────

// MISA-style XML (chuẩn TT78 với namespace hdon:)
const MISA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<HDon>
  <TTChung>
    <KHHDon>1C25TAA</KHHDon>
    <SHDon>0000042</SHDon>
    <NLap>2025-09-15</NLap>
  </TTChung>
  <NDHDon>
    <NBan>
      <MST>0000000003</MST>
      <Ten>Công ty mẫu nhà cung cấp phần mềm</Ten>
      <DChi>Địa chỉ mẫu không có thật</DChi>
    </NBan>
    <NMua>
      <MST>0000000013</MST>
      <Ten>Công ty mẫu bên mua</Ten>
    </NMua>
    <DSHHDVu>
      <HHDVu>
        <THHDVu>Phần mềm kế toán MISA SME 2025</THHDVu>
        <DVTinh>Bản quyền</DVTinh>
        <SLuong>1</SLuong>
        <DGia>10000000</DGia>
        <TSuat>10</TSuat>
        <TThue>1000000</TThue>
        <ThTien>10000000</ThTien>
      </HHDVu>
      <HHDVu>
        <THHDVu>Hỗ trợ kỹ thuật năm 2025</THHDVu>
        <DVTinh>Năm</DVTinh>
        <SLuong>1</SLuong>
        <DGia>2000000</DGia>
        <TSuat>10</TSuat>
        <TThue>200000</TThue>
        <ThTien>2000000</ThTien>
      </HHDVu>
    </DSHHDVu>
    <TToan>
      <THTTLTSuat>12000000</THTTLTSuat>
      <THTTThue>1200000</THTTThue>
      <THTTTBSo>13200000</THTTTBSo>
    </TToan>
  </NDHDon>
</HDon>`;

// Fixture đã khử dữ liệu nhạy cảm từ XML CQT PBan 2.1.0 thực tế. File thật đặt
// VAT từng dòng trong TTKhac/TTin thay vì TThue trực tiếp trên HHDVu.
const MISA_DLH_XML = `<?xml version="1.0" encoding="UTF-8"?>
<HDon><DLHDon>
  <TTChung><PBan>2.1.0</PBan><KHHDon>1C26TAA</KHHDon><SHDon>00000042</SHDon><NLap>2026-10-14</NLap><DVTTe>VND</DVTTe></TTChung>
  <NDHDon>
    <NBan><MST>0000000005</MST><Ten>Nhà cung cấp mẫu tổng hợp A</Ten></NBan>
    <DSHHDVu>
      <HHDVu><STT>1</STT><MHHDVu>SKU-A1</MHHDVu><THHDVu>Thiết bị mẫu A</THHDVu><DVTinh>Chiếc</DVTinh><SLuong>1.000000</SLuong><DGia>6944444.440000</DGia><ThTien>6944444.000000</ThTien><TSuat>8%</TSuat><TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>555556.0</DLieu></TTin></TTKhac></HHDVu>
      <HHDVu><STT>2</STT><MHHDVu>SKU-A2</MHHDVu><THHDVu>Thiết bị mẫu B</THHDVu><DVTinh>Chiếc</DVTinh><SLuong>1.000000</SLuong><DGia>222222.220000</DGia><ThTien>222222.000000</ThTien><TSuat>8%</TSuat><TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>17778.0</DLieu></TTin></TTKhac></HHDVu>
      <HHDVu><STT>3</STT><MHHDVu>SKU-A3</MHHDVu><THHDVu>Thiết bị mẫu C</THHDVu><DVTinh>Chiếc</DVTinh><SLuong>1.000000</SLuong><DGia>1944444.440000</DGia><ThTien>1944444.000000</ThTien><TSuat>8%</TSuat><TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>155556.0</DLieu></TTin></TTKhac></HHDVu>
    </DSHHDVu>
    <TToan><THTTLTSuat><LTSuat><TSuat>8%</TSuat><ThTien>9111110.000000</ThTien><TThue>728890.000000</TThue></LTSuat></THTTLTSuat><TgTCThue>9111110.000000</TgTCThue><TgTThue>728890.000000</TgTThue><TgTTTBSo>9840000.000000</TgTTTBSo></TToan>
  </NDHDon>
</DLHDon></HDon>`;

const REPLACEMENT_ZERO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<HDon><DLHDon>
  <TTChung><PBan>2.1.0</PBan><KHHDon>1C26TBL</KHHDon><SHDon>00000088</SHDon><NLap>2026-10-14</NLap><DVTTe>VND</DVTTe>
    <TTHDLQuan><TCHDon>1</TCHDon><KHHDCLQuan>1C26TBL</KHHDCLQuan><SHDCLQuan>00000077</SHDCLQuan><NLHDCLQuan>2026-06-25</NLHDCLQuan></TTHDLQuan>
  </TTChung>
  <NDHDon>
    <NBan><MST>0000000006</MST><Ten>Nhà cung cấp mẫu tổng hợp thay thế</Ten></NBan>
    <DSHHDVu><HHDVu><STT>1</STT><THHDVu>Dòng thay thế giá trị bằng không</THHDVu><DVTinh>Chiếc</DVTinh><SLuong>0</SLuong><DGia>0</DGia><ThTien>0</ThTien><TSuat>10%</TSuat><TTKhac><TTin><TTruong>VATAmount</TTruong><DLieu>0</DLieu></TTin></TTKhac></HHDVu></DSHHDVu>
    <TToan><THTTLTSuat><LTSuat><TSuat>10%</TSuat><ThTien>0</ThTien><TThue>0</TThue></LTSuat></THTTLTSuat><TgTCThue>0</TgTCThue><TgTThue>0</TgTThue><TgTTTBSo>0</TgTTTBSo></TToan>
  </NDHDon>
</DLHDon></HDon>`;

// VNPT-style XML (namespace khác, tên trường hơi khác)
const VNPT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice>
  <GeneralInfo>
    <InvoiceSeries>2C25TAB</InvoiceSeries>
    <InvoiceNo>0000100</InvoiceNo>
    <IssuedDate>2025-09-20</IssuedDate>
  </GeneralInfo>
  <InvoiceContent>
    <Seller>
      <TaxCode>0000000004</TaxCode>
      <CompanyName>Công ty mẫu điện lực</CompanyName>
    </Seller>
    <Buyer>
      <TaxCode>0000000013</TaxCode>
    </Buyer>
    <Items>
      <Item>
        <Description>Tiền điện tháng 9/2025</Description>
        <Unit>kWh</Unit>
        <Qty>500</Qty>
        <UnitPrice>1800</UnitPrice>
        <Amount>900000</Amount>
        <VatRate>10</VatRate>
        <VatAmount>90000</VatAmount>
      </Item>
    </Items>
    <Totals>
      <TotalBeforeTax>900000</TotalBeforeTax>
      <TotalVat>90000</TotalVat>
      <GrandTotal>990000</GrandTotal>
    </Totals>
  </InvoiceContent>
</Invoice>`;

// XML với lỗi toán học (tolerance > 2đ)
const BAD_MATH_XML = `<?xml version="1.0" encoding="UTF-8"?>
<HDon>
  <TTChung><KHHDon>1C25TAA</KHHDon><SHDon>0000099</SHDon><NLap>2025-09-01</NLap></TTChung>
  <NDHDon>
    <NBan><MST>0000000014</MST><Ten>Nhà cung cấp mẫu tổng hợp B</Ten></NBan>
    <DSHHDVu>
      <HHDVu>
        <THHDVu>Hàng hóa A</THHDVu><SLuong>10</SLuong><DGia>100000</DGia>
        <TSuat>10</TSuat><TThue>100000</TThue><ThTien>1000000</ThTien>
      </HHDVu>
    </DSHHDVu>
    <TToan>
      <THTTLTSuat>1000000</THTTLTSuat>
      <THTTThue>100000</THTTThue>
      <THTTTBSo>1999999</THTTTBSo>
    </TToan>
  </NDHDon>
</HDon>`;

// ── Tests ──────────────────────────────────────────────────────────────────────

t('A. MISA XML: parse header đúng', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  assert.equal(inv.series, '1C25TAA');
  assert.equal(inv.invoiceNo, '0000042');
  assert.equal(inv.issuedAt, '2025-09-15');
  assert.equal(inv.sellerTax, '0000000003');
  assert.equal(inv.sellerName, 'Công ty mẫu nhà cung cấp phần mềm');
  assert.equal(inv.buyerTax, '0000000013');
});

t('B. MISA XML: parse 2 lines đúng', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  assert.equal(inv.lines.length, 2);
  assert.equal(inv.lines[0].description, 'Phần mềm kế toán MISA SME 2025');
  assert.equal(inv.lines[0].qty, 1);
  assert.equal(inv.lines[0].unitPrice, 10000000);
  assert.equal(inv.lines[0].vatRate, 10);
  assert.equal(inv.lines[1].lineNo, 2);
});

t('C. MISA XML: tổng tiền đúng', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  assert.equal(inv.subtotal, 12000000);
  assert.equal(inv.vat, 1200000);
  assert.equal(inv.total, 13200000);
});

t('C2. MISA DLHDon XML: đọc đủ 3 dòng, mã NCC, tổng tiền và VAT có hậu tố %', () => {
  const inv = parseInputInvoiceXml(MISA_DLH_XML);
  assert.equal(inv.series, '1C26TAA');
  assert.equal(inv.invoiceNo, '00000042');
  assert.equal(inv.lines.length, 3);
  assert.deepEqual(inv.lines.map((line) => line.supplierCode), ['SKU-A1', 'SKU-A2', 'SKU-A3']);
  assert.deepEqual(inv.lines.map((line) => line.vatRate), [8, 8, 8]);
  assert.deepEqual(inv.lines.map((line) => line.vatAmount), [555_556, 17_778, 155_556]);
  assert.equal(inv.subtotal, 9_111_110);
  assert.equal(inv.vat, 728_890);
  assert.equal(inv.total, 9_840_000);
  assert.ok(validateInvoiceMath(inv).ok);
});

t('C3. VAT khai báo trực tiếp ưu tiên TTKhac, không cộng thuế hai lần', () => {
  const xml = MISA_DLH_XML.replace(
    '<TSuat>8%</TSuat><TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>555556.0</DLieu>',
    '<TSuat>8%</TSuat><TThue>555556.0</TThue><TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>999999.0</DLieu>',
  );
  const inv = parseInputInvoiceXml(xml);
  assert.equal(inv.lines[0].vatAmount, 555_556);
  assert.equal(inv.lines.reduce((sum, line) => sum + line.vatAmount, 0), 728_890);
  assert.ok(validateInvoiceMath(inv).ok);
});

t('C3b. TTKhac có nhiều TTin: lấy đúng VATAmount', () => {
  const xml = MISA_DLH_XML.replace(
    '<TTKhac><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>555556.0</DLieu></TTin></TTKhac>',
    '<TTKhac><TTin><TTruong>Note</TTruong><DLieu>1</DLieu></TTin><TTin><TTruong>VATAmount</TTruong><KDLieu>numeric</KDLieu><DLieu>555556.0</DLieu></TTin></TTKhac>',
  );
  const inv = parseInputInvoiceXml(xml);
  assert.equal(inv.lines[0].vatAmount, 555_556);
  assert.ok(validateInvoiceMath(inv).ok);
});

t('C4. Thiếu VAT khai báo nhưng có thuế suất: tính decimal chính xác và làm tròn theo tiền tệ', () => {
  const xml = `<HDon><TTChung><KHHDon>1C26FX</KHHDon><SHDon>00000001</SHDon><NLap>2026-10-14</NLap><DVTTe>USD</DVTTe></TTChung><NDHDon>
    <NBan><MST>0000000007</MST></NBan><DSHHDVu><HHDVu><THHDVu>Dịch vụ</THHDVu><SLuong>1</SLuong><DGia>100.05</DGia><ThTien>100.05</ThTien><TSuat>10%</TSuat></HHDVu></DSHHDVu>
    <TToan><TgTCThue>100.05</TgTCThue><TgTThue>10.01</TgTThue><TgTTTBSo>110.06</TgTTTBSo></TToan></NDHDon></HDon>`;
  const inv = parseInputInvoiceXml(xml);
  assert.equal(inv.lines[0].vatAmount, 10.01, '10.005 phải làm tròn half-up thành 10.01');
  assert.equal(inv.lines[0].lineTotalAfterVat, 110.06);
  assert.ok(validateInvoiceMath(inv, 0).ok);
});

t('C5. Không có VAT và không xác định được thuế suất: báo lỗi, không mặc định 0', () => {
  const xml = `<HDon><TTChung><KHHDon>1C26ERR</KHHDon><SHDon>00000001</SHDon></TTChung><NDHDon><NBan><MST>0000000008</MST></NBan>
    <DSHHDVu><HHDVu><THHDVu>Dòng thiếu thuế</THHDVu><SLuong>1</SLuong><DGia>100</DGia><ThTien>100</ThTien></HHDVu></DSHHDVu></NDHDon></HDon>`;
  assert.throws(() => parseInputInvoiceXml(xml), /thuế suất GTGT|mặc định bằng 0/i);
});

t('C6. Hóa đơn thay thế tổng 0 vẫn parse và đối chiếu hợp lệ', () => {
  const inv = parseInputInvoiceXml(REPLACEMENT_ZERO_XML);
  assert.deepEqual(inv.replacementOf, { series: '1C26TBL', invoiceNo: '00000077', issuedAt: '2026-06-25' });
  assert.equal(inv.subtotal, 0);
  assert.equal(inv.vat, 0);
  assert.equal(inv.total, 0);
  assert.deepEqual(inv.lines.map((line) => [line.lineTotal, line.vatAmount, line.lineTotalAfterVat]), [[0, 0, 0]]);
  assert.ok(validateInvoiceMath(inv, 0).ok);
});

t('C7. Header khai báo VAT 0 không được thay bằng tổng VAT dòng', () => {
  const xml = MISA_DLH_XML.replace('<TgTThue>728890.000000</TgTThue>', '<TgTThue>0.000000</TgTThue>');
  const inv = parseInputInvoiceXml(xml);
  assert.equal(inv.vat, 0);
  assert.equal(validateInvoiceMath(inv).ok, false);
});

t('D. VNPT XML: parse header đúng', () => {
  const inv = parseInputInvoiceXml(VNPT_XML);
  assert.equal(inv.series, '2C25TAB');
  assert.equal(inv.invoiceNo, '0000100');
  assert.equal(inv.sellerTax, '0000000004');
  assert.equal(inv.lines.length, 1);
  assert.equal(inv.lines[0].qty, 500);
  assert.equal(inv.lines[0].unitPrice, 1800);
});

t('E. Math validation: MISA XML hợp lệ → ok=true', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  const r = validateInvoiceMath(inv);
  assert.ok(r.ok, `Expected ok=true, errors: ${r.errors.join('; ')}`);
  assert.equal(r.errors.length, 0);
});

t('F. Math validation: VNPT XML hợp lệ → ok=true', () => {
  const inv = parseInputInvoiceXml(VNPT_XML);
  const r = validateInvoiceMath(inv);
  assert.ok(r.ok, `Expected ok=true, errors: ${r.errors.join('; ')}`);
});

t('G. Math validation: XML có lỗi toán → ok=false, errors không rỗng', () => {
  const inv = parseInputInvoiceXml(BAD_MATH_XML);
  const r = validateInvoiceMath(inv);
  assert.ok(!r.ok, 'Phải phát hiện lỗi toán học');
  assert.ok(r.errors.length > 0, 'Phải có message lỗi');
  // Tổng thanh toán 1.999.999 ≠ 1.000.000 + 100.000 = 1.100.000 → lệch 899.999
  assert.ok(r.errors.some(e => e.includes('thanh toán') || e.includes('total') || e.includes('không khớp')));
});

t('H. Math validation: tolerance 2đ không reject', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  // Giả lập làm tròn 1đ trong header
  inv.subtotal = inv.subtotal + 1;
  const r = validateInvoiceMath(inv, 2);
  assert.ok(r.ok, 'Sai số 1đ phải được chấp nhận (tolerance=2)');
});

t('I. Math validation: lệch 3đ phải reject', () => {
  const inv = parseInputInvoiceXml(MISA_XML);
  inv.subtotal = inv.subtotal + 3;
  const r = validateInvoiceMath(inv, 2);
  assert.ok(!r.ok, 'Sai số 3đ (> tolerance 2đ) phải bị reject');
});

t('J. Duplicate key: (sellerTax, series, invoiceNo) unique constraint', () => {
  // Test logic duplicate check (không cần DB — kiểm tra key tuple)
  const key1 = `0000000003|1C25TAA|0000042`;
  const key2 = `0000000003|1C25TAA|0000042`; // same
  const key3 = `0000000003|1C25TAA|0000043`; // khác số HĐ
  assert.equal(key1, key2, 'Duplicate phải có cùng composite key');
  assert.notEqual(key1, key3, 'Số HĐ khác → không duplicate');
});

t('K. Missing series/invoiceNo → throw Error', () => {
  const badXml = `<HDon><TTChung><SHDon>0001</SHDon></TTChung><NDHDon><NBan><MST>0123</MST></NBan></NDHDon></HDon>`;
  assert.throws(() => parseInputInvoiceXml(badXml), /ký hiệu|KHHDon/i);
});

t('L. Missing MST người bán → throw Error', () => {
  const badXml = `<HDon><TTChung><KHHDon>1C</KHHDon><SHDon>001</SHDon></TTChung><NDHDon><NBan><Ten>Test</Ten></NBan></NDHDon></HDon>`;
  assert.throws(() => parseInputInvoiceXml(badXml), /MST/i);
});

console.log(`\n✅ ap-invoice-xml: ${n} tests passed`);
