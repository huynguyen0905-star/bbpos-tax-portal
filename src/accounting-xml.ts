/**
 * Parser hóa đơn điện tử XML chuẩn Việt Nam (Thông tư 78/2021/TT-BTC).
 * Hỗ trợ: MISA meInvoice, VNPT Invoice, HTKK, mẫu Bộ Tài Chính.
 *
 * Cấu trúc XML chuẩn (cả MISA lẫn VNPT đều tuân thủ):
 *   /HDon/DLHDon/TTChung   — thông tin chung (ký hiệu, số, ngày)
 *   /HDon/DLHDon/NDHDon/*  — người bán, người mua, hàng hóa, tổng thanh toán
 *
 * MISA dùng thêm namespace hdon:, một số trường tên hơi khác.
 * Parser dùng chiến lược "try multiple paths" để handle cả hai.
 */
import { XMLParser, XMLValidator } from 'fast-xml-parser';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ParsedInvoiceLine {
  lineNo: number;
  supplierCode: string | null;
  description: string;
  unit: string | null;
  qty: number;
  unitPrice: number;
  lineTotal: number;    // trước thuế
  vatRate: number;      // 0, 5, 8, 10 (%)
  vatAmount: number;
  lineTotalAfterVat: number;
  /** Trường không có trong XML, BBPOS tự điền/suy ra. */
  derived?: string[];
  /** Chiết khấu dòng khai báo (STCKhau), 0 nếu không có. ThTien đã là giá sau chiết khấu. */
  discount?: number;
  /** Mã thuế suất gốc khi không phải số (KCT, KKKNT, ...); null khi thuế suất là số. Giữ để không nhập nhằng với 0%. */
  vatCode?: string | null;
}

export interface ParsedInvoice {
  // Header
  series: string;       // ký hiệu HĐ, vd: "1C25TAA"
  invoiceNo: string;    // số HĐ, vd: "0000042"
  issuedAt: string;     // yyyy-mm-dd
  // Người bán
  sellerTax: string;
  sellerName: string | null;
  sellerAddress: string | null;
  // Người mua
  buyerTax: string | null;
  buyerName: string | null;
  // Tài chính
  subtotal: number;     // tổng trước thuế
  vat: number;          // tổng thuế GTGT
  total: number;        // tổng thanh toán
  // Lines
  lines: ParsedInvoiceLine[];
  /** Tham chiếu hóa đơn gốc khi TTHDLQuan/TCHDon=1 (hóa đơn thay thế). */
  replacementOf: { series: string; invoiceNo: string; issuedAt: string } | null;
  // Metadata
  source: 'MISA' | 'VNPT' | 'HTKK' | 'GENERIC';
  rawXml: string;
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/** Lấy giá trị từ object theo nhiều path fallback. Trả '' nếu không tìm thấy. */
function pick(obj: unknown, ...paths: string[]): string {
  for (const path of paths) {
    const parts = path.split('.');
    let cur: unknown = obj;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object') { cur = undefined; break; }
      const o = cur as Record<string, unknown>;
      cur = o[p] ?? o[`hdon:${p}`] ?? o[`inv:${p}`];
    }
    if (cur != null && typeof cur === 'object' && !Array.isArray(cur)) cur = (cur as Record<string, unknown>)['#text'];
    if (cur != null && typeof cur !== 'object' && cur !== '') return String(cur).trim();
  }
  return '';
}

function toNum(v: unknown): number {
  if (v == null) return 0;
  const decimal = parseExactDecimal(v);
  return decimal == null ? 0 : exactToNumber(decimal);
}

type ExactDecimal = { coefficient: bigint; scale: number };

const pow10Cache: bigint[] = [1n];
function pow10(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0) throw new Error(`Invalid decimal exponent: ${exponent}`);
  while (pow10Cache.length <= exponent) pow10Cache.push(pow10Cache[pow10Cache.length - 1] * 10n);
  return pow10Cache[exponent];
}

