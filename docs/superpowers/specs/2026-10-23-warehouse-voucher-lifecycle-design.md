# Thiết kế vòng đời chứng từ kho và kiểm kê

**Ngày:** 2026-10-23
**Trạng thái:** Đã được chấp thuận về thiết kế; chờ người dùng rà soát spec
**Phạm vi:** Chứng từ kho legacy, chuyển kho và kiểm kê trong Apps Script/Google Sheets

## Mục tiêu

Chuẩn hóa việc tạo, duyệt, ghi tồn, sửa sai và truy vết chứng từ kho. Máy chủ là nguồn sự thật cho trạng thái chứng từ, quyền truy cập, số liệu kiểm kê và các phát sinh tồn; giao diện chỉ gửi yêu cầu và trình bày kết quả đã được máy chủ xác nhận.

## Phạm vi

### Bao gồm

- Các phiếu nhập, xuất, chuyển kho, trả hàng và điều chỉnh kho hiện dùng trong luồng kho legacy (PNK/PXK/PCK/PRT và các tên nghiệp vụ tương ứng).
- Vòng đời nháp, gửi duyệt, trả lại có lý do, hủy, ghi tồn và tạo chứng từ đảo.
- Kiểm kê có snapshot tồn hệ thống tại thời điểm bắt đầu; giao dịch kho khác vẫn được phép trong lúc đếm.
- Kiểm tra vai trò, session và phạm vi chi nhánh/kho ở server cho mọi thao tác đọc/ghi liên quan.
- Dữ liệu kiểm toán, idempotency, khóa đồng thời, xử lý lỗi từng phần và đường phục hồi.
- Giữ khả năng xem lịch sử các dòng `WarehouseLog` cũ ở chế độ chỉ đọc.
- Test tự động cho trạng thái, quyền, ghi sổ, retry, phục hồi, kiểm kê và tương thích lịch sử.

### Không bao gồm

- Thay đổi luồng PO/duyệt/nhận hàng hiện có.
- Thay đổi nghiệp vụ `ASSEMBLY`; nghiệp vụ này tiếp tục theo đường xử lý hiện tại.
- Chứng từ bán hàng, kế toán/GL, hóa đơn điện tử, thuế, định khoản hay kết luận tuân thủ.
- Xác lập ngưỡng duyệt theo giá trị/số lượng, định mức ngành, quy định lô/hạn dùng, hoặc chính sách kế toán chưa được xác nhận.
- Backfill/suy diễn header, trạng thái duyệt hoặc người duyệt từ ghi chú lịch sử thiếu cấu trúc.
- Deploy, ghi dữ liệu vào spreadsheet đang dùng thật, hoặc thay đổi cấu hình Apps Script đích.

## Bối cảnh và ràng buộc hiện tại

- Ứng dụng chạy bằng Google Apps Script và Google Sheets.
- `processWarehouseAction_Dyn(token, payload)` hiện ghi trực tiếp các dòng nghiệp vụ vào `WarehouseLog`; chuyển kho ghi cặp `TRANSFER_OUT`/`TRANSFER_IN` dưới script lock. Mã phiếu hiện được tìm trong ghi chú để phát hiện trùng.
- Luồng kiểm kê hiện tính tồn ở server rồi ghi các dòng nhập/xuất điều chỉnh trực tiếp. Chưa có chứng từ kiểm kê bền vững, snapshot ban đầu, bước duyệt, khóa idempotency hay luồng phục hồi chung.
- Các helper trong `purchase_backend.gs` đã xác thực actor từ session và phân giải vai trò/kho được phép. Tái sử dụng helper hiện có; không tin username, role, branch hoặc số tồn do client cung cấp.
- `WarehouseLog` đang được các báo cáo và luồng khác sử dụng. Giữ nguyên ý nghĩa 13 cột hiện hành; metadata mới phải được thêm theo cách tương thích ngược để các reader cũ tiếp tục đọc được.
- Worktree có thay đổi không thuộc phạm vi và các tệp `scratch/` chưa theo dõi. Khi triển khai, chỉ stage đúng tệp của giai đoạn này.

## Kiến trúc

Thêm lớp dịch vụ chứng từ kho trên Sheets, giữ `WarehouseLog` làm sổ phát sinh tồn:

1. **UI kho:** Lưu nháp, gửi duyệt, duyệt/trả lại, hủy, xem trạng thái và lập chứng từ đảo qua API. Chỉ hiện thành công khi API xác nhận.
2. **Dịch vụ chứng từ:** Xác thực session, vai trò, phạm vi kho, phiên bản và chuyển trạng thái; chuẩn hóa payload; điều phối khóa, idempotency, audit và ghi sổ.
3. **Repository Sheets:** Đọc/ghi các bảng chứng từ và kiểm tra schema. Không để tên cột hoặc logic lưu trữ trở thành hợp đồng riêng trong UI.
4. **Sổ kho hiện có:** Nhận các dòng phát sinh đã xác thực, có liên kết chứng từ và thao tác ghi. Các reader hiện tại tiếp tục dùng các cột cũ.

