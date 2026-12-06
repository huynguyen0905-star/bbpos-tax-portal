# Tích hợp thư viện kết nối CQT

## Phạm vi chạy độc lập

Thư viện TypeScript được tách từ snapshot BBPOS `5a4770105ed8f00b4858dabaf863461efd774a5d`. Entry point `src/index.ts` export các hàm, lớp và kiểu của tám module trong `src/`; bản build là CommonJS kèm khai báo TypeScript. Thư viện dùng trên backend Node.js, không đưa mật khẩu CQT hoặc token phiên xuống trình duyệt.

| Module | Bề mặt chính | Vai trò |
|---|---|---|
| `gdt-portal.client.ts` | `GdtPortalClient`, `GdtPortalError`, `GdtPortalSessionExpired` | HTTP, CAPTCHA, đăng nhập, truy vấn trang mua/bán, chi tiết và tải XML/ZIP |
| `gdt-portal.mapping.ts` | `buildPurchaseSearch`, `purchasePlans`, `mapGdtHeader`, `mapGdtLines` | Chuyển truy vấn và dữ liệu hóa đơn mua vào |
| `gdt-portal-captcha.ts` | `captchaDataUrl` | Nhận dạng và chuẩn hóa ảnh CAPTCHA; giới hạn SVG |
| `gdt-sold.ts` | `mapSoldRow`, `mapSoldDetail`, `syncSoldRange`, `SoldSyncDeps` | Mapping và điều phối đồng bộ hóa đơn bán ra qua các callback |
| `accounting-xml.ts` | `parseInputInvoiceXml`, `validateInvoiceMath` | Đọc dữ liệu hóa đơn XML và kiểm tra số học |
| `input-invoice-artifacts.ts` | `checkInvoiceXml`, `safeUnzip`, `identityStatus`, `inlineZipHtml`, `sha256` | Kiểm cấu trúc, định danh, ZIP và bản thể hiện HTML |
| `cqt-invoice-list-excel.ts` | `buildCqtListRows`, `writeCqtListXlsx` | Xuất danh sách theo cấu trúc bảng kê đã có trong BBPOS |
| `sold-list-import.ts` | `parseSoldListXlsx` | Đọc danh sách hóa đơn bán ra từ Excel |

Package không khởi động HTTP server, không có database, không tự lưu tài khoản và không chạy lịch đồng bộ. Cách bố trí này cho phép ứng dụng chủ chọn cách xác thực, lưu trữ và triển khai phù hợp.

## Phiên đăng nhập và CAPTCHA

Luồng tích hợp backend:

1. Gọi `client.startCaptcha()` và dùng `captchaDataUrl(challenge.content)` để chuẩn hóa ảnh trước khi đưa cho UI.
2. Giữ `challenge.key` và cookie ở backend; gắn chúng với người dùng/tenant và một mã challenge tạm của ứng dụng.
3. Nhận ký tự CAPTCHA do người dùng xác nhận, rồi gọi `client.login({ username, password, captcha, key, cookies })`.
4. Giữ `{ token, cookies }` trong kho phiên của backend. Sau mỗi lệnh trả cookie mới, cập nhật phiên đang dùng trước yêu cầu kế tiếp.
5. Khi nhận `GdtPortalSessionExpired`, ngừng lượt chạy và yêu cầu đăng nhập lại. Xóa challenge đã sử dụng; tránh tự lặp đăng nhập bằng mật khẩu hay CAPTCHA cũ.

Các tệp controller tham khảo sử dụng challenge có thời hạn, khóa khi tạo lượt đồng bộ và xóa phiên khi đăng xuất. Đây là phần phụ thuộc DB của BBPOS; ứng dụng chủ phải triển khai hoặc thay thế. Định danh phiên `'main'` trong tham khảo là thiết kế một cấu hình của BBPOS, không phải cách phân tách tenant cho sản phẩm nhiều doanh nghiệp.

Không log username/password, `Authorization`, cookie, `ckey`/`cvalue`, toàn bộ response hóa đơn hoặc XML. Thông báo lỗi từ portal và kết quả đối chiếu XML có thể chứa dữ liệu nghiệp vụ; che hoặc loại chúng ở ranh giới logging. Nếu cần lưu credentials/phiên, phải cung cấp cơ chế mã hóa và quản lý khóa ngoài repo; việc có tên trường `password` trong adapter không chứng minh một kho DB mới đã được mã hóa.

`gdt-captcha-vision.ts.reference` chỉ giữ cách kết nối gợi ý CAPTCHA cũ để đọc hiểu. Thư viện không import `sharp` hoặc AI service, không có key AI và không tự gửi ảnh tới nhà cung cấp. Ứng dụng chủ có thể giữ luồng nhập tay. Nếu bổ sung gợi ý, người dùng vẫn cần xem và xác nhận kết quả; không coi chú thích trong code là xác nhận điều khoản dịch vụ.

## Đồng bộ mua vào

`GdtPortalClient.queryPage()` đọc một trang. `purchasePlans()` và `buildPurchaseSearch()` tạo kế hoạch/lọc tương ứng với code nguồn. **Bộ điều phối công việc mua vào đầy đủ vẫn nằm trong `gdt-portal.controller.ts.reference`**, vì nó gắn với DB, auth, audit và nghiệp vụ nhập hóa đơn của BBPOS; package chưa export một `syncPurchaseRange()` độc lập.

Khi chuyển phần này sang ứng dụng khác, giữ các hành vi đang có trong controller:

- Xác thực quyền và kiểm tra cấu hình/phiên trước khi bắt đầu; giới hạn khoảng ngày tại API.
- Chia kỳ mua vào thành các đoạn, đọc cursor đến hết, dừng khi cursor lặp hoặc đạt giới hạn. Tham khảo hiện dùng tối đa 31 ngày/lượt, đoạn 5 ngày, 300 trang/chuỗi và 1.000 hóa đơn/lượt. Đây là giới hạn trong code BBPOS, không phải cam kết hạn mức công khai của CQT.
- Ghi nhận tổng nguồn báo và số dòng nhận được; báo trạng thái một phần khi thiếu dữ liệu.
- Đối chiếu MST người mua với tài khoản doanh nghiệp đã được ứng dụng chủ xác nhận.
- Upsert bằng khóa định danh hóa đơn để chạy lại không tạo bản trùng; không ghi đè nội dung XML hoặc dòng hàng đã phân loại.
- Lưu checkpoint, thay đổi cookie và trạng thái thất bại/hết phiên. Đánh giá riêng nhánh hóa đơn máy tính tiền và CAPTCHA cho từng lần truy vấn.

Không lấy chữ `SUCCESS` hay số trang trong code tham khảo làm bằng chứng dữ liệu CQT đã đầy đủ. Ứng dụng chủ cần kiểm tra tổng, cảnh báo từng nhánh và chính sách đối chiếu của mình.

## Đồng bộ bán ra

`syncSoldRange(deps, from, to, resume?)` có sẵn ranh giới callback để chạy ngoài BBPOS. `SoldSyncDeps` nhận client, phiên hiện tại, `save`, `saveSession` và các tùy chọn giới hạn/CAPTCHA. `save` phải thực hiện upsert idempotent; `saveSession` phải cập nhật phiên của đúng tenant. Kiểu `SoldResume` giữ cursor, kích thước trang, số đã nhận và tổng dự kiến để tiếp tục khi cần CAPTCHA mới.

Hàm trả số trang, số nhận/lưu, cảnh báo, trạng thái hết phiên và yêu cầu CAPTCHA. Call site phải trình bày các trạng thái này cho người vận hành; không suy ra một lần trả kết quả là toàn bộ kỳ đã được đồng bộ. Khoảng ngày và quyền truy cập là trách nhiệm API của ứng dụng chủ, như trong controller tham khảo.

## XML, ZIP, HTML và PDF

`exportXml()` trả bytes cùng content type/cookie; ứng dụng phải kiểm định dạng thật, giải ZIP có giới hạn, chọn XML khớp định danh và lưu checksum. `checkInvoiceXml()` phân biệt cấu trúc, khớp/sai định danh và dữ liệu không đầy đủ. Parse XML hoặc kiểm checksum **không xác thực mật mã chữ ký số**.

`inlineZipHtml()` dựng tài liệu HTML từ các tệp trong ZIP. HTML vẫn là nội dung chưa tin cậy. Tham khảo backend đặt CSP giới hạn nguồn; UI dùng iframe có `sandbox="allow-scripts"` và không thêm `allow-same-origin`. Khi đưa sang ứng dụng mới cần giữ ranh giới iframe và CSP tương ứng, không ghép HTML hóa đơn trực tiếp vào DOM chính.

Nguồn tệp được phân biệt bằng `GDT`, `SELLER`, `PROVIDER`, `BBPOS`. Code không có adapter tự động lấy PDF gốc từ mọi nhà phát hành; danh sách `SELLER_PDF_ADAPTERS` trong tham khảo đang rỗng. Bản dựng từ XML/HTML không được tự gắn nhãn là PDF gốc của người bán. Code nguồn cũng đánh dấu endpoint tải XML và một số luồng bán ra chưa có bằng chứng kiểm với CQT thật trong repo; bộ test mock của gói này không thay thế kiểm tích hợp đó.

## Lưu trữ và API chủ

Ứng dụng chủ cần cung cấp những phần sau trước khi vận hành:

| Trách nhiệm | Yêu cầu khi ghép vào hệ thống |
|---|---|
| Auth, RBAC, tenant | Bảo vệ từng route và đối chiếu quyền trên hóa đơn/tệp, không dựa riêng UUID |
| Credentials và phiên | Secret store hoặc cột được mã hóa; khóa cấu hình ngoài repo; TTL, đăng xuất và cô lập tenant |
| Invoice repository | Khóa chống trùng, transaction, checkpoint và phân biệt mua vào/bán ra |
| Artifact store | Lưu bytes ngoài source/DB, lưu metadata và checksum, kiểm quyền khi tải; backup dữ liệu bền vững |
| Logging/audit | Ghi thao tác, trạng thái và mã lỗi cần thiết; không ghi payload nhận dạng hoặc secrets |
| UI | Gọi API backend, quản lý chờ CAPTCHA/hết phiên/kết quả một phần; không chứa credentials CQT |

Controller artifact tham khảo vẫn có nhánh tương thích cũ `input_invoices.xml` và helper lưu trữ của BBPOS. Không copy nhánh đó để tạo thiết kế DB mới chứa tệp/base64. Khi đưa trở lại BBPOS, dùng helper kho tệp và quy trình migration/triển khai hiện hành của dự án; tách package này không tự thay đổi hệ thống đang chạy.

## Giới hạn xác minh

Các tên module, phương thức, callback, giới hạn và hành vi mô tả ở đây được đối chiếu với source trong snapshot và các bản tham khảo kèm theo. Chỉ `src/` và unit test của gói độc lập nằm trong phạm vi build/test. NestJS controllers, React UI, DB, secret store, lưu tệp và đăng nhập CQT thật chưa được chạy trong gói này.