/** Parse số thập phân mà không đi qua IEEE-754. Hỗ trợ dấu phân cách nghìn, %, và exponent. */
function parseExactDecimal(value: unknown): ExactDecimal | null {
  if (value == null) return null;
  const raw = String(value).trim().replace(/,/g, '').replace(/%$/, '').trim();
  const match = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;
  const fraction = match[3] ?? '';
  const exponent = Number(match[4] ?? '0');
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 18 || fraction.length > 18 || match[2].length + fraction.length > 30) return null;
  let coefficient = BigInt(`${match[1] === '-' ? '-' : ''}${match[2]}${fraction}`);
  let scale = fraction.length - exponent;
  if (scale < 0) { coefficient *= pow10(-scale); scale = 0; }
  return { coefficient, scale };
}

function exactToNumber(value: ExactDecimal): number {
  const whole = value.coefficient / pow10(value.scale);
  if (whole > BigInt(Number.MAX_SAFE_INTEGER) || whole < -BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Giá trị hóa đơn vượt giới hạn biểu diễn tiền tệ an toàn');
  return Number(value.coefficient) / Number(pow10(value.scale));
}

function alignExact(left: ExactDecimal, right: ExactDecimal): [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale);
  return [left.coefficient * pow10(scale - left.scale), right.coefficient * pow10(scale - right.scale), scale];
}

function addExact(left: ExactDecimal, right: ExactDecimal): ExactDecimal {
  const [a, b, scale] = alignExact(left, right);
  return { coefficient: a + b, scale };
}

function multiplyExact(left: ExactDecimal, right: ExactDecimal): ExactDecimal {
  return { coefficient: left.coefficient * right.coefficient, scale: left.scale + right.scale };
}

/** Làm tròn half-away-from-zero, phù hợp số tiền dương và giữ hành vi xác định cho số âm điều chỉnh. */
function roundExact(value: ExactDecimal, targetScale: number): ExactDecimal {
  if (value.scale <= targetScale) return { coefficient: value.coefficient * pow10(targetScale - value.scale), scale: targetScale };
  const divisor = pow10(value.scale - targetScale);
  const quotient = value.coefficient / divisor;
  const remainder = value.coefficient % divisor;
  const absRemainder = remainder < 0n ? -remainder : remainder;
  const direction = value.coefficient < 0n ? -1n : 1n;
  return { coefficient: quotient + (absRemainder * 2n >= divisor ? direction : 0n), scale: targetScale };
}

function withinTolerance(left: ExactDecimal, right: ExactDecimal, tolerance: ExactDecimal): boolean {
  const [a, b, scale] = alignExact(left, right);
  const diff = a >= b ? a - b : b - a;
  const [normalizedDiff, normalizedTolerance] = alignExact({ coefficient: diff, scale }, tolerance);
  return normalizedDiff <= normalizedTolerance;
}

function sumNumbers(values: number[]): ExactDecimal {
  return values.reduce<ExactDecimal>((sum, value) => addExact(sum, parseExactDecimal(value) ?? { coefficient: 0n, scale: 0 }), { coefficient: 0n, scale: 0 });
}

function asObjects(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => item != null && typeof item === 'object');
  return value != null && typeof value === 'object' ? [value as Record<string, unknown>] : [];
}

/** Đọc trường mở rộng kiểu TTKhac/TTin/TTruong + DLieu của XML CQT/MISA. */
function pickAdditionalField(line: Record<string, unknown>, ...fieldNames: string[]): string {
  const wanted = new Set(fieldNames.map((name) => name.replace(/[^a-z0-9]/gi, '').toUpperCase()));
  const containers = [line.TTKhac, line.ThongTinKhac, line.AdditionalInfo].flatMap(asObjects);
  for (const container of containers) {
    const entries = [container, ...asObjects(container.TTin), ...asObjects(container.Info), ...asObjects(container.Field)];
    for (const entry of entries) {
      const key = pick(entry, 'TTruong', 'TenTruong', 'FieldName', 'Name', 'Key').replace(/[^a-z0-9]/gi, '').toUpperCase();
      if (!wanted.has(key)) continue;
      const value = pick(entry, 'DLieu', 'DuLieu', 'FieldValue', 'Value');
      if (value !== '') return value;
    }
  }
  return '';
}

