# LT Plugins: lower third từ After Effects sang Premiere Pro

Bộ 2 extension giữ nguyên **100% effect** (Glow, Drop Shadow, plugin bên thứ ba…). Premiere render MOGRT bằng engine của After Effects, không qua bước chuyển đổi nào.

```
Team animation (After Effects)                   Editor (Premiere Pro)
┌─────────────────────────────┐                ┌──────────────────────────────┐
│ Panel LT Publisher          │                │ Panel LT Library             │
│ • Quét comp, chọn trường sửa│   Thư mục      │ • Duyệt template + thumbnail │
│ • Tự thêm vào Ess. Graphics │──► thư viện ──►│ • Điền text, giới hạn ký tự  │
│ • Thanh nền tự giãn         │    dùng chung  │ • Chèn vào timeline 1 click  │
│ • Xuất MOGRT + thumbnail    │                │ • Sửa clip đã chèn           │
└─────────────────────────────┘                │ • Chèn hàng loạt (marker)    │
                                               └──────────────────────────────┘
```

## Cài đặt (mỗi máy chạy một lần)

```powershell
powershell -ExecutionPolicy Bypass -File "adobe-plugins\install.ps1"
```

Sau đó khởi động lại AE/Premiere và mở:
- After Effects: **Window › Extensions › LT Publisher**
- Premiere Pro: **Window › Extensions › LT Library**

Script cài vào `%APPDATA%\Adobe\CEP\extensions` và bật `PlayerDebugMode`, vì extension chưa ký số.
Lập trình viên có thể dùng `install.ps1 -Dev` để liên kết thẳng tới mã nguồn: sửa code rồi đóng mở lại panel là thấy thay đổi.

## Thư viện dùng chung

Là một thư mục mà cả hai team cùng truy cập được: ổ mạng, Google Drive / Dropbox / OneDrive đồng bộ, hoặc Creative Cloud Files.
Trong mỗi panel, chọn thư mục này một lần.

```
<thư viện>/
  <Tên show>/              ← mỗi show một thư mục (chọn hoặc tạo mới khi đăng từ AE)
    corporate-blue/
      template.mogrt       ← file Premiere dùng
      template.json        ← tên, show, các trường, giới hạn ký tự, font, phiên bản
      thumb.png            ← ảnh xem trước
      fonts/               ← font template dùng (trừ Adobe Fonts)
```

Template đăng từ bản cũ (nằm thẳng trong thư mục gốc) hiện ở mục **Chưa phân loại**. Muốn chuyển sang show nào thì đăng lại từ AE với show đó.

**Tìm kiếm** (cả 2 panel): gõ theo tên, show, mô tả hoặc nhãn trường. Không cần gõ dấu tiếng Việt, ví dụ `phong van` vẫn tìm ra "Phỏng vấn".

**Khi Google Drive bị đăng xuất:** panel báo "Không truy cập được thư viện". Đăng nhập lại là panel tự kết nối (kiểm tra mỗi 5 giây).
Nếu chữ ổ đĩa đổi (ví dụ `H:` → `G:`), panel tìm cùng đường dẫn ở ổ khác và chỉ tự chuyển khi có đúng một ổ khớp và có template bên trong;
nếu không, chọn lại thư mục bằng tay. Trong lúc mất kết nối, panel AE không cho đăng.

## Quy trình team animation (After Effects)

1. Đặt tên layer:
   - Layer text cho phép sửa: bắt đầu bằng `#`, ví dụ `#name`, `#title`.
   - Thanh nền tự giãn theo chữ: `#bg-name`, `#bg-title`. Layer shape có một Rectangle, Size không keyframe, animate bằng Scale của layer.
   - (Tuỳ chọn) Thêm marker comp có comment `ref` tại thời điểm lower third hiện đầy đủ. Thumbnail và phép đo chữ sẽ dùng thời điểm này. Nếu không có marker, plugin lấy giữa comp.
Panel gồm 3 phần trên cùng một trang: đường dẫn thư mục Google Drive, cây thư mục theo show (mỗi show một khung, bên trong là thumbnail, bấm tiêu đề để thu gọn), và phần đăng template.

