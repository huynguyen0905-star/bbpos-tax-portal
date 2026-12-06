// Synthetic test data only. No live credentials or customer records.
/** Bản thể hiện HTML của CQT: ghép script/CSS/ảnh trong ZIP thành tài liệu tự chứa, chặn tham chiếu ngoài. Dữ liệu tổng hợp. */
import assert from 'node:assert/strict';
import { inlineZipHtml, type ZipEntry } from '../src/input-invoice-artifacts';

let n = 0; const t = (name: string, fn: () => void) => { fn(); n++; console.log('ok -', name); };
const e = (name: string, text: string | Uint8Array): ZipEntry => ({ name, bytes: typeof text === 'string' ? new TextEncoder().encode(text) : text });
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const html = `<html><head><title>HD</title><link rel="stylesheet" href="style.css"><script type="text/javascript" src="details.js"></script><script src="https://attack.example.invalid/x.js"></script>
<style>.a{background:url("bg.jpg")} .b{background:url(bg.jpg)} .c{background:url(../secret.jpg)}</style></head><body><img src="sign.jpg"><img src="missing.png"><img src="https://attack.example.invalid/t.png"></body></html>`;
const entries = [e('invoice.html', html), e('invoice.xml', '<HDon/>'), e('details.js', 'var a="</script><b>";window.ok=1;'), e('style.css', 'body{color:red}'), e('bg.jpg', JPG), e('sign.jpg', JPG)];

t('script, CSS và ảnh tương đối được ghép vào, không còn tham chiếu tương đối', () => {
  const out = inlineZipHtml(entries);
  assert.ok(!/src="details\.js"/.test(out)); assert.ok(out.includes('window.ok=1')); assert.ok(out.includes('body{color:red}'));
  assert.ok(!/url\(\s*"?bg\.jpg/.test(out)); assert.equal((out.match(/data:image\/jpeg;base64,/g) ?? []).length >= 3, true);
});
t('ép nền trắng và chế độ sáng, không lộ nền tối của khung', () => {
  const out = inlineZipHtml(entries);
  assert.ok(out.includes('color-scheme:light')); assert.ok(out.includes('html{background:#fff'));
});
t('chuỗi </script> trong mã không làm kết thúc thẻ sớm', () => {
  const out = inlineZipHtml(entries);
  assert.ok(out.includes('<\\/script><b>'));
});
t('tham chiếu ra ngoài và tệp không có trong ZIP bị bỏ; không thoát thư mục', () => {
  const out = inlineZipHtml(entries);
  assert.ok(!out.includes('attack.example.invalid')); assert.ok(!out.includes('secret.jpg')); assert.ok(!out.includes('missing.png'));
});
t('có CSP chặn mọi tải ngoài và không cho kết nối mạng', () => {
  const out = inlineZipHtml(entries);
  assert.match(out, /Content-Security-Policy[^>]*default-src 'none'/); assert.ok(!/connect-src/.test(out));
});
t('ZIP không có HTML → lỗi rõ', () => { assert.throws(() => inlineZipHtml([e('invoice.xml', '<HDon/>')]), /không có tệp HTML/); });
t('đầu vào không bị sửa (ZIP gốc giữ nguyên bytes)', () => {
  const before = Buffer.from(entries[0].bytes).toString('hex'); inlineZipHtml(entries); assert.equal(Buffer.from(entries[0].bytes).toString('hex'), before);
});
console.log(`\n✅ cqt-html-view: ${n} tests passed`);