function requiredDecimal(raw: string, label: string): ExactDecimal {
  const value = parseExactDecimal(raw);
  if (value == null) throw new Error(`${label} không phải số hợp lệ: "${raw}"`);
  return value;
}

function moneyScale(currency: string): number {
  return currency.trim().toUpperCase() === 'VND' ? 0 : 2;
}

function parseDate(raw: string): string {
  // Các dạng: "2024-10-01", "01/10/2024", "2024-10-01T00:00:00"
  if (!raw) return '';
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = raw.match(/^(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return raw.slice(0, 10);
}

// ── Main parser ───────────────────────────────────────────────────────────────

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  allowBooleanAttributes: true,
  parseTagValue: false,  // Giữ nguyên string để tránh "0000042" → 42
  trimValues: true,
  // Bỏ namespace prefix để dễ access
  // Prefix namespace có thể chứa chữ số (ns0:, hdon:); chỉ bỏ phần trước dấu hai chấm.
  transformTagName: (tag) => tag.replace(/^[A-Za-z_][\w.-]*:/, ''),
});

type XmlObj = Record<string, unknown>;

function lineVatAmount(l: XmlObj, i: number, currency: string, lineTotalRaw: string, lineTotalDecimal: ExactDecimal, vatRateDecimal: ExactDecimal): ExactDecimal {
  // Giá trị khai báo trực tiếp là nguồn ưu tiên. TTKhac chỉ là fallback, tuyệt đối không cộng cả hai.
  const directVatRaw = pick(l, 'TThue', 'TienThue', 'VatAmount', 'TaxAmount');
  const additionalVatRaw = pickAdditionalField(l, 'VATAmount', 'VATAmountOC', 'TienThue', 'TThue');
  const declaredVatRaw = directVatRaw || additionalVatRaw;
  if (declaredVatRaw !== '') {
    return requiredDecimal(declaredVatRaw, `Tiền thuế GTGT dòng ${i + 1}`);
  } else if (vatRateDecimal.coefficient === 0n) {
    return { coefficient: 0n, scale: moneyScale(currency) };
  } else if (lineTotalRaw !== '') {
    // Chỉ suy ra khi có cả thành tiền và thuế suất rõ ràng; VND làm tròn tới đồng.
    return roundExact({ ...multiplyExact(lineTotalDecimal, vatRateDecimal), scale: lineTotalDecimal.scale + vatRateDecimal.scale + 2 }, moneyScale(currency));
  } else {
    throw new Error(`Dòng ${i + 1} thiếu tiền thuế GTGT và không đủ dữ liệu để tính; không thể mặc định bằng 0`);
  }
}

