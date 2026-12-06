/**
 * Xuất danh sách hóa đơn đầu vào đúng mẫu bảng kê CQT (19 cột, dòng tiêu đề "DANH SÁCH HÓA ĐƠN").
 * Hàm thuần: buildCqtListRows không đọc DB; writeCqtListXlsx chỉ tạo buffer.
 * Số hóa đơn được bỏ số 0 đầu như CQT (00025156 → 25156). Chuỗi lưu trong DB không đổi.
 * Trạng thái/kết quả kiểm tra: chỉ điền khi có mã đã biết; mã lạ giữ nguyên, không đoán nhãn.
 */
import ExcelJS from 'exceljs';

export const CQT_LIST_HEADERS = [
  'STT', 'Ký hiệu mẫu số', 'Ký hiệu hóa đơn', 'Số hóa đơn', 'Ngày lập',
  'MST người bán/MST người xuất hàng', 'Tên người bán/Tên người xuất hàng',
  'MST người mua/MST người nhận hàng', 'Tên người mua/Tên người nhận hàng', 'Địa chỉ người mua',
  'Tổng tiền chưa thuế', 'Tổng tiền thuế', 'Tổng tiền chiết khấu thương mại', 'Tổng tiền phí',
  'Tổng tiền thanh toán', 'Đơn vị tiền tệ', 'Tỷ giá', 'Trạng thái hóa đơn', 'Kết quả kiểm tra hóa đơn',
] as const;

export interface CqtListInvoice {
  sellerTax: string; sellerName: string | null; series: string; invoiceNo: string; issuedAt: string | null;
  buyerTax: string | null; buyerName: string | null; buyerAddress?: string | null;
  subtotal: string | number; vat: string | number; total: string | number;
  discountTotal?: string | number | null; feeTotal?: string | number | null;
  currency?: string | null; exchangeRate?: string | number | null;
  gdtInvoiceStatus?: string | null; certStatus?: string | null;
  /** Mẫu số (khmshdon) — nếu thiếu thì lấy từ đầu ký hiệu (1C26TTS → 1). */
  templateNo?: string | null;
}

/** Bỏ số 0 đầu của số hóa đơn kiểu CQT; "0" giữ nguyên. */
export const cqtInvoiceNo = (v: string) => v.trim().replace(/^0+(?=\d)/, '');

/** Tách mẫu số khỏi ký hiệu: "1C26TTS" → {form:"1", symbol:"C26TTS"}; "C26TTS" → {form: templateNo ?? "", symbol:"C26TTS"}. */
export function splitForm(series: string, templateNo?: string | null): { form: string; symbol: string } {
  const s = series.trim();
  const m = s.match(/^(\d{1,2})([A-Za-z]\d{2}[A-Za-z0-9]+)$/);
  if (m) return { form: m[1], symbol: m[2] };
  return { form: (templateNo ?? '').trim(), symbol: s };
}

const money = (v: string | number | null | undefined) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function buildCqtListRows(invoices: CqtListInvoice[]): (string | number | null)[][] {
  return invoices.map((inv, i) => {
    const { form, symbol } = splitForm(inv.series, inv.templateNo);
    return [
      i + 1, form, symbol, cqtInvoiceNo(inv.invoiceNo), inv.issuedAt ? inv.issuedAt.split('-').reverse().join('/') : null,
      inv.sellerTax, inv.sellerName ?? null,
      inv.buyerTax ?? null, inv.buyerName ?? null, inv.buyerAddress ?? null,
      money(inv.subtotal), money(inv.vat), money(inv.discountTotal), money(inv.feeTotal),
      money(inv.total), (inv.currency ?? 'VND').toUpperCase(), inv.exchangeRate == null ? 1 : Number(inv.exchangeRate),
      inv.gdtInvoiceStatus ?? null, inv.certStatus ?? null,
    ];
  });
}

/** Ghi file xlsx: dòng 1 tiêu đề, dòng 2 khoảng ngày, dòng 3 tiêu đề cột, từ dòng 4 là dữ liệu. */
export async function writeCqtListXlsx(invoices: CqtListInvoice[], fromDate: string, toDate: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('sheet');
  ws.addRow(['DANH SÁCH HÓA ĐƠN']);
  ws.addRow([`Từ ngày ${fromDate.split('-').reverse().join('/')} đến ngày ${toDate.split('-').reverse().join('/')}`]);
  ws.addRow([...CQT_LIST_HEADERS]);
  for (const r of buildCqtListRows(invoices)) ws.addRow(r);
  ws.getRow(1).font = { bold: true, size: 14 };
  ws.getRow(3).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Nhãn trạng thái hóa đơn của CQT (tthai). Chỉ gán nhãn cho mã đã thấy trên bảng kê thật (1, 2, 3); mã khác giữ nguyên, không đoán. */
export function cqtStatusLabel(code: string | null | undefined): string | null {
  if (code == null || code === '') return null;
  const known: Record<string, string> = { '1': 'Hóa đơn mới', '2': 'Hóa đơn thay thế', '3': 'Hóa đơn điều chỉnh' };
  return known[code] ?? code;
}
/** Kết quả kiểm tra (ttxly): chưa có bảng mã đã xác minh, nên giữ mã gốc thay vì đoán nhãn. */
export function cqtCheckLabel(code: string | null | undefined): string | null {
  return code == null || code === '' ? null : code;
}
