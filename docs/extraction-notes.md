# Ghi chú tách code

## Nguồn và cách chia phạm vi

- Dự án nguồn: `bb-pos`.
- Snapshot code: `5a4770105ed8f00b4858dabaf863461efd774a5d`.
- Bản tách lấy code và unit test liên quan đến cổng CQT. Không chuyển lịch sử Git, danh tính tác giả, cấu hình triển khai hoặc dữ liệu vận hành của repo nguồn.
- Hash của các bản tham khảo được ghi trong `integrations/bbpos/reference-manifest.json`. Chúng dùng đường dẫn tương đối của code nguồn để đối chiếu mà không nhúng địa chỉ repo riêng tư.

Thư viện chạy độc lập giữ tám module trong `src/`. Controller NestJS và UI React được lưu với đuôi `.reference`, vì kéo toàn bộ auth, schema, DB, AI và giao diện chung của BBPOS vào thư viện sẽ làm mất ranh giới tách mã. Các bản tham khảo vẫn giữ import cũ như bản đồ phụ thuộc; chúng không được dùng như entry point của ứng dụng.

## Những thay đổi có chủ đích

| Phần | Thay đổi |
|---|---|
| Cấu trúc | Đưa các module độc lập về `src/`; bổ sung entry point, cấu hình build và bộ test độc lập |
| Dữ liệu test | Thay thông tin nhận dạng, tài khoản/phiên mẫu và số/ký hiệu hóa đơn có hình thức dữ liệu thật bằng fixture giả |
| Nhận diện hóa đơn ngoại tệ ngân hàng | Bỏ danh sách mã số thuế cố định khỏi `isBankFxPrincipalInvoice`; giữ nhận diện theo tên/chuỗi ký hiệu đang có |
| Adapter BBPOS | Bổ sung header `REFERENCE ONLY`; giữ logic và import để tiện nối lại ở ứng dụng chủ |
| Gợi ý CAPTCHA | Giữ dưới dạng tham khảo, không nhập AI service hay credentials; sửa chú thích không được kiểm chứng về điều khoản và thay ví dụ ký tự CAPTCHA |
| UI trạng thái | Đổi câu mặc định vốn ngụ ý máy đã đọc CAPTCHA thành lời nhắc kiểm tra/xác nhận |

Việc bỏ danh sách MST ngân hàng có thể khiến một số hóa đơn chỉ khớp bằng MST ở repo nguồn không còn được đánh dấu bằng nhánh đó. Nếu cần khôi phục, ứng dụng chủ phải cung cấp cấu hình doanh nghiệp phù hợp ngoài repo và bổ sung test giả tương ứng. Không đưa lại danh sách thực vào fixture hay README.

## Nội dung không kèm theo

Không kèm database/backup, XML/PDF/Excel hóa đơn thật, file tải lên, log, ảnh chụp hệ thống, cookie/token/session, `.env`, chứng thư/khóa riêng, cấu hình production, AI service hoặc lịch sử Git cũ. Những chuỗi như `sellerTax`, `buyerName`, `password` và `token` trong kiểu dữ liệu là tên trường của mã nguồn, không phải dữ liệu cá nhân được đóng gói.

Không có migration được tự chạy, không có script deploy BBPOS, không có cron đồng bộ tự kích hoạt. Package không thay đổi repo hay dữ liệu BBPOS gốc.

## Cách đọc kết quả kiểm tra

Build và unit test kiểm tra phần thư viện với dữ liệu giả và HTTP mock. Không suy ra xác thực chữ ký số, độ đầy đủ dữ liệu của portal, khả năng đăng nhập bằng tài khoản thật hoặc khả năng vận hành monolith từ kết quả đó. Các controller và component tham khảo không nằm trong số test của thư viện.

Xem [hướng dẫn tích hợp](integration.md) để biết phần nào chạy được ngay dưới dạng thư viện và phần nào cần adapter của ứng dụng chủ.