### Bảng dữ liệu

Tạo các sheet có header tường minh và phiên bản schema:

- `WarehouseVouchers`: ID nội bộ, mã hiển thị, loại, kho nguồn/đích, ngày nghiệp vụ, đối tác/lý do, trạng thái, phiên bản, người tạo/thời điểm, người duyệt/thời điểm, mã thao tác ghi, số dòng kỳ vọng, chứng từ gốc nếu là phiếu đảo và thông tin lỗi phục hồi không chứa bí mật.
- `WarehouseVoucherLines`: ID chứng từ/dòng, mã hàng, tên/đơn vị được chụp tại thời điểm lập, số lượng yêu cầu; riêng dòng kiểm kê lưu snapshot, số đếm thực tế và chênh lệch đã tính ở server.
- `WarehouseVoucherOperations`: ID thao tác, actor, idempotency key, loại thao tác, hash payload đã chuẩn hóa, ID chứng từ, danh sách ID dòng ledger kỳ vọng khi ghi tồn, trạng thái/kết quả và thời điểm. Cặp actor/key là duy nhất; không lưu token phiên.
- `WarehouseVoucherAudit`: ID sự kiện, ID chứng từ, actor, kho liên quan, hành động, trạng thái trước/sau, thời điểm, lý do và thông tin thay đổi không nhạy cảm. Nhật ký chỉ được thêm, không sửa/xóa.
- `WarehouseLog`: giữ nguyên 13 cột hiện dùng; bổ sung các cột metadata cuối bảng nếu cần để lưu `voucherId`, `operationId` và ID dòng ledger. Không đổi thứ tự hay ý nghĩa các cột cũ.

Mã chứng từ hiển thị không thay thế ID nội bộ hay idempotency key. Mỗi mutation nhận key riêng; cùng actor/key và cùng payload đã chuẩn hóa phải trả lại kết quả đã ghi, không tạo thêm dòng. Cùng actor/key với loại thao tác hoặc payload khác phải bị từ chối. Tất cả cập nhật trạng thái yêu cầu version kỳ vọng và kiểm tra version bên trong script lock.

## Quy tắc trạng thái

Các trạng thái được lưu:

- `DRAFT`: người có quyền lập được lưu/sửa; phiếu thường có thể ghi thẳng từ đây.
- `PENDING_APPROVAL`: phiếu nhạy cảm đã gửi duyệt, không được sửa cho đến khi được trả lại.
- `RETURNED`: người duyệt trả phiếu về với lý do bắt buộc; người lập được sửa và gửi lại.
- `POSTING`: server đã lưu ý định ghi cùng thao tác idempotency và đang ghi ledger.
- `POSTED`: mọi dòng ledger kỳ vọng đã được đối soát; chứng từ bất biến.
- `CANCELLED`: phiếu chưa ghi tồn đã được hủy; giữ lại bản ghi và audit.
- `RECOVERY_REQUIRED`: không thể xác định hoàn tất an toàn sau lỗi; không cho tạo thao tác mới thay thế hoặc báo thành công giả.

Chuyển trạng thái:

- Phiếu thường (nhập, xuất, trả hàng): `DRAFT → POSTING → POSTED` khi người dùng chọn ghi ngay; có thể lưu ở `DRAFT`.
- Chuyển kho, điều chỉnh và kiểm kê: `DRAFT → PENDING_APPROVAL → POSTING → POSTED`. Thao tác duyệt sẽ đồng thời bắt đầu ghi tồn; không có trạng thái duyệt rời rạc nhưng chưa ghi.
- Người duyệt có thể chuyển `PENDING_APPROVAL → RETURNED`, bắt buộc ghi lý do. Người lập có thể sửa, rồi gửi lại.
- Phiếu `DRAFT`, `PENDING_APPROVAL` hoặc `RETURNED` có thể bị hủy bởi người lập hoặc người quản lý có quyền tại kho liên quan. Phiếu đã ghi tồn không thể sửa/xóa/hủy trực tiếp.
- Sửa sai phiếu đã `POSTED` bằng chứng từ đảo liên kết ID phiếu gốc, chứa các phát sinh ngược với phiếu gốc; chính sách duyệt áp dụng ít nhất bằng loại phiếu gốc. Phiếu gốc và các dòng ledger được giữ nguyên.
- Phiếu kiểm kê không có chênh lệch vẫn được lưu và ghi nhận là `POSTED` với audit, dù không tạo dòng điều chỉnh trong `WarehouseLog`.