function parseInvoiceLine(l: XmlObj, i: number, currency: string): ParsedInvoiceLine {
  const supplierCode = pick(l, 'MHHDVu', 'MaHang', 'ItemCode', 'Code') || null;
  const derived: string[] = [];
  const desc = pick(l, 'THHDVu', 'TenHang', 'Description', 'Name') || (derived.push('description'), `Dòng ${i + 1}`);
  const unit = pick(l, 'DVTinh', 'DonViTinh', 'Unit') || null;
  const qty = toNum(pick(l, 'SLuong', 'SoLuong', 'Qty', 'Quantity'));
  const unitPrice = toNum(pick(l, 'DGia', 'DonGia', 'UnitPrice', 'Price'));
  const lineTotalRaw = pick(l, 'ThTien', 'ThanhTien', 'Amount', 'LineTotal');
  if (!lineTotalRaw) derived.push('lineTotal');
  const lineTotalDecimal = requiredDecimal(lineTotalRaw || '0', `Thành tiền dòng ${i + 1}`);
  const lineTotal = exactToNumber(lineTotalDecimal);
  const vatRateRaw = pick(l, 'TSuat', 'ThueSuat', 'VatRate', 'TaxRate');
  const normalizedRate = vatRateRaw.trim().toUpperCase();
  const isNonTaxable = normalizedRate === 'KCT' || normalizedRate === 'KKKNT';
  const vatRateDecimal = isNonTaxable ? { coefficient: 0n, scale: 0 } : parseExactDecimal(vatRateRaw);
  const vatCode = isNonTaxable || vatRateDecimal == null ? (normalizedRate || null) : null;
  if (vatRateDecimal == null) {
    throw new Error(normalizedRate
      ? `Dòng ${i + 1} có mã thuế suất "${normalizedRate}" chưa được hỗ trợ; không suy ra thuế suất, không mặc định bằng 0`
      : `Dòng ${i + 1} thiếu thuế suất GTGT; không thể mặc định bằng 0`);
  }
  const discountRaw = pick(l, 'STCKhau', 'SoTienChietKhau');
  const discount = discountRaw !== '' ? exactToNumber(requiredDecimal(discountRaw, `Chiết khấu dòng ${i + 1}`)) : 0;
  const vatRate = exactToNumber(vatRateDecimal);

  if (!pick(l, 'TThue', 'TienThue', 'VatAmount', 'TaxAmount') && !pickAdditionalField(l, 'VATAmount', 'VATAmountOC', 'TienThue', 'TThue') && vatRateDecimal.coefficient !== 0n) derived.push('vatAmount');
  const vatAmountDecimal = lineVatAmount(l, i, currency, lineTotalRaw, lineTotalDecimal, vatRateDecimal);
  const vatAmount = exactToNumber(vatAmountDecimal);
  const lineTotalAfterVat = exactToNumber(addExact(lineTotalDecimal, vatAmountDecimal));

  return { lineNo: toNum(pick(l, 'STT', 'LineNo')) || i + 1, supplierCode, description: desc, unit, qty, unitPrice, lineTotal, vatRate, vatAmount, lineTotalAfterVat, derived, discount, vatCode };
}

function parseInvoiceTotals(body: XmlObj, document: XmlObj, lines: ParsedInvoiceLine[]) {
  // ── Tổng tiền ──
  const totals = (body.TToan ?? body['hdon:TToan'] ?? document.TToan ?? document.Totals ?? {}) as XmlObj;
  const subtotalRaw = pick(totals, 'THTTLTSuat', 'TgTCThue', 'TongTienHang', 'Subtotal', 'TotalBeforeTax');
  const vatRaw = pick(totals, 'THTTThue', 'TgTThue', 'TongTienThue', 'TotalVat', 'TotalTax');
  const totalRaw = pick(totals, 'THTTTBSo', 'TgTTTBSo', 'TongTienThanhToan', 'Total', 'GrandTotal');
  const subtotalDecimal = subtotalRaw !== '' ? requiredDecimal(subtotalRaw, 'Tổng trước thuế') : sumNumbers(lines.map((line) => line.lineTotal));
  const vatDecimal = vatRaw !== '' ? requiredDecimal(vatRaw, 'Tổng thuế GTGT') : sumNumbers(lines.map((line) => line.vatAmount));
  const totalDecimal = totalRaw !== '' ? requiredDecimal(totalRaw, 'Tổng thanh toán') : addExact(subtotalDecimal, vatDecimal);
  const subtotal = exactToNumber(subtotalDecimal);
  const vat = exactToNumber(vatDecimal);
  const total = exactToNumber(totalDecimal);
  return { subtotal, vat, total };
}

