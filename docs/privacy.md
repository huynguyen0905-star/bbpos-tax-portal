# Rà soát nội dung bản đóng gói

Ngày thực hiện: 06/12/2026. Đối tượng rà soát là source tách riêng, test, ví dụ,
tài liệu, manifest và metadata của Git mới; không truy cập database hay tài khoản CQT.

## Đã loại khỏi phạm vi

Không sao chép `.env` thật, account/key/token/cookie/session thật, chứng thư hoặc
khóa riêng, database/seed/dump/backup, log, HAR, ảnh chụp, ảnh CAPTCHA đã sử dụng,
file tải lên hay PDF/XML/Excel/ZIP hóa đơn thực tế. Không sao chép lịch sử `.git`,
cấu hình remote, email/tên tác giả hoặc các báo cáo audit của repo nguồn.

Tám module thư viện được chọn theo danh sách tường minh, không sao chép toàn bộ
thư mục BBPOS. Các controller/component được giữ để tham khảo có đuôi `.reference`
và đã được đọc riêng. Source gốc chỉ được đọc, không sửa hoặc đẩy commit lên BBPOS.

## Thay thế nội dung nhận dạng

- Bỏ danh sách mã định danh ngân hàng viết cố định trong mapper.
- Thay 15 định danh thuế trong test bằng các chuỗi tổng hợp bắt đầu bằng tám số 0.
- Thay tên, địa chỉ, credential, một số số/ký hiệu hóa đơn và số tiền đặc thù trong
  fixture bằng dữ liệu giả, giữ quan hệ kiểm thử cần thiết.
- Dùng `fake-*` cho tài khoản/token/cookie ví dụ. Không có credential hoạt động.
- Loại một thông báo deprecated chứa địa chỉ email bên thứ ba khỏi metadata
  lockfile. Không thay đổi version, URL tarball hoặc integrity của dependencies.

## Phương pháp

Rà soát cả tên file lẫn nội dung bằng pattern cho private key, token, JWT,
credential trong URL, literal credential, email, đường dẫn máy cá nhân và dãy số
có hình thức số điện thoại/MST. Sau đó đọc ngữ cảnh của các điểm khớp và các tệp
tham chiếu, kiểm tra fixture và metadata. Kết quả chi tiết của lần build/test nằm
trong `verification.json`.

Git mới dùng tên `BBPOS Package` và email giữ chỗ `package@example.invalid`;
không mang tác giả hay commit cha từ repo nguồn. ZIP source được tạo từ danh sách
file của commit sạch; Git bundle chỉ chứa lịch sử mới này. Dependencies cài đặt,
output build/test, cấu hình Git local và file scratch không nằm trong ZIP.

## Giới hạn

Không phát hiện dữ liệu cá nhân hoặc credential thật trong các file bàn giao theo
phạm vi kiểm tra trên. Đây là kiểm tra tĩnh và đọc code, không phải chứng nhận rằng
mọi nội dung có thể thêm vào repo sau này đều vô danh. `npm run privacy:check`
là cổng kiểm tra hỗ trợ; vẫn cần xem lại thay đổi trước khi commit/chia sẻ.

Khi host application sử dụng tài khoản CQT thật, dữ liệu nhận về có thể chứa thông
tin doanh nghiệp/cá nhân. Những dữ liệu runtime đó cần được giữ ngoài repository
và không nằm trong bản bàn giao hiện tại.