2. Mở comp và bấm **Quét comp đang mở**. Muốn cập nhật template đã có thì bấm vào thumbnail của nó trong cây thư mục: plugin lấy sẵn tên, show và quét comp. Giữ nguyên tên và show thì đăng sẽ cập nhật template đó (tăng phiên bản); đổi tên hoặc show thì tạo template mới, bản cũ giữ nguyên. Panel luôn ghi rõ sẽ cập nhật hay tạo mới ngay dưới phần thông tin.
3. Kiểm tra từng trường: nhãn hiển thị trong Premiere (vd "Họ tên") và giới hạn ký tự. Xuống dòng, đậm, nghiêng, chỉ số trên luôn bật sẵn.
4. Điền tên, show và ghi chú của template.
5. Bấm **Đăng lên thư viện**. Plugin sẽ tự:
   - đưa Source Text của các trường vào Essential Graphics,
   - gắn expression định dạng từng chữ và expression `sourceRectAtTime` cho các thanh `#bg-…`,
   - xuất MOGRT và thumbnail,
   - ghi `template.json`.

   Đăng lại cùng tên và cùng show sẽ ghi đè và tăng số phiên bản.

Nút **Thiết lập EG** làm riêng bước Essential Graphics và expression, để kiểm tra trong AE trước khi đăng. Có thể Undo.

## Quy trình editor (Premiere Pro)

**Tab Thư viện**
- Chọn template, điền text (có bộ đếm ký tự), rồi bấm **Chèn tại playhead**.
- Plugin tự tìm track trống từ V2 trở lên. Nếu không còn track trống thì thêm track mới.

**Sửa clip có sẵn (cũng trong tab Thư viện, chung một khung)**
- Chọn một lower third trên timeline: panel tự đọc clip ngay (không cần bấm vào panel), tự chọn template của clip trong
  thư viện, và khung template hiện sẵn chữ của clip kèm dòng **Clip đang chọn**. Nếu không hiện, bấm **Đọc clip** ở đầu tab.
- Sửa chữ rồi bấm **Cập nhật clip**. Bấm ✕ để thôi sửa clip (khung trở lại chế độ chèn mới).
- Clip dùng bản cũ của template: nút chính là **Cập nhật clip lên bản mới vN** (tạo clip mới ở track trên, giữ clip cũ);
  **Chỉ sửa chữ, giữ bản cũ** sửa thẳng clip đang có.
- Chọn template khác trong khi đang có clip: chữ của clip được đổ sẵn vào khung, nút chính là **Đổi clip sang template này**.
- MOGRT không có trong thư viện: khung sửa riêng hiện ở đầu tab.

**Tab Hàng loạt**

Chọn template bằng thumbnail trong khung thư viện ở đầu tab (cùng khung với tab Thư viện: lọc show, tìm kiếm, thu gọn từng show).
- Dán danh sách, mỗi người một khối, các khối cách nhau bằng một dòng trống:
  ```
  Prof. Robert Casson
  Head of Discipline of Ophthalmology & Visual Science
  Adelaide University, Australia

  Matthew Campbell
  Product Marketing Manager
  Lumibird Medical
  ```
  Dòng 1 vào trường 1, dòng 2 vào trường 2… Template có ít trường hơn số dòng thì các dòng dư nối vào trường cuối (xuống dòng). Ví dụ template 2 trường Name/Title: "Adelaide University, Australia" thành dòng thứ 2 của Title. Panel hiện bảng xem trước từng người trước khi chèn.
- Vẫn dán được kiểu cũ: mỗi người một dòng, các trường cách nhau bằng `|`.
- Chọn chèn nối tiếp từ playhead, hoặc chèn tại từng marker của sequence. Cách này hợp với video phỏng vấn nhiều khách.

**Cập nhật sang template mới, giữ nội dung đã điền**
1. Chọn một hoặc nhiều lower third trên timeline rồi bấm vào panel.
2. Trong tab Thư viện, chọn template mới (bản mới của cùng template, hoặc template khác).
3. Bấm **Đổi clip sang template này** (hoặc **Cập nhật clip lên bản mới vN** nếu là bản mới của cùng template).
   Một clip: dùng chữ đang hiện trong khung. Nhiều clip: chép chữ của từng clip.

Với mỗi clip đang chọn, plugin tạo một clip mới ở track trống ngay phía trên (không có thì thêm track), cùng điểm bắt đầu. Clip mới được chép sẵn text (khớp theo nhãn trường; nhãn khác nhau thì theo thứ tự), độ dài, tên clip và giá trị Motion/Opacity. **Clip cũ giữ nguyên**; tắt hoặc xoá nó khi đã ưng bản mới.
- Clip cũ chưa bị cắt thì clip mới dài theo template mới; clip cũ đã cắt thì giữ đúng độ dài đã cắt.
- Không chép: effect thêm tay, transition, keyframe Motion/Opacity, đổi tốc độ.

