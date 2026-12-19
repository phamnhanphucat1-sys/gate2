# GateGuard — Nhật ký cổng trường

Dựa trên GateGuard (https://github.com/phamnhanphucat1-sys/gate1). Nhật ký cơ bản công khai. Ảnh camera và ghi chú sự kiện chỉ dành cho quản trị và bảo vệ. Danh bạ học sinh công khai. Hãy tạo D1 và R2 riêng, dùng mật khẩu và khóa mới. Cấu hình tên Worker riêng trước khi triển khai.

Web có đăng nhập, ảnh, thời gian Việt Nam, lọc theo ngày, xuất CSV, thêm thủ công,
đánh dấu chờ kiểm tra/đã xác nhận/nhận nhầm và xóa bản ghi. Tự tải lại dữ liệu mỗi
2 giây, không phải truyền video trực tiếp. Phân trang 50 sự kiện trên trình duyệt.
Xuất CSV theo bộ lọc trường và ngày. Với dữ liệu lớn nên xuất từng ngày.

## 1. Đưa lên GitHub
Giải nén. Upload TẤT CẢ nội dung bên trong gateguard vào gốc repository mới,
bao gồm public, migrations, worker.mjs, package.json và wrangler.jsonc.
Không upload token, mật khẩu, .env, .dev.vars hoặc thư mục outbox.

## 2. Cấu hình Cloudflare (lần đầu)
Cài Node.js LTS. Mở CMD trong thư mục mã nguồn, chạy lần lượt:

```
npm install
npx wrangler login
npx wrangler d1 create gateguard-db
npx wrangler r2 bucket create gateguard-photos
```
R2 cần được kích hoạt trên tài khoản Cloudflare trước khi tạo bucket; xem điều kiện
và chi phí hiển thị trên tài khoản. Không cần bật public access cho bucket.
Copy database_id được trả về vào wrangler.jsonc, thay REPLACE_WITH_YOUR_D1_DATABASE_ID.
Commit file cấu hình đã sửa lên GitHub (database_id không phải mật khẩu).

```
npx wrangler d1 migrations apply gateguard-db --remote
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_KEY
npx wrangler secret put CAMERA_TOKEN
npx wrangler secret put MANAGER_VAULT_KEY
npm run deploy
```
Mỗi lệnh secret sẽ hỏi giá trị, nhập trực tiếp tại máy. ADMIN_PASSWORD là mật khẩu
đăng nhập web. SESSION_KEY và CAMERA_TOKEN là hai chuỗi ngẫu nhiên KHÁC NHAU,
mỗi chuỗi ít nhất 32 ký tự; không dùng khoảng trắng, dấu chấm phẩy hay dấu ngoặc kép.
Có thể tạo mỗi chuỗi bằng: python -c "import secrets; print(secrets.token_hex(32))"
Giữ CAMERA_TOKEN để cấu hình camera. Không gửi token vào chat hoặc đưa lên GitHub.
Mở URL workers.dev do deploy trả về, đăng nhập bằng ADMIN_PASSWORD.

## 3. Tự triển khai từ GitHub
Trong Cloudflare: Workers & Pages -> Create -> Import a repository (Workers),
chọn repository. Dùng build command: npm run check; deploy command: npx wrangler deploy.
Đây là WORKERS, không phải Pages static. Đã cần tạo D1, R2 và secrets ở bước 2.
Các lần push sau cập nhật web; migration schema mới phải áp dụng riêng.

## 4. Nối camera Python
Copy camera_cloud.py vào D:\helmet-ai, cạnh camera.py.
Thêm ở đầu camera.py:

```python
from camera_cloud import record_suspected
```
Trong vòng while, trước vòng for cuối cùng vẽ khung người:

```python
        suspected = False
```
Trong nhánh else đang đặt nhãn PERSON - NGHI KHONG MU, thêm:

```python
                suspected = True
```
Sau vòng vẽ người, trước cv2.imshow, thêm (cùng mức thụt lề với cv2.imshow):

```python
        if suspected:
            record_suspected(frame)
```
Mở CMD, cấu hình (thay giá trị ví dụ bằng thông tin thật):

```
cd /d D:\helmet-ai
.venv312\Scripts\activate
set GATE_URL=https://TEN-WORKER.TEN-TAI-KHOAN.workers.dev
set GATE_TOKEN=TOKEN_CAMERA_CUA_BAN
python camera.py
```
Biến set chỉ có hiệu lực trong CMD hiện tại; nhập lại khi mở cửa sổ mới.
Thử một bản ghi thủ công trên web trước, sau đó thử camera.
Camera lưu tối đa 1 ảnh mỗi 30 giây chung cho cả khung hình, không phải đếm từng
người. Sự kiện có UUID để retry không tạo bản ghi trùng. Mất mạng được giữ trong
outbox trên máy; tự gửi lại mỗi 5 giây khi chương trình chạy. Không xóa outbox khi
còn bản ghi. Hàng đợi không có giới hạn dung lượng, cần theo dõi ổ đĩa khi mất mạng lâu.
Không bắt buộc mở web trên trình duyệt để camera gửi/lưu sự kiện.

## Giới hạn
Nhãn nghi không đội mũ là kết quả suy đoán khi phát hiện người nhưng chưa tìm được
mũ, có thể sai và vẫn bao gồm người đi bộ. Chưa ghép người với xe để xác nhận người
đang ngồi trên xe. Người quản lý xem ảnh rồi xác nhận, không tự xử phạt.
Web không tự bật camera điện thoại: tiếp tục kết nối DroidCam như trước.
Phiên đăng nhập hết hạn sau 12 giờ. Mỗi IP có tối đa 6 lần thử trong 5 phút, đăng nhập thành công đặt lại bộ đếm. Nên bật Cloudflare rate limiting cho /api/login trước
khi sử dụng lâu dài. Đổi SESSION_KEY để hủy toàn bộ phiên đăng nhập hiện có.
Ảnh camera yêu cầu phiên quản trị hoặc bảo vệ. Ảnh đại diện học sinh công khai. token camera chỉ có quyền thêm sự kiện.

## Kiểm tra
npm run check kiểm tra cú pháp Worker. Có thể thử local với wrangler dev và secrets
trong .dev.vars (không commit). Chưa triển khai trên tài khoản của bạn, cần kiểm tra
luồng D1/R2/đăng nhập/camera sau khi cấu hình thật.

## Hồ sơ học sinh

Với bản đã triển khai, sao lưu D1 rồi chạy `npx wrangler d1 migrations apply gateguard-db --remote` trước khi triển khai Worker mới. Nếu dùng tên D1 khác, thay bằng tên đúng trong wrangler.jsonc. Migration 0002_students.sql tạo bảng trống, không có thông tin học sinh mẫu.

Khách có thể đọc toàn bộ danh sách, hồ sơ, số điện thoại, email, lịch sử vi phạm và ghi chú qua giao diện và API. Ghi chú nhập tay trong hồ sơ công khai, ghi chú nội bộ từ sự kiện liên kết yêu cầu tài khoản quản trị hoặc bảo vệ. Chỉ triển khai với dữ liệu được phép công khai. Không dùng dữ liệu thật trên bản thử.

Để chỉnh sửa, đăng nhập rồi chọn **Học sinh → Thêm học sinh**. Tên trường và lớp được lấy từ hồ sơ. Dùng cùng cách viết tên trường để tránh tạo hai nhóm. Trong một lớp, mỗi số thứ tự chỉ dùng một lần. Chọn **Sửa hồ sơ** khi chuyển lớp để giữ lịch sử.

Trong hồ sơ, chọn **Ghi vi phạm** để nhập thủ công. Trong nhật ký, chọn **Gắn học sinh** ở sự kiện đã xác nhận, đối chiếu tên, lớp, số thứ tự rồi xác nhận. Gỡ khỏi hồ sơ không xóa sự kiện gốc. Sửa nội dung sự kiện sẽ cập nhật mục liên kết. Xóa sự kiện hoặc bỏ trạng thái đã xác nhận sẽ gỡ liên kết khỏi các hồ sơ. Bản ghi nhập tay độc lập với nhật ký.

Tài khoản admin có thể sửa tất cả hồ sơ. Chỉ cấp quyền cho người phụ trách, chỉ lưu dữ liệu cần thiết và không nhập thông tin thật vào bản thử.

## Bảng điều khiển và quản lý

Áp dụng cả migration 0003_management.sql trước khi dùng bản này. Mọi người có thể xem hồ sơ, ảnh đại diện, liên hệ và vi phạm. Kiểm tra quyền công khai dữ liệu trước khi triển khai. Tài khoản phụ không giới hạn danh bạ công khai.

- Đăng nhập với tên admin và ADMIN_PASSWORD. Mục Tài khoản cho phép tạo hoặc thu hồi tài khoản phụ. Mật khẩu admin trường được quản lý riêng tại /quan-tri/. Thu hồi sẽ vô hiệu hóa phiên của tài khoản đó.
- Bảo vệ được xem ảnh và ghi chú nội bộ, không có quyền ghi. Giáo viên có lối tắt đến lớp đã chọn. Phụ huynh có lối tắt đến mã học sinh. Chỉ admin được sửa hồ sơ, khôi phục, nhập Excel, xác nhận và xuất nhật ký.
- Tải public/mau.xlsx trong mục Nhập Excel. Xóa dòng mẫu, giữ tiêu đề và ghi số điện thoại dạng văn bản. Trình duyệt đọc trang tính đầu tiên bằng read-excel-file 5.8.8 (giấy phép trong public/excel-license.txt). Tối đa 2 MB và 300 dòng. Khi trùng trường, lớp và STT, giữ hồ sơ đầu tiên. Mã học sinh gồm 6 chữ số ngẫu nhiên và giữ nguyên khi đổi lớp.
- Xóa hồ sơ đưa vào thùng rác, ẩn khỏi danh bạ công khai, giữ lịch sử cũ. Dữ liệu vẫn nằm trong D1 cho đến khi được khôi phục. Chọn STT khác nếu số cũ bị chiếm. Mục này không khôi phục sự kiện camera đã xóa.

## Phân trường

Áp dụng migration 0004_schools.sql sau 0003. Sự kiện cũ được gán trường nếu mọi hồ sơ liên kết thuộc cùng một trường. Admin mở Nhật ký sự kiện, chọn Chưa phân trường → Mọi ngày → Sửa để bổ sung trường còn thiếu. Có thể nhập tên trường mới. Chọn đúng tên thống nhất với danh bạ.

Trên máy chạy camera, đặt biến môi trường GATE_SCHOOL bằng tên trường trước khi khởi động. Nếu bỏ trống, sự kiện vào nhóm Chưa phân trường. Camera chỉ gửi sự kiện chờ kiểm tra. Chỉ admin được thay đổi dữ liệu qua giao diện. Thống kê vi phạm theo trường lúc ghi nhận, lớp hiện tại và múi giờ Việt Nam. Mỗi học sinh gắn với một sự kiện tính một lượt. Sự kiện xác nhận chưa gắn học sinh tính một lượt.

## Danh bạ trường và lớp

Áp dụng 0005_directory.sql sau 0004. Trang Học sinh có đường dẫn #hoc-sinh, nhật ký dùng #nhat-ky. Khách tra cứu trường, lớp, tên, mã hoặc số thứ tự. Chỉ admin chính tạo trường. Admin trường có thể tạo lớp trong trường mình. Tạo trường, thêm lớp rồi chọn lớp trước khi thêm học sinh. Khi xóa học sinh cuối cùng, lớp vẫn được lưu. Danh sách trường và lớp đồng bộ khi thêm, chuyển lớp hoặc nhập Excel.

## Khi một lớp ra trường

Admin chọn Học sinh, bấm tên lớp dưới đúng trường rồi chọn Xóa danh sách lớp. Xóa nội dung ô Tìm học sinh nếu đang lọc theo tên. Kiểm tra trường, lớp và sĩ số trước khi chuyển vào thùng rác. Nếu danh sách đã thay đổi, hệ thống từ chối thao tác và tải lại danh sách. Lớp và nhật ký cổng trường vẫn còn. Có thể khôi phục từng hồ sơ kèm lịch sử trong Thùng rác.

## Mã học sinh

Áp dụng 0006_student_codes.sql sau 0005. Mỗi hồ sơ, kể cả trong thùng rác, có mã riêng từ 000000 đến 999999. Mã được lưu dạng văn bản để giữ số 0 đầu, độc lập với ID nội bộ. Mã công khai chỉ dùng để tra cứu. Không dùng mã làm mật khẩu.

## Quản trị chính và quản trị theo trường

Áp dụng migration 0007_school_admin.sql sau 0006. Sao lưu D1 trước khi nâng cấp. Triển khai cả thư mục public/quan-tri cùng Worker. Hai giao diện dùng chung máy chủ và cookie đăng nhập. Dùng hai trình duyệt hoặc cửa sổ riêng tư để thử các vai trò cùng lúc.

- /quan-tri/ là cổng riêng của tài khoản admin, dùng ADMIN_PASSWORD. Cổng cho phép thêm trường, mở trường, cấp, chuyển và thu hồi tài khoản admin phụ. Không đặt mật khẩu mẫu trên hệ thống thật. Bật giới hạn đăng nhập trên Cloudflare.
- / là trang chọn trường. Admin phụ đăng nhập với tên và mật khẩu được cấp. Mỗi tài khoản quản lý một trường. Nhiều admin phụ có thể cùng quản lý một trường. Khi chọn trường khác hoặc tất cả trường, admin phụ chỉ có quyền xem công khai.
- Admin phụ được quản lý lớp, học sinh, nhập Excel, vi phạm, sự kiện, ảnh và thùng rác của trường mình. Họ không thể tạo trường hoặc tài khoản. Nếu file Excel chứa trường khác, toàn bộ lượt nhập bị từ chối.
- Đổi trường hoặc thu hồi tài khoản phụ sẽ hủy phiên đăng nhập hiện có. Admin chính quản lý sự kiện chưa phân trường. Camera gửi tên trường chưa đăng ký sẽ được xếp vào nhóm chưa phân trường.
- Hồ sơ học sinh vẫn công khai theo thiết lập trước đây. Phân quyền chỉnh sửa không hạn chế việc đọc các thông tin này.

## Đăng nhập theo trường

Chọn trường tại trang đầu. Liên kết có tham số school giữ trường đã chọn khi tải lại. Trên trang trường, nút Đăng nhập chỉ chấp nhận tài khoản admin phụ được cấp cho trường đó. Tài khoản giáo viên, phụ huynh và bảo vệ không sử dụng được nút này. Admin chính đăng nhập riêng tại /quan-tri/ rồi mở liên kết tên trường để quản lý. Không dùng tài khoản admin chính tại biểu mẫu của trường.

Vào Học sinh để xem danh sách lớp và sĩ số. Tìm tên học sinh để lọc lớp có kết quả. Bấm vào lớp để mở danh sách, chọn Danh sách lớp để quay lại.

## Quản lý mật khẩu admin phụ

Áp dụng migration 0008_manager_passwords.sql sau 0007. Trước khi tạo hoặc đổi mật khẩu, đặt MANAGER_VAULT_KEY bằng khóa ngẫu nhiên 32 byte mã hex (64 ký tự), tạo bằng `openssl rand -hex 32`. Dùng khóa riêng, lưu bản sao trong trình quản lý bí mật, không đưa vào Git hoặc lưu cùng cơ sở dữ liệu. Giới hạn tốc độ tại /api/login, /api/owner/login và /api/owner/manager-password trên Cloudflare.

Admin chính có thể nhập mật khẩu 12–128 ký tự hoặc bỏ trống để hệ thống tạo ngẫu nhiên. Không sử dụng lại mật khẩu cá nhân. Trang /quan-tri/ yêu cầu xác nhận mật khẩu admin chính để xem hoặc đổi mật khẩu của từng tài khoản. Đổi mật khẩu sẽ hủy phiên đăng nhập cũ.

Mật khẩu mới có bản xác minh PBKDF2 và bản mã hóa AES-GCM để admin chính có thể xem lại. Mất khóa sẽ không mở được bản mã hóa đã lưu. Thay khóa cần đặt lại từng mật khẩu để có thể xem lại. Tài khoản cũ vẫn đăng nhập bằng mật khẩu hiện tại, nhưng chỉ có thể xem sau khi đặt mật khẩu mới. Nếu người khác kiểm soát được tài khoản admin chính và mật khẩu xác nhận, họ cũng có thể xem từng mật khẩu admin phụ.

## Nâng cấp 0009

Sao lưu D1 trước khi áp dụng migration. Chạy trong thư mục chứa wrangler.jsonc sau khi cấu hình Cloudflare.

    npx wrangler d1 export gateguard-db --remote --output=../truoc-nang-cap.sql
    npx wrangler d1 migrations apply gateguard-db --remote
    npm run deploy

- Cài đặt → Năm học, camera và sao lưu lưu bản sao danh sách đang hoạt động trong chính D1. Hiển thị 20 bản gần nhất. Khôi phục ghi đè thông tin của hồ sơ cùng mã nội bộ còn ở trường, kể cả trong thùng rác. Dữ liệu mới được giữ. Trùng số thứ tự sẽ hủy thao tác. Sao lưu D1 và R2 riêng để phòng mất cơ sở dữ liệu hoặc ảnh camera. Bảo vệ tệp xuất vì có dữ liệu riêng tư.
- Học sinh → chọn lớp → Chuyển lớp hoặc Lưu trữ. Nhập năm bắt đầu. Lịch sử đã có lấy lớp hiện tại khi nâng cấp. Sau nâng cấp có lưu thay đổi lớp để đối chiếu vi phạm nhập muộn.
- /quan-tri/ → Quyền xem hồ sơ công khai. Mặc định giữ các trường công khai như trước. Cân nhắc ẩn liên hệ, ảnh và lịch sử trước khi dùng dữ liệu thật. Nhật ký quản trị hiển thị 100 thao tác gần nhất. Nút Thành viên trong trang trường cho giáo viên, phụ huynh và bảo vệ. Cấp lại tài khoản bảo vệ cũ chưa gán trường.
- Thay camera_cloud.py, đặt GATE_SCHOOL rồi khởi động lại. Trạng thái theo trường dựa trên tín hiệu phần mềm mỗi 30 giây, báo mất tín hiệu sau 95 giây khi mở lại Cài đặt. Không kiểm tra chất lượng hình ảnh.
- Hồ sơ có ít nhất 3 lượt vi phạm trong 30 ngày sẽ hiển thị cảnh báo trong lịch sử.