## Phê duyệt và phân quyền

- Mọi endpoint xác thực session ở server, đọc lại role/account/store assignment hiện thời và kiểm tra phạm vi cho từng kho. Từ chối mặc định nếu session, user, role, assignment hoặc schema không thể xác thực.
- Vai trò được quyền duyệt là các vai trò quản lý đã được helper hiện tại cho phép. Không thêm vai trò hoặc ngoại lệ dựa trên username.
- Người lập không được tự duyệt phiếu chuyển kho, điều chỉnh hoặc kiểm kê. Người duyệt phải là actor khác, có vai trò quản lý và quyền trên kho liên quan.
- Người lập chuyển kho phải có quyền tại cả kho nguồn lẫn kho đích. Người duyệt chuyển kho cũng phải có phạm vi được phép ở cả hai kho.
- Máy chủ tự xác định actor, kho, tồn snapshot, chênh lệch và các dòng ledger. Các trường do client gửi chỉ là dữ liệu yêu cầu, không phải bằng chứng quyền hay số tồn.
- Đọc danh sách/lịch sử cũng lọc theo phạm vi kho; client không thể lấy lịch sử chi nhánh khác bằng cách đổi tham số.

## Ghi tồn, chuyển kho và kiểm kê

### Ghi tồn và retry

1. Xác thực, chuẩn hóa và kiểm tra toàn bộ header/dòng/quyền trước khi đổi trạng thái.
2. Dưới `LockService`, kiểm tra version/trạng thái và ghi operation record idempotency cùng ý định `POSTING`, danh sách dòng kỳ vọng và dấu vết audit.
3. Ghi các dòng vào `WarehouseLog`, mỗi dòng mang cùng ID chứng từ, ID thao tác và ID dòng ledger ổn định.
4. Đọc đối chiếu các dòng mang ID thao tác. Chỉ chuyển sang `POSTED` khi tập dòng khớp đầy đủ với các dòng kỳ vọng.
5. Nếu lỗi, lưu lỗi an toàn và đặt `RECOVERY_REQUIRED` khi kết quả ghi chưa thể xác định. Retry cùng key phải đối chiếu marker hiện có và chỉ hoàn tất dòng còn thiếu; không được ghi trùng.

Không có bước nào trả success trước khi xác nhận đối soát. Nếu dữ liệu ledger bị thiếu, thừa hoặc mâu thuẫn, dừng retry tự động và yêu cầu actor quản trị có quyền thực hiện phục hồi rõ ràng, có audit.

### Chuyển kho

- Mỗi dòng chuyển tạo cặp `TRANSFER_OUT` và `TRANSFER_IN` có chung voucher ID, operation ID và line ID nguồn; kho nguồn/đích khác nhau và đều được phân quyền ở server.
- Toàn bộ cặp dòng được coi là một kết quả nghiệp vụ. Chỉ `POSTED` khi cả hai vế của mọi dòng đã đối soát; lỗi một vế chuyển sang phục hồi, không báo hoàn tất chuyển kho.

### Kiểm kê

- Bắt đầu kiểm kê tạo server-side snapshot cho kho và các mặt hàng được kiểm; client không được gửi `calculatedQty` để làm căn cứ.
- Giao dịch kho vẫn tiếp tục trong khi đếm. Mỗi dòng lưu `snapshotQty`, `actualQty` và chênh lệch do server tính.
- Khi ghi, áp dụng chênh lệch `(actualQty - snapshotQty)` lên tồn hiện tại, không thay tồn hiện tại bằng số đếm cũ. Cách này giữ lại các phát sinh ledger sau snapshot.
- Từ chối mã hàng trùng/không hợp lệ, số lượng âm/không hữu hạn, mặt hàng không thuộc kho và payload vượt giới hạn hiện có. Không tự làm tròn hoặc suy đoán đơn vị/giá trị kế toán.
- Tạo phiếu kiểm kê từ lúc bắt đầu để snapshot và số đếm có trạng thái/version/audit riêng; gửi duyệt là bước cần thiết trước ghi tồn.

## Tương thích dữ liệu và UI

