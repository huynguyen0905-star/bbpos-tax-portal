/**
 * Nhập bảng kê hóa đơn BÁN RA do chính Cổng Cơ Quan Thuế xuất (Excel 19 cột, tiêu đề "DANH SÁCH HÓA ĐƠN").
 * Đường 1 CAPTCHA: người dùng tự nhập captcha trên cổng, bấm Xuất excel, rồi tải tệp lên BBPOS.
 * Hàm thuần (không đọc DB). Định dạng giả định theo mẫu 19 cột đã dùng ở cqt-invoice-list-excel.ts; tệp khác mẫu thì báo rõ dòng/cột không đọc được.
 */
import ExcelJS from 'exceljs';
import type { SoldHeader } from './gdt-sold';

export type SoldImportResult = { headers: SoldHeader[]; skipped: string[]; headerRow: number | null; sheet: string | null };
const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
const cellText = (c: ExcelJS.CellValue | undefined): string => {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  if (typeof c === 'object') { const o = c as unknown as Record<string, unknown>; if (typeof o.text === 'string') return o.text.trim(); if (Array.isArray(o.richText)) return (o.richText as Array<{ text: string }>).map((x) => x.text).join('').trim(); if (o.result != null) return String(o.result).trim(); return ''; }
  return String(c).trim();
};
const toNum = (v: string): number => { const s = v.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'); const n = Number(s); return Number.isFinite(n) ? n : 0; };
export function toIsoDate(v: string): string | null {
  const t = v.trim(); let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t); return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
/** Mã trạng thái hóa đơn của CQT từ nhãn tiếng Việt. */
const statusCode = (label: string): string | null => { const n = norm(label); if (!n) return null; if (n.includes('thaythe')) return '2'; if (n.includes('dieuchinh')) return '3'; if (n.includes('moi')) return '1'; return null; };
/** Ký hiệu hóa đơn khởi tạo từ máy tính tiền có chữ M ở vị trí thứ 4 (C26MBB, K26MAA). */
export const isCashRegisterSeries = (series: string) => /^[A-Za-z]\d{2}M/.test(series.trim());

export async function parseSoldListXlsx(bytes: Uint8Array): Promise<SoldImportResult> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer); } catch { throw new Error('Không đọc được tệp Excel (.xlsx).'); }
  const out: SoldImportResult = { headers: [], skipped: [], headerRow: null, sheet: null };
  for (const ws of wb.worksheets) {
    let hr = 0; const col: Record<string, number> = {};
    for (let r = 1; r <= Math.min(ws.rowCount, 25) && !hr; r++) {
      const row = ws.getRow(r); const names: Record<string, number> = {};
      row.eachCell({ includeEmpty: false }, (c, i) => { names[norm(cellText(c.value))] = i; });
      if (names['sohoadon'] && names['kyhieuhoadon']) { hr = r; Object.assign(col, names); }
    }
    if (!hr) continue;
    const find = (...keys: string[]) => { for (const k of keys) { if (col[k]) return col[k]; const f = Object.keys(col).find((x) => x.startsWith(k)); if (f) return col[f]; } return 0; };
    const c = { tpl: find('kyhieumauso'), series: find('kyhieuhoadon'), no: find('sohoadon'), date: find('ngaylap'), sTax: find('mstnguoiban'), bTax: find('mstnguoimua'), bName: find('tennguoimua'), bAddr: find('diachinguoimua'),
      sub: find('tongtienchuathue'), vat: find('tongtienthue'), total: find('tongtienthanhtoan'), cur: find('donvitiente'), rate: find('tygia'), status: find('trangthaihoadon') };
    out.headerRow = hr; out.sheet = ws.name;
    for (let r = hr + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r); const g = (i: number) => (i ? cellText(row.getCell(i).value) : '');
      const series = g(c.series); const no = g(c.no); if (!series && !no) continue;
      if (!series || !no) { out.skipped.push(`Dòng ${r}: thiếu ký hiệu hoặc số hóa đơn.`); continue; }
      const sellerTax = g(c.sTax).replace(/\s/g, ''); if (!sellerTax) { out.skipped.push(`Dòng ${r}: thiếu MST người bán.`); continue; }
      const cleanSeries = /^\d[A-Za-z]/.test(series) ? series.slice(1) : series; const cash = isCashRegisterSeries(cleanSeries);
      out.headers.push({ sellerTax, templateNo: g(c.tpl) || (/^\d/.test(series) ? series[0] : '1'), series: cleanSeries, invoiceNo: no,
        issuedAt: toIsoDate(g(c.date)), buyerTax: g(c.bTax) || null, buyerName: g(c.bName) || null, buyerAddress: g(c.bAddr) || null,
        subtotal: toNum(g(c.sub)), vat: toNum(g(c.vat)), total: toNum(g(c.total)), currency: (g(c.cur) || 'VND').toUpperCase(), exchangeRate: toNum(g(c.rate)) || 1,
        gdtInvoiceStatus: statusCode(g(c.status)), gdtProcessStatus: cash ? '8' : null });
    }
    break;
  }
  if (out.headerRow === null) throw new Error('Không thấy dòng tiêu đề "Ký hiệu hóa đơn" / "Số hóa đơn". Hãy dùng tệp "Xuất excel" từ Cổng Cơ Quan Thuế.');
  return out;
}
