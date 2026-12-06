import { GdtBranch, GdtPortalError } from './gdt-portal.client';

export type GdtInvoiceHeader = {
  sellerTax: string; sellerName: string | null; buyerTax: string | null; series: string; invoiceNo: string; gdtTemplateNo: string | null; issuedAt: string | null;
  subtotal: number; vat: number; total: number; summary: string | null; gdtInvoiceStatus: string | null; gdtProcessStatus: string | null;
};
/** `derived` liệt kê trường BBPOS tự suy ra vì CQT không trả (không phải dữ liệu nguồn). */
export type GdtDerivedField = 'qty' | 'unitPrice' | 'lineTotal' | 'vatAmount' | 'description';
export type GdtInvoiceLine = { lineNo: number; description: string; unit: string | null; qty: number; unitPrice: number; lineTotal: number; vatRate: number; vatAmount: number; discount: number | null; derived: GdtDerivedField[] };
const asRecord = (x: unknown): Record<string, unknown> => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {};
const pick = (r: Record<string, unknown>, ...keys: string[]) => {
  for (const key of keys) {
    const exact = r[key]; if (exact !== undefined && exact !== null && exact !== '') return exact;
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    const found = Object.keys(r).find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === normalizedKey);
    if (found && r[found] !== undefined && r[found] !== null && r[found] !== '') return r[found];
  }
  return null;
};
const text = (v: unknown) => v == null ? '' : String(v).trim();
export const amount = (v: unknown) => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '').replace(/\s/g, '').replace(/[₫đ]/gi, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  const n = Number(s); return Number.isFinite(n) ? n : 0;
};
export function dateIso(v: unknown): string | null {
  const s = text(v); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const vi = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/); if (vi) return `${vi[3]}-${vi[2].padStart(2, '0')}-${vi[1].padStart(2, '0')}`;
  return null;
}
export function portalDate(v: string, end = false) {
  const iso = dateIso(v); if (!iso) throw new GdtPortalError('Ngày đồng bộ không hợp lệ.', 'BAD_DATE');
  const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}T${end ? '23:59:59' : '00:00:00'}`;
}
export function buildPurchaseSearch(from: string, to: string, state?: string | null) {
  const parts = [`tdlap=ge=${portalDate(from)}`, `tdlap=le=${portalDate(to, true)}`];
  if (state) parts.push(`ttxly==${state}`);
  return parts.join(';');
}
export function mapGdtHeader(row: Record<string, unknown>): GdtInvoiceHeader {
  const sellerTax = text(pick(row, 'nbmst', 'sellerTax', 'sellerTaxCode', 'mstNguoiBan'));
  const series = text(pick(row, 'khhdon', 'series', 'invoiceSeries', 'kyHieuHoaDon'));
  const invoiceNo = text(pick(row, 'shdon', 'invoiceNo', 'invoiceNumber', 'soHoaDon'));
  if (!sellerTax || !series || !invoiceNo) throw new GdtPortalError('Thiếu MST người bán, ký hiệu hoặc số hóa đơn trong danh sách CQT.', 'MISSING_IDENTITY');
  return {
    sellerTax,
    sellerName: text(pick(row, 'nbten', 'sellerName', 'tenNguoiBan', 'tenNban')) || null,
    buyerTax: text(pick(row, 'nmmst', 'buyerTax', 'buyerTaxCode', 'mstNguoiMua')) || null,
    series,
    invoiceNo,
    gdtTemplateNo: text(pick(row, 'khmshdon', 'templateNo', 'invoiceTemplate')) || null,
    issuedAt: dateIso(pick(row, 'tdlap', 'issuedAt', 'invoiceDate', 'ngayLap')),
    subtotal: amount(pick(row, 'tgtcthue', 'subtotal', 'totalBeforeTax')),
    vat: amount(pick(row, 'tgtthue', 'vat', 'totalVat')),
    total: amount(pick(row, 'tgtttbso', 'total', 'totalPayment')),
    summary: text(pick(row, 'tenHang', 'summary', 'description')) || null,
    gdtInvoiceStatus: pick(row, 'tthai', 'invoiceStatus', 'status') == null ? null : text(pick(row, 'tthai', 'invoiceStatus', 'status')),
    gdtProcessStatus: pick(row, 'ttxly', 'processStatus', 'processingStatus') == null ? null : text(pick(row, 'ttxly', 'processStatus', 'processingStatus')),
  };
}
function parseGdtVatRate(line: Record<string, unknown>): number {
  const ltsuat = text(pick(line, 'ltsuat'));
  if (ltsuat) {
    const m = ltsuat.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (m) return Number(m[1].replace(',', '.')) || 0;
    const n = Number(ltsuat.replace('%', '').replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n > 0 && n < 1 ? Math.round(n * 10000) / 100 : n;
  }
  const raw = pick(line, 'tsuat', 'vatRate', 'taxRate');
  if (typeof raw === 'string') {
    const m = raw.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (m) return Number(m[1].replace(',', '.')) || 0;
  }
  const v = amount(raw);
  if (v > 0 && v < 1) return Math.round(v * 10000) / 100;
  return v > 0 ? v : 0;
}
export function isBankFxPrincipalInvoice(input: { series?: string | null; sellerTax?: string | null; sellerName?: string | null; vat?: number | string | null; total?: number | string | null; ltsuat?: string | null }): boolean {
  const series = text(input.series).toUpperCase();
  const seller = text(input.sellerName).toUpperCase();
  // Privacy extraction: no fixed taxpayer IDs. Recognition uses generic name/series rules.
  const isBank = /NGÂN HÀNG|BANK|TECHCOMBANK|VIETCOMBANK|VIETINBANK|BIDV|MBBANK|QUÂN ĐỘI|Á CHÂU|ACB|VPBANK|SACOMBANK|TPBANK|HDBANK/i.test(seller);
  if (/TGA$/i.test(series)) return true;
  if (isBank && Number(input.vat ?? 0) === 0 && Number(input.total ?? 0) >= 20_000_000 && (!input.ltsuat || String(input.ltsuat).toUpperCase() === 'KCT')) return true;
  return false;
}

function inferSummaryTableDescription(detail: Record<string, unknown>, line: Record<string, unknown>, rawTotal: number): string {
  const isSummaryTable = Number(detail.hthdon) === 2 || String(detail.ttxly ?? '') === '6';
  if (!isSummaryTable || rawTotal <= 0) return '';
  const series = text(pick(detail, 'khhdon', 'series')).toUpperCase();
  const sellerName = text(pick(detail, 'nbten', 'sellerName'));
  const sellerTax = text(pick(detail, 'nbmst', 'sellerTax'));
  const ltsuat = text(pick(line, 'ltsuat')).toUpperCase();
  const stt = pick(line, 'stt');
  const sttNote = stt != null && String(stt).trim() !== '' ? ` (STT bảng TH: ${stt})` : '';
  if (isBankFxPrincipalInvoice({ series, sellerTax, sellerName, vat: pick(detail, 'tgtthue') as number, total: rawTotal, ltsuat })) {
    return `[Bảng tổng hợp NH - KCT] Doanh số mua/bán ngoại tệ chuyển tiền quốc tế${sttNote} — Tổng tiền gốc chuyển đi, KHÔNG phải phí chuyển tiền/đổi ngoại tệ`;
  }
  if (/NGÂN HÀNG|BANK/i.test(sellerName) || /DGD$|TDD$/i.test(series)) {
    return `[Bảng tổng hợp NH] Phí dịch vụ ngân hàng / chuyển tiền${sttNote}`;
  }
  return `[Bảng tổng hợp CQT] Hàng hóa, dịch vụ theo bảng tổng hợp${sttNote}`;
}

export function mapGdtLines(detail: Record<string, unknown>): GdtInvoiceLine[] {
  const candidate = pick(detail, 'hdhhdvu', 'dshhdvu', 'datas', 'details', 'detail', 'invoice', 'data', 'lines', 'dsHHDVu', 'hhdvu');
  const root = asRecord(candidate);
  const rawLines = Array.isArray(candidate) ? candidate : [root];
  const lineKeys = ['hdhhdvu', 'dshhdvu', 'items', 'lines', 'details', 'dsHHDVu', 'hhdvu'];
  const nested = rawLines.length === 1 ? pick(root, ...lineKeys) : null;
  const items = Array.isArray(nested) ? nested : rawLines;
  return items.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item)).map((line, i) => {
    const derived: GdtDerivedField[] = [];
    const present = (v: unknown) => v != null && String(v).trim() !== '';
    const rawQty = pick(line, 'sluong', 'quantity', 'qty');
    // Giữ 1 vì cột qty NOT NULL, nhưng đánh dấu "suy ra" — CQT không trả số lượng.
    const qty = present(rawQty) ? amount(rawQty) : (derived.push('qty'), 1);
    const rawPrice = pick(line, 'dgia', 'unitPrice', 'price');
    const unitPriceSrc = amount(rawPrice);
    const rawDiscount = pick(line, 'stckhau', 'discount');
    const discount = present(rawDiscount) ? amount(rawDiscount) : null;
    const rawTotalV = pick(line, 'thtien', 'amount', 'lineTotal', 'total');
    const rawTotal = amount(rawTotalV);
    let lineTotal = rawTotal;
    if (!present(rawTotalV)) { lineTotal = Math.max(0, Math.round(qty * unitPriceSrc - (discount ?? 0))); if (lineTotal > 0) derived.push('lineTotal'); }
    const vatRate = parseGdtVatRate(line);
    const rawVat = pick(line, 'tthue', 'vatAmount', 'taxAmount', 'tgtthue');
    let vatAmount: number;
    if (present(rawVat)) vatAmount = amount(rawVat);
    else { vatAmount = vatRate > 0 && lineTotal > 0 ? Math.round((lineTotal * vatRate) / 100) : 0; if (vatAmount) derived.push('vatAmount'); }
    const rawDesc = text(pick(line, 'ten', 'thhdvu', 'thang', 'description', 'itemName', 'tenHangHoa'));
    const description = rawDesc || inferSummaryTableDescription(detail, line, lineTotal);
    if (!rawDesc && description) derived.push('description');
    let unitPrice = unitPriceSrc;
    if (!(present(rawPrice) && unitPriceSrc > 0) && qty > 0 && lineTotal > 0) { unitPrice = Math.round((lineTotal / qty) * 100) / 100; derived.push('unitPrice'); }
    return {
      lineNo: Number(pick(line, 'stt', 'lineNo', 'lineNumber')) || i + 1,
      description,
      unit: text(pick(line, 'dvtinh', 'unit', 'unitName')) || null,
      qty, unitPrice, lineTotal, vatRate, vatAmount, discount, derived,
    };
  }).filter((line) => line.description);
}
export function purchasePlans(from: string, to: string) {
  return [
    ...(['5', '6', '7'] as const).map((processStatus) => ({ branch: 'query' as GdtBranch, processStatus, from, to })),
    // HĐ khởi tạo từ máy tính tiền: nhánh sco-query (ttxly=8). `mtt-query` từng có ở đây nhưng executeSync
    // chưa bao giờ chạy nó (đã xác minh) và chưa có phản hồi mẫu chứng minh endpoint tồn tại → bỏ.
    { branch: 'sco-query' as GdtBranch, processStatus: '8', from, to },
  ];
}
