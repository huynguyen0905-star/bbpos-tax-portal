# Mã tích hợp BBPOS để tham khảo

Các tệp có đuôi `.reference` giữ phần nối giữa cổng CQT và ứng dụng BBPOS. Chúng **không tham gia build, test hay export** của thư viện độc lập. Import của repo nguồn được giữ để chỉ rõ các phụ thuộc cần thay khi tích hợp.

| Nhóm | Nội dung | Cần cung cấp ở ứng dụng chủ |
|---|---|---|
| `backend/gdt-portal.controller.ts.reference` | Cấu hình, phiên, CAPTCHA, đăng nhập, công việc đồng bộ mua vào, API bán ra | NestJS, Zod, auth/RBAC/StepUp, DB/schema, audit, helper nghiệp vụ |
| `backend/input-invoice-artifacts.controller.ts.reference` | Nhận XML/ZIP, tải tệp, bản thể hiện, Excel, metadata/checksum | Kho tệp, DB, quyền truy cập, helper dòng hàng và tra cứu |
| `backend/gdt-captcha-vision.ts.reference` | Gợi ý ký tự CAPTCHA và chuyển SVG sang PNG | Bộ xử lý ảnh và nhà cung cấp AI do ứng dụng chủ cấu hình; không bật trong thư viện |
| `backend/input-invoice-qa.ts.reference` | Cờ rà soát trạng thái và chênh lệch hóa đơn | Chính sách nghiệp vụ của ứng dụng chủ |
| `frontend/` | Nhập CAPTCHA, khoảng ngày, trạng thái/tiến độ, khung HTML | React, CSS tokens, Modal, API và state ở trang cha |

Không kèm schema đầy đủ, migration có thể chạy, cấu hình máy chủ, AI service, dữ liệu tài khoản, phiên đăng nhập hay hóa đơn thật. Các tên cột như `password`, `accessToken`, `buyerTax` là hợp đồng code, không phải giá trị bí mật.

Xem [hướng dẫn tích hợp](../../docs/integration.md) và [ghi chú tách code](../../docs/extraction-notes.md) trước khi chuyển một tệp tham khảo thành mã chạy. `reference-manifest.json` ghi đường dẫn nguồn, blob hash và thay đổi trên từng bản tham khảo, không kèm danh tính tác giả hoặc địa chỉ repo riêng tư.