- Các chứng từ được tạo trước khi bật tính năng tiếp tục hiển thị từ reader lịch sử hiện tại như bản ghi chỉ đọc. Không tự nhóm các dòng theo ghi chú hoặc tạo thông tin header/người duyệt giả.
- Các chứng từ mới đọc từ bảng chứng từ; UI đánh dấu rõ trạng thái lịch sử legacy chỉ đọc và trạng thái của chứng từ mới. Reader legacy chỉ lấy dòng `WarehouseLog` không có `voucherId`, để tránh hiển thị lặp các dòng đã đại diện bởi chứng từ mới.
- Các caller của `processWarehouseAction_Dyn`, `handleWarehouseTransaction`, `performStockAdjustment` và `saveStockTakeResult` được chuyển sang dịch vụ vòng đời mới cho các loại thuộc phạm vi. Các đường ghi trực tiếp cũ không được phép bypass duyệt/trạng thái; trả lỗi tương thích rõ ràng hoặc chuyển tiếp vào API mới. `ASSEMBLY` tiếp tục dùng đường xử lý hiện tại.
- UI phải khôi phục trạng thái loading khi thành công/lỗi; hiển thị rõ từ chối quyền, trùng yêu cầu, xung đột version, chuyển trạng thái không hợp lệ và yêu cầu phục hồi. Không âm thầm fallback sang localStorage hoặc báo thành công giả trong deployed mode.
- Mẫu in hiện tại không được thêm/sửa tuyên bố về VAS, hóa đơn, thuế hoặc căn cứ pháp lý. Chuẩn hóa biểu mẫu là công việc riêng sau khi chế độ kế toán và quy định áp dụng được xác nhận.

## Kiểm thử và xác nhận

Test server với mock Sheets/Lock/session và test UI phù hợp với pattern hiện có. Không dùng spreadsheet thật.

Các trường hợp bắt buộc:

- Session hết hạn/không hợp lệ, user bị khóa, role không đủ, kho không thuộc phạm vi; cross-branch transfer thiếu quyền một trong hai kho; đọc lịch sử chi nhánh khác bị lọc.
- Tự duyệt bị từ chối; manager có quyền duyệt thành công; trả lại không có lý do bị từ chối; phiếu trả lại sửa/gửi duyệt lại được.
- Mọi chuyển trạng thái hợp lệ và không hợp lệ; optimistic version conflict; hủy trước ghi tồn; cấm sửa/hủy phiếu đã ghi; phiếu đảo liên kết đúng và tuân thủ duyệt.
- Nhập/xuất/trả hàng ghi đúng một lần; replay cùng key không đổi số tồn; cùng key với payload khác bị từ chối.
- Chuyển kho ghi cân bằng cả hai vế; lỗi giữa chừng không thành công giả; retry/recovery không nhân đôi và chỉ `POSTED` khi đủ cặp.
- Kiểm kê tự chụp tồn server-side; giao dịch sau snapshot được giữ lại khi áp dụng variance; không chênh lệch vẫn có chứng từ/audit.
- Bản ghi lịch sử cũ chỉ đọc; các reader sử dụng 13 cột `WarehouseLog` hiện hữu không bị đổi nghĩa; `ASSEMBLY` giữ nguyên đường xử lý.

Chạy test mới và bộ test Node hiện có, kiểm tra cú pháp/HTML theo các script sẵn có và kiểm tra whitespace trên diff được stage. Không deploy và không sửa spreadsheet thật.

## Trình tự triển khai sau khi spec được người dùng duyệt

1. Xác nhận lại API/helper/sheet schema hiện tại và test harness; không stage các thay đổi worktree có sẵn ngoài phạm vi.
2. Thêm repository/schema và logic trạng thái/idempotency/audit/recovery cho chứng từ kho; giữ API legacy tương thích trong lúc chuyển UI.
3. Chuyển UI kho và kiểm kê sang API vòng đời mới; giữ lịch sử cũ chỉ đọc và `ASSEMBLY` không đổi.
4. Viết/chạy test tập trung, rà soát diff đã stage, commit riêng các tệp giai đoạn 2. Không deploy hoặc ghi dữ liệu live.

## Quyết định đã xác nhận

- Phạm vi là chứng từ kho legacy, kiểm kê và chuyển kho; không bao gồm PO, bán hàng/kế toán hay `ASSEMBLY`.
- Phiếu thường ghi ngay theo quyền hiện có; chuyển kho, điều chỉnh và kiểm kê cần duyệt.
- Người duyệt được trả phiếu về nháp kèm lý do; người lập không được tự duyệt.
- Phiếu đã ghi tồn chỉ được sửa sai bằng chứng từ đảo liên kết; không sửa/xóa trực tiếp.
- Kiểm kê dùng snapshot lúc bắt đầu và vẫn cho giao dịch kho tiếp tục.
- Dữ liệu lịch sử giữ nguyên chỉ đọc; không backfill suy diễn.
- Chế độ kế toán, quy định ngành, ngưỡng duyệt, biểu mẫu pháp định và tuyên bố tuân thủ chưa được xác nhận nên không nằm trong spec này.
