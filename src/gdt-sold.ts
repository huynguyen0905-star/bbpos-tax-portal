/**
 * Đồng bộ danh sách hóa đơn BÁN RA từ Cổng CQT (đường dẫn `/invoices/sold`, CHƯA kiểm với phiên CQT thật — chỉ có test bằng phản hồi giả).
 * Hàm thuần theo phụ thuộc truyền vào: không đọc DB, không vượt CAPTCHA (nhánh sco-query chỉ chạy khi người dùng đã nhập captcha).
 */
import { GdtPortalClient, GdtPortalError, type GdtBranch, type GdtSession } from './gdt-portal.client';
import { amount, buildPurchaseSearch, mapGdtHeader, purchasePlans } from './gdt-portal.mapping';

export type SoldHeader = {
  sellerTax: string; templateNo: string; series: string; invoiceNo: string; issuedAt: string | null;
  buyerTax: string | null; buyerName: string | null; buyerAddress: string | null;
  subtotal: number; vat: number; total: number; currency: string; exchangeRate: number;
  gdtInvoiceStatus: string | null; gdtProcessStatus: string | null;
};
const str = (v: unknown) => (v == null ? '' : String(v).trim());
const first = (r: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) { const v = str(r[k]); if (v) return v; } return ''; };

/** Dòng danh sách CQT → hóa đơn bán ra. Số hóa đơn giữ nguyên chuỗi CQT trả; thiếu khóa thì ném lỗi MISSING_IDENTITY. */
export function mapSoldRow(row: Record<string, unknown>): SoldHeader {
  const h = mapGdtHeader(row);
  const rate = Number(first(row, 'tgia', 'exchangeRate')) || 1;
  return {
    sellerTax: h.sellerTax, templateNo: h.gdtTemplateNo ?? '', series: h.series, invoiceNo: h.invoiceNo, issuedAt: h.issuedAt,
    buyerTax: h.buyerTax, buyerName: first(row, 'nmten', 'buyerName', 'tenNguoiMua') || null, buyerAddress: first(row, 'nmdchi', 'buyerAddress', 'diaChiNguoiMua') || null,
    subtotal: h.subtotal, vat: h.vat, total: h.total, currency: (first(row, 'dvtte', 'currency') || 'VND').toUpperCase(), exchangeRate: rate,
    gdtInvoiceStatus: h.gdtInvoiceStatus, gdtProcessStatus: h.gdtProcessStatus,
  };
}
void amount;

export type SoldSyncResult = { pages: number; found: number; saved: number; warnings: string[]; sessionExpired: boolean; captchaRequired: boolean; byType: { regular: number; cashRegister: number };
  /** Có khi chuỗi máy tính tiền dừng giữa chừng vì mỗi CAPTCHA chỉ dùng được cho MỘT trang: gửi lại cùng giá trị này kèm CAPTCHA mới để kéo tiếp. */
  resume: SoldResume | null; captchaRejected: boolean;
  /** Số CQT báo (cho thanh tiến trình). null = chưa biết. */
  expected: { regular: number | null; cashRegister: number | null } };
export type SoldResume = { cursor: string | null; size: number; found: number; total: number | null };
export type SoldSyncDeps = {
  client: Pick<GdtPortalClient, 'queryPage'>;
  session: GdtSession;
  save: (header: SoldHeader, branch: GdtBranch) => Promise<{ created: boolean }>;
  saveSession?: (session: GdtSession) => Promise<void>;
  captcha?: { ckey: string; cvalue: string } | null;
  maxPages?: number;
  /** Kích cỡ trang xin thử cho nhánh máy tính tiền (mặc định 200); cổng từ chối thì tự lùi về 50. */
  scoTrySize?: number;
};
/** Thang kích cỡ trang xin thử cho nhánh máy tính tiền: cổng từ chối (HTTP 400) thì thử cỡ nhỏ hơn với CÙNG captcha (lần từ chối không tiêu captcha). */
const SCO_SIZE_LADDER = [500, 200, 100, 50];
const SCO_TRY_SIZE = SCO_SIZE_LADDER[0];

/**
 * Kéo hóa đơn bán ra trong [from, to] (nên ≤ 1 tháng), TỪNG LOẠI RIÊNG như luồng mua vào (purchasePlans):
 * hóa đơn thường = nhánh `query` theo mã xử lý 5, 6, 7; hóa đơn máy tính tiền = nhánh `sco-query` mã 8 (cần captcha).
 * Mỗi CAPTCHA của sco-query chỉ dùng được cho MỘT yêu cầu (dùng lại bị cổng trả 401). Nên CAPTCHA chỉ đi kèm yêu cầu sco-query
 * đầu tiên; trang sau mà cổng đòi lại thì dừng và trả `resume` để người dùng nhập CAPTCHA mới và kéo tiếp từ đúng con trỏ.
 * Mỗi chuỗi so số CQT báo (`total`) với số kéo được và cảnh báo nếu thiếu. Lỗi từng dòng không dừng cả lượt.
 */