export function parseInputInvoiceXml(xmlStr: string): ParsedInvoice {
  const raw = xmlStr.trim();
  // Chống XXE/billion-laughs: hóa đơn TT78 không dùng DTD.
  if (/<!DOCTYPE/i.test(raw) || /<!ENTITY/i.test(raw)) throw new Error('XML chứa DOCTYPE/ENTITY — bị từ chối vì lý do an toàn (XXE).');
  // Kiểm cú pháp XML trước: thẻ đóng sai, thiếu thẻ phải bị từ chối, không được coi là hợp lệ.
  const syntax = XMLValidator.validate(raw);
  if (syntax !== true) throw new Error(`XML sai cú pháp: ${syntax.err.msg}`);
  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(raw) as Record<string, unknown>;
  } catch (e: unknown) {
    throw new Error(`XML parse error: ${(e as Error).message}`);
  }

  // Root có thể là HDon, hdon:HDon, Invoice, inv:Invoice
  // TDiep/DLieu/HDon là bọc thông điệp; nhiều HDon trong một thông điệp chưa được hỗ trợ (không bỏ sót).
  const envelope = ((parsed.TDiep ?? parsed['tdiep:TDiep']) as XmlObj | undefined)?.DLieu as XmlObj | undefined;
  const envelopeHdon = envelope?.HDon ?? envelope?.['hdon:HDon'];
  if (Array.isArray(envelopeHdon) && envelopeHdon.length > 1) throw new Error('Thông điệp chứa nhiều hóa đơn — chưa được hỗ trợ, cần tách từng hóa đơn');
  const root = (envelopeHdon ?? envelope ?? parsed.HDon ?? parsed['hdon:HDon'] ?? parsed.Invoice ?? parsed['inv:Invoice'] ?? parsed) as XmlObj;

  // MISA meInvoice (và một số XML theo TT78) bọc TTChung/NDHDon trong DLHDon.
  const document = (root.DLHDon ?? root.InvoiceData ?? root) as XmlObj;

  // Nội dung hóa đơn
  const body = (document.NDHDon ?? document['hdon:NDHDon'] ?? document.InvoiceContent ?? document) as XmlObj;
  const common = (document.TTChung ?? document['hdon:TTChung'] ?? document.GeneralInfo ?? {}) as XmlObj;

  // Detect source
  const source: ParsedInvoice['source'] = raw.includes('meinvoice') || raw.includes('MISA')
    ? 'MISA'
    : raw.includes('vnpt') || raw.includes('VNPT') ? 'VNPT'
    : raw.includes('HTKK') ? 'HTKK' : 'GENERIC';

  // ── Header ──
  const series = pick(common, 'KHHDon', 'KyHieu', 'InvoiceSeries', 'Series');
  const invoiceNo = pick(common, 'SHDon', 'SoHoaDon', 'InvoiceNo', 'No');
  const issuedAt = parseDate(pick(common, 'NLap', 'NgayLap', 'IssuedDate', 'Date'));
  const related = (common.TTHDLQuan ?? {}) as XmlObj;
  const replacementOf = pick(related, 'TCHDon') === '1'
    ? { series: pick(related, 'KHHDCLQuan', 'KHHDon'), invoiceNo: pick(related, 'SHDCLQuan', 'SHDon'), issuedAt: parseDate(pick(related, 'NLHDCLQuan', 'NLap')) }
    : null;

  if (!series || !invoiceNo) {
    throw new Error('XML thiếu ký hiệu hoặc số hóa đơn (KHHDon / SHDon)');
  }

  // ── Người bán ──
  const seller = (body.NBan ?? body['hdon:NBan'] ?? body.Seller ?? {}) as XmlObj;
  const sellerTax = pick(seller, 'MST', 'MaSoThue', 'TaxCode').replace(/\s/g, '');
  const sellerName = pick(seller, 'Ten', 'TenCty', 'Name', 'CompanyName') || null;
  const sellerAddress = pick(seller, 'DChi', 'DiaChi', 'Address') || null;

  if (!sellerTax) throw new Error('XML thiếu MST người bán (NBan/MST)');

  // ── Người mua ──
  const buyer = (body.NMua ?? body['hdon:NMua'] ?? body.Buyer ?? {}) as XmlObj;
  const buyerTax = pick(buyer, 'MST', 'MaSoThue', 'TaxCode').replace(/\s/g, '') || null;
  const buyerName = pick(buyer, 'Ten', 'TenCty', 'Name') || null;
  const currency = pick(common, 'DVTTe', 'DonViTienTe', 'Currency') || 'VND';

  // ── Lines ──
  const dsRaw = (body.DSHHDVu ?? body['hdon:DSHHDVu'] ?? body.Items ?? {}) as XmlObj;
  const lineRaw: XmlObj[] = [];
  const hhdvu = dsRaw.HHDVu ?? dsRaw['hdon:HHDVu'] ?? dsRaw.Item ?? [];
  if (Array.isArray(hhdvu)) lineRaw.push(...hhdvu as XmlObj[]);
  else if (hhdvu) lineRaw.push(hhdvu as XmlObj);

  const lines: ParsedInvoiceLine[] = lineRaw.map((l, i) => parseInvoiceLine(l, i, currency));

  const { subtotal, vat, total } = parseInvoiceTotals(body, document, lines);

  return { series, invoiceNo, issuedAt, sellerTax, sellerName, sellerAddress, buyerTax, buyerName, subtotal, vat, total, lines, replacementOf, source, rawXml: raw };
}

