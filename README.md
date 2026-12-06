# BBPOS Tax Portal

Gói TypeScript tách từ phần kết nối Cổng hóa đơn điện tử CQT của BBPOS. Repo chứa
source và test tổng hợp, cùng mã tham chiếu để tích hợp lại vào ứng dụng.

**Đây là thư viện chạy phía server.** Phần core build/test độc lập; các controller
NestJS và component React trong `integrations/` là tài liệu code tham chiếu, không
phải một ứng dụng web/API đã chạy độc lập.

## Bắt đầu

Yêu cầu Node.js 20.19 trở lên và npm. Phiên bản dependency được khóa trong
`package-lock.json`.

```bash
npm ci
npm run build
npm test
npm run privacy:check
node examples/offline-demo.cjs
```

`npm test` dùng dữ liệu tổng hợp và chặn các kết nối mạng từ test. Demo cũng dùng
`fetch` giả, không dùng tài khoản CQT. Tài khoản, mật khẩu và CAPTCHA thật phải do
ứng dụng chủ nhận từ người dùng khi tích hợp.

## Chức năng có trong core

| Module | Nội dung |
| --- | --- |
| `gdt-portal.client` | Lấy CAPTCHA, đăng nhập, giữ token/cookie qua đối tượng session, truy vấn hóa đơn mua/bán, lấy chi tiết, tải XML/ZIP; giới hạn tần suất và xử lý lỗi phiên. |
| `gdt-portal-captcha` | Chuẩn hóa ảnh CAPTCHA, kiểm chữ ký định dạng ảnh và lọc SVG. |
| `gdt-portal.mapping` | Chuẩn hóa header/dòng hàng, ngày, số tiền và kế hoạch truy vấn theo trạng thái. |
| `gdt-sold` | Điều phối hóa đơn bán ra bằng callback lưu dữ liệu, phân trang, cảnh báo thiếu dữ liệu và tiếp tục sau CAPTCHA mới. |
| `accounting-xml` | Đọc cấu trúc hóa đơn XML theo parser hiện có của BBPOS. |
| `input-invoice-artifacts` | Kiểm tra XML/ZIP, đối chiếu định danh, checksum, manifest và ghép nội dung HTML trong ZIP. |
| `cqt-invoice-list-excel` | Xuất bảng danh sách hóa đơn dạng Excel theo layout hiện có. |
| `sold-list-import` | Đọc bảng danh sách hóa đơn bán ra từ Excel. |

Luồng điều phối đầy đủ cho **mua vào**, phân quyền, lưu cấu hình, lưu phiên, audit
và ghi database vẫn nằm trong controller tham chiếu. Hãy dùng
[hướng dẫn tích hợp](docs/integration.md) để nối các phần này với hệ thống chủ.

## Dùng core trong backend

```javascript
const {
  GdtPortalClient,
  captchaDataUrl,
  buildPurchaseSearch,
  mapGdtHeader,
} = require('./dist/index.js');

const client = new GdtPortalClient();

// Gọi từ route đã xác thực của ứng dụng; không tự chạy khi import thư viện.
async function beginLogin() {
  const challenge = await client.startCaptcha();
  return {
    challenge, // Lưu phía server, giới hạn thời gian sống và phạm vi người dùng.
    image: captchaDataUrl(challenge.content),
  };
}

async function loginAndReadPage(challenge, form, from, to) {
  const session = await client.login({
    username: form.username,
    password: form.password,
    captcha: form.captcha,
    key: challenge.key,
    cookies: challenge.cookies,
  });
  const page = await client.queryPage(session, {
    branch: 'query',
    search: buildPurchaseSearch(from, to, '5'),
    direction: 'purchase',
  });
  return {
    invoices: page.datas.map(mapGdtHeader),
    nextState: page.state,
    session: { ...session, cookies: page.cookies },
  };
}
```