export async function syncSoldRange(deps: SoldSyncDeps, from: string, to: string, resume?: SoldResume | null): Promise<SoldSyncResult> {
  const out: SoldSyncResult = { pages: 0, found: 0, saved: 0, warnings: [], sessionExpired: false, captchaRequired: false, byType: { regular: 0, cashRegister: 0 }, resume: null, captchaRejected: false, expected: { regular: null, cashRegister: resume?.total ?? null } };
  const maxPages = deps.maxPages ?? 40;
  let session = deps.session;
  let captchaLeft = deps.captcha ?? null;
  const plans = purchasePlans(from, to).filter((p) => (resume ? p.branch === 'sco-query' : p.branch === 'query' || deps.captcha));
  if (!deps.captcha) out.warnings.push('Chưa nhập CAPTCHA nên chưa kéo hóa đơn bán ra máy tính tiền (sco-query).');
  for (const plan of plans) {
    const label = `${plan.branch} ttxly=${plan.processStatus}`; const isSco = plan.branch === 'sco-query';
    let cursor: string | null = isSco && resume ? resume.cursor : null; let size = isSco ? (resume?.size ?? deps.scoTrySize ?? SCO_TRY_SIZE) : 50;
    const seen = new Set<string>(); let pages = 0; let chainFound = isSco && resume ? resume.found : 0; let expected: number | null = isSco && resume ? resume.total : null;
    for (;;) {
      if (pages >= maxPages) { out.warnings.push(`${label}: đạt giới hạn ${maxPages} trang; chia kỳ nhỏ hơn.`); break; }
      const cap = isSco ? captchaLeft : null;
      let page;
      try {
        page = await deps.client.queryPage(session, { branch: plan.branch, search: buildPurchaseSearch(from, to, plan.processStatus), state: cursor, size, allowLargeSize: isSco, direction: 'sold', captcha: cap });
        if (cap) captchaLeft = null;
      } catch (e) {
        if (isSco && cap && e instanceof GdtPortalError && e.code === 'PORTAL_HTTP' && size > 50) { const next = SCO_SIZE_LADDER.find((x) => x < size) ?? 50; out.warnings.push(`${label}: cổng không nhận trang ${size} (${e.message.slice(0, 120)}); thử ${next} hóa đơn mỗi trang.`); size = next; continue; }
        if (e instanceof GdtPortalError && e.code === 'SESSION_EXPIRED') {
          // 401/403 KÈM captcha: cổng từ chối captcha (sai, hết hạn hoặc đã dùng), không chắc là hết phiên.
          if (isSco && cap) { captchaLeft = null; out.captchaRejected = true; out.resume = { cursor, size, found: chainFound, total: expected }; out.warnings.push(`${label}: cổng từ chối CAPTCHA (sai, hết hạn hoặc đã dùng). Nhập CAPTCHA mới; nếu vẫn bị từ chối thì đăng nhập lại.`); break; }
          out.sessionExpired = true; out.warnings.push('Phiên CQT hết hạn; đăng nhập lại.'); return out;
        }
        if (e instanceof GdtPortalError && e.code === 'CAPTCHA_REQUIRED') {
          out.captchaRequired = true;
          if (isSco && (pages > 0 || resume)) { out.resume = { cursor, size, found: chainFound, total: expected }; out.warnings.push(`${label}: đã kéo ${chainFound}${expected ? `/${expected}` : ''}; cần CAPTCHA mới để kéo tiếp.`); }
          else out.warnings.push(`${label}: Cổng CQT yêu cầu CAPTCHA; nhập mã mới rồi thử lại.`);
          break;
        }
        if (e instanceof GdtPortalError && (e.code === 'BRANCH_UNAVAILABLE' || e.code === 'BAD_RESPONSE')) { out.warnings.push(`${label}: ${e.message}`); break; }
        throw e;
      }
      session = { ...session, cookies: page.cookies }; await deps.saveSession?.(session);
      out.pages++; pages++; if (expected === null && page.total !== null) expected = page.total;
      if (page.total !== null && pages === 1) { if (isSco) out.expected.cashRegister = page.total; else out.expected.regular = (out.expected.regular ?? 0) + page.total; }
      for (const row of page.datas) {
        out.found++; chainFound++;
        try {
          const h = mapSoldRow(row); const r = await deps.save(h, plan.branch); if (r.created) out.saved++;
          if (plan.branch === 'sco-query' || h.gdtProcessStatus === '8') out.byType.cashRegister++; else out.byType.regular++;
        } catch (e) { out.warnings.push(`Bỏ qua một dòng không nhận dạng được: ${e instanceof Error ? e.message.slice(0, 120) : 'lỗi'}`); }
      }
      cursor = page.state;
      if (!cursor) { if (expected !== null && expected > chainFound) out.warnings.push(`${label}: CQT báo ${expected} hóa đơn nhưng chỉ kéo được ${chainFound}; chia kỳ nhỏ hơn rồi kéo lại.`); break; }
      if (seen.has(cursor)) { out.warnings.push(`${label}: cursor lặp lại; dừng để tránh vòng lặp.`); break; }
      seen.add(cursor);
    }
  }
  return out;
}

/** Chi tiết một hóa đơn bán ra từ CQT (đã chuẩn hóa): người bán/mua, mã CQT, tiền. Dòng hàng lấy riêng bằng mapGdtLines. */
export function mapSoldDetail(d: Record<string, unknown>) {
  const t = (k: string) => { const v = d[k]; return typeof v === 'string' && v.trim() ? v.trim() : null; };
  const n = (k: string) => { const v = Number(d[k]); return Number.isFinite(v) ? v : 0; };
  return {
    mccqt: t('mhdon'),
    seller: { name: t('nbten'), tax: t('nbmst'), address: t('nbdchi') },
    buyer: { name: t('nmten'), tax: t('nmmst'), address: t('nmdchi') },
    paymentMethod: t('thtttoan'), currency: t('dvtte'),
    totals: { subtotal: n('tgtcthue'), vat: n('tgtthue'), total: n('tgtttbso') },
  };
}