**Dung lượng và tốc độ**
- Mỗi phiên bản template được chèn vào một project tạo 1 thư mục khoảng 1 MB trong *Motion Graphics Template Media* cạnh file .prproj. Chèn cùng một phiên bản nhiều lần dùng chung thư mục đó.
- Khi đã xoá các clip cũ, project item của chúng còn trong Project panel. Dọn bằng **Edit › Remove Unused**.
- MOGRT làm từ AE được Premiere render bằng engine AE, nên nặng khi phát lại nếu timeline có nhiều lower third có Glow. Đây là đặc điểm của MOGRT, không phải do plugin. Clip cũ để chồng bên dưới vẫn được render, nên tắt (Enable) hoặc xoá khi đã dùng bản mới. Render preview (Enter) để xem mượt.

## Template có ảnh (intro KOL…) — đang thử, nhánh `feature/intro-photo`

**After Effects:** đặt tên layer ảnh là `#photo` (hoặc `#image`, `#logo`; nhiều ảnh thì `#photo-1`, `#photo-2`). Layer có thể nằm trong precomp.
- Ảnh mẫu là file PNG hoặc JPG, tên file không dấu, không trùng tên với file khác trong project. Ảnh tách nền thì dùng PNG.
- Kích thước ảnh mẫu chính là khung cắt (vd 800×1000): ảnh editor chọn luôn được cắt về đúng kích thước này, nên không cần expression canh ảnh.

**Premiere:** chọn template, bấm **Chọn ảnh**, kéo ảnh hoặc nhập X, Y (pixel, 0 là giữa khung) để đổi vị trí, dùng thanh trượt hoặc lăn chuột để phóng, rồi chèn.
- **Hiện mờ ảnh mẫu**: ảnh mẫu của template hiện mờ đè lên ô canh ảnh để chỉnh người cho khớp cỡ và vị trí. Chỉ hiện trong panel, không xuất ra clip.
- Đổi ảnh của clip đã chèn: chọn clip, đổi hoặc canh lại ảnh, bấm **Cập nhật clip với ảnh mới**. Clip được thay ngay tại chỗ.
  - Panel đổi file ảnh của chính clip đó, không chèn template mới: effect, keyframe, transition, đoạn cắt đều giữ nguyên, project không thêm mục nào.
  - **Ctrl+Z không hoàn tác việc đổi ảnh.** Muốn quay lại thì chọn lại ảnh cũ và bấm cập nhật.
  - File ảnh cũ tự xoá, trừ bản mà project đã lưu (kể cả Auto-Save, Save As cùng thư mục) còn dùng. Giữ thư mục *Motion Graphics Template Media* cạnh file .prproj.
  - Clip được chép ra nhiều chỗ (copy/paste, nhân bản sequence) dùng chung một file ảnh: panel chèn bản riêng cho clip đang chọn, các clip kia giữ ảnh cũ.
    Khi đó, clip có effect thêm tay, keyframe, transition hoặc bị cắt phần đầu thì clip cũ được giữ và bản mới nằm ở track trên.
- Tab Hàng loạt chưa hỗ trợ template có ảnh.

Cách hoạt động: Premiere không cho script đổi ảnh trên clip, nên panel tạo một MOGRT riêng chứa ảnh đã cắt. Mỗi bản có `capsuleName` riêng
(`<tên> v<bản> p-<mã>`); trùng tên thì Premiere hiện lại ảnh cũ trong bộ nhớ đệm. Panel nhận ra clip qua tên file `.aegraphic` này, nên **đừng đổi tên file**. Khi đổi ảnh, panel ghi một `.aegraphic` mới cạnh file cũ rồi gọi `changeMediaPath`.

## DaVinci Resolve Studio (`lt-library-resolve`)

Resolve không đọc được MOGRT, nên panel cho After Effects render ngầm lower third ra MOV ProRes 4444 nền trong suốt rồi đặt lên timeline.
Giao diện và thư viện dùng chung với bản Premiere.

**Cần có:** Windows, DaVinci Resolve **Studio**, After Effects (đã bật *Preferences › Scripting & Expressions › Allow Scripts to Write Files and Access Network*), và font của template.
**Cài:** `install-resolve.ps1`, khởi động lại Resolve, mở **Workspace › Workflow Integrations › LT Library**.