// ── Math validation ───────────────────────────────────────────────────────────

export interface MathValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Kiểm tra toán học:
 * 1. sum(lines.lineTotal) ~ subtotal (tolerance 2đ)
 * 2. sum(lines.vatAmount) ~ vat (tolerance 2đ)
 * 3. subtotal + vat ~ total (tolerance 2đ)
 * 4. lineTotal ≈ qty * unitPrice (tolerance 2đ per line)
 */
export function validateInvoiceMath(inv: ParsedInvoice, toleranceDong = 2): MathValidationResult {
  const errors: string[] = [];
  const tolerance = parseExactDecimal(toleranceDong);
  if (tolerance == null || tolerance.coefficient < 0n) throw new Error('Sai số cho phép phải là số không âm');

  const calcSubtotalDecimal = sumNumbers(inv.lines.map((line) => line.lineTotal));
  const calcVatDecimal = sumNumbers(inv.lines.map((line) => line.vatAmount));
  const subtotalDecimal = requiredDecimal(String(inv.subtotal), 'Tổng trước thuế');
  const vatDecimal = requiredDecimal(String(inv.vat), 'Tổng thuế GTGT');
  const totalDecimal = requiredDecimal(String(inv.total), 'Tổng thanh toán');
  const calcSubtotal = exactToNumber(calcSubtotalDecimal);
  const calcVat = exactToNumber(calcVatDecimal);

  if (!withinTolerance(calcSubtotalDecimal, subtotalDecimal, tolerance))
    errors.push(`Tổng trước thuế không khớp: sum(lines)=${calcSubtotal.toFixed(0)} ≠ header=${inv.subtotal.toFixed(0)}`);

  if (!withinTolerance(calcVatDecimal, vatDecimal, tolerance))
    errors.push(`Tổng thuế không khớp: sum(lines)=${calcVat.toFixed(0)} ≠ header=${inv.vat.toFixed(0)}`);

  if (!withinTolerance(addExact(subtotalDecimal, vatDecimal), totalDecimal, tolerance))
    errors.push(`Tổng thanh toán không khớp: subtotal(${inv.subtotal.toFixed(0)})+vat(${inv.vat.toFixed(0)}) ≠ total(${inv.total.toFixed(0)})`);

  for (const l of inv.lines) {
    if (l.qty > 0 && l.unitPrice > 0) {
      // ThTien = SL × đơn giá − chiết khấu dòng (STCKhau). Trừ đúng một lần; chiết khấu 0 thì không đổi.
      const grossDecimal = multiplyExact(requiredDecimal(String(l.qty), `Số lượng dòng ${l.lineNo}`), requiredDecimal(String(l.unitPrice), `Đơn giá dòng ${l.lineNo}`));
      const discountDecimal = requiredDecimal(String(l.discount ?? 0), `Chiết khấu dòng ${l.lineNo}`);
      const expectedDecimal = addExact(grossDecimal, { coefficient: -discountDecimal.coefficient, scale: discountDecimal.scale });
      const lineTotalDecimal = requiredDecimal(String(l.lineTotal), `Thành tiền dòng ${l.lineNo}`);
      const expected = exactToNumber(expectedDecimal);
      if (!withinTolerance(expectedDecimal, lineTotalDecimal, tolerance))
        errors.push(`Dòng ${l.lineNo} "${l.description.slice(0, 30)}": qty*price-discount=${expected.toFixed(0)} ≠ lineTotal=${l.lineTotal.toFixed(0)}`);
    }
  }

  return { ok: errors.length === 0, errors };
}