Ví dụ trên chỉ đọc một trang của một trạng thái. Muốn đồng bộ đủ phạm vi phải
chạy từng kế hoạch truy vấn, theo `page.state`, cập nhật cookie sau mỗi phản hồi
và xử lý CAPTCHA mới khi cổng yêu cầu. Không trả token/cookie hoặc `challenge`
nội bộ nguyên dạng về trình duyệt; ứng dụng chủ chỉ trả dữ liệu cần hiển thị.

## Bảo vệ dữ liệu trong bản đóng gói

- Không có `.env` thật, tài khoản, mật khẩu, token, cookie hoặc session thật.
- Không có DB/dump/backup, log vận hành, HAR, ảnh chụp màn hình hoặc hóa đơn thật.
- Không có PDF/XML/Excel/ZIP thực tế, chứng thư, khóa riêng hay chữ ký số.
- Fixture test dùng tên, mã định danh và credential giả được đánh dấu rõ ràng.
- Không có lịch sử Git, tác giả commit, email hoặc cấu hình triển khai từ repo gốc.
- `.env.example` chỉ có biến rỗng. Core không tự đọc file môi trường này.
- `npm run privacy:check` kiểm các dấu hiệu phổ biến và chỉ báo vị trí phát hiện;
  công cụ không thể chứng minh mọi nội dung tùy ý trong tương lai đều không có PII.

Các kiểu dữ liệu vẫn có trường tên, MST, địa chỉ và số hóa đơn vì đó là hợp đồng
của connector. **Định nghĩa trường dữ liệu không phải dữ liệu khách hàng thật.**
Khi chạy với tài khoản thật, kết quả trả về có thể chứa dữ liệu nhạy cảm; host
application chịu trách nhiệm phân quyền, mã hóa/lưu phiên và kiểm soát log.

## Phạm vi xác minh và khác biệt

Source được chốt tại commit `5a4770105ed8f00b4858dabaf863461efd774a5d` của dự án
`bb-pos`. Đường dẫn và hash source được ghi trong `docs/source-manifest.json`.

Danh sách mã định danh ngân hàng viết cố định trong mapper gốc được loại bỏ.
Nhận dạng qua tên/ngữ cảnh chung vẫn được giữ; ứng dụng cần rule theo mã định danh
cụ thể phải cung cấp trong cấu hình riêng của chính nó. Test được thay danh tính
mẫu, đường dẫn import và credential giả cho bản độc lập.

Xác minh của gói này chỉ gồm build, test offline và rà soát file/metadata. Không có
lần đăng nhập hoặc đồng bộ CQT thật trong quá trình đóng gói. Các endpoint phụ thuộc
giao diện cổng thuế có thể thay đổi; nguồn hiện có cũng ghi một số luồng chưa được
kiểm chứng với phản hồi thật. Xem chi tiết trong
[ghi chú tách repo](docs/extraction-notes.md).

Parser và kiểm tra cấu trúc **không xác thực chữ ký số**. Bản HTML/PDF do ứng dụng
tự dựng cần được ghi nguồn rõ ràng; không coi đó là PDF gốc do CQT phát hành.

## Đưa lên repo riêng

Gói Git bundle đi kèm có một lịch sử khởi tạo sạch. Có thể clone bằng:

```bash
git clone bbpos-tax-portal.bundle bbpos-tax-portal
cd bbpos-tax-portal
npm ci
npm run verify
```

Nếu dùng ZIP source, giải nén rồi khởi tạo một Git repository mới. Khi cần tạo repo
GitHub từ máy đã đăng nhập GitHub CLI, dùng chế độ public:

```bash
gh repo create bbpos-tax-portal --public --source=. --remote=github --push
```

Tên remote `github` tránh trùng với `origin` đang trỏ tới file bundle sau khi clone.
Không dùng lệnh này để đè lên repo đã tồn tại. Repo nguồn BBPOS không cần thay đổi
để sử dụng gói trích xuất này.

## Quyền sử dụng

Đây là bản tách code theo yêu cầu chủ dự án. Quyền sở hữu gốc được giữ nguyên;
repo không tự cấp giấy phép nguồn mở. `private: true` chặn việc vô tình publish
gói npm; cờ này không quyết định chế độ public/private của repo trên GitHub.