- Chèn, sửa chữ, đổi ảnh, đổi template, hàng loạt đều như bản Premiere, nhưng mỗi lần phải render lại. Thanh dưới cùng hiện tiến trình.
- After Effects chạy phiên riêng (`-m -noui`), không đụng tới project AE đang mở.
- File render nằm trong `Videos\LT Library Renders\<project>` (đổi được ở thanh dưới cùng). **Giữ file `.json` cạnh file `.mov`**: panel đọc lại chữ của clip từ đó. Thư mục `_templates` giữ bản template đã dùng để sửa clip cũ.
- Sửa chữ tạo file MOV mới, file cũ không tự xoá (để Ctrl+Z và project đã lưu không mất hình). Dọn tay khi xong project.
- Sửa chữ của clip được copy ra nhiều chỗ chỉ đổi clip đang chọn.

Kỹ thuật: `preload.js` giả lập phần CEP mà giao diện gọi; `host/resolve-host.js` cài lại các lệnh của `library.jsx` bằng API Resolve; `host/ae.js` + `host/render.jsx` lo phần render.
Nền comp được đặt về đen trước khi render vì AE trộn màu nền vào viền alpha, còn Resolve đọc file theo kiểu Premultiplied.

## In đậm / nghiêng / chỉ số trên từng chữ

MOGRT bình thường chỉ cho định dạng cả dòng. Plugin xử lý việc định dạng từng chữ bằng expression **per-character styling** (cần AE/Premiere 2025 trở lên).

**Bên After Effects**
- Không cần chọn gì: mọi trường đều được bật sẵn xuống dòng, đậm, nghiêng và chỉ số trên.
- Font đậm/nghiêng tự lấy cùng họ với font đang dùng (font gốc đã là Bold thì "đậm" lấy Black/ExtraBold). Họ font không có kiểu đó thì dùng faux bold/italic.
- Khi thiết lập, plugin gắn expression vào Source Text của layer.

**Bên Premiere**
- Gõ `**đậm**`, `*nghiêng*`, `***đậm nghiêng***`, `^chỉ số trên^` (vd `1^st^`, `m^2^`). Cần giữ nguyên dấu `*` hoặc `^` thì gõ `\*`, `\^`.
- Trong panel LT Library, bôi đen chữ rồi bấm nút **B**, **I** hoặc **x²**. Panel hiển thị dòng xem trước, và bộ đếm ký tự không tính các ký hiệu.
- Gõ thẳng trong panel Essential Graphics của Premiere cũng được.

Lưu ý: định dạng từng chữ dùng font gốc của layer cho phần chữ thường. Màu và cỡ chữ giữ như template.

## Giới hạn và điểm cần thử trên máy thật

- **Font**: khi đăng, plugin chép font của template vào thư mục `fonts`. Ở Premiere, máy thiếu font thì panel báo và có nút cài (không cần quyền admin), cài xong mở lại Premiere.
  - Adobe Fonts không chép được: bật font đó trong Creative Cloud. Font mua: chỉ kèm khi giấy phép cho chia sẻ trong team.
  - Template đăng trước khi có tính năng này phải đăng lại một lần mới có font.
- **Thumbnail**: plugin thử `saveFrameToPng` (nhanh, không chính thức). Nếu không được, plugin render 1 khung PNG qua Render Queue: các mục khác đang chờ render được tạm tắt rồi bật lại, mục thêm vào được xóa sau khi render.
- **Text nhiều style** (một layer có nhiều font/màu): khi đổi text trong Premiere, toàn bộ chữ lấy style của ký tự đầu tiên.
- **CEP**: Adobe đang chuyển dần sang UXP. CEP vẫn chạy trên AE/Premiere hiện tại. Khi Adobe ngừng hẳn CEP, phần giao diện có thể chuyển sang UXP và giữ nguyên logic.

## Cấu trúc mã

```
shared/cep.js        Cầu nối panel ↔ ExtendScript, đọc thư viện, tiện ích UI
shared/json.jsx      JSON cho ExtendScript + hàm LT_call bọc lỗi
shared/style.css     Giao diện tối kiểu Adobe
lt-publisher-ae/     Extension After Effects (host/publisher.jsx + client/main.js)
lt-library-ppro/     Extension Premiere Pro (host/library.jsx + client/main.js)
install.ps1          Chép phần dùng chung vào từng extension và cài đặt
```
