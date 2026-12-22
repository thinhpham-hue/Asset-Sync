# LT Studio — Lower Third Templates (prototype)

> **Hướng chính hiện tại: plugin Adobe** — xem [adobe-plugins/README.md](adobe-plugins/README.md)
> (LT Publisher cho After Effects + LT Library cho Premiere Pro, giữ nguyên mọi effect).
> Website bên dưới là prototype ban đầu theo hướng Lottie, giữ lại để tham khảo.

Website biến motion lower third làm trong After Effects (xuất Lottie JSON bằng Bodymovin) thành template.
Các bên khác vào chọn template, sửa text, xem trước motion trực tiếp, và tải về file nền trong suốt.

## Chạy thử

```powershell
npm install
npm run dev
```

Mở http://localhost:5180. Lần đầu mở, website tự thêm template mẫu **Corporate Blue**.

## Các trang

| Trang | Dành cho | Chức năng |
|---|---|---|
| Thư viện | Mọi người | Xem các template (motion chạy trực tiếp), bấm **Tạo bản** |
| Tạo bản | Bên sử dụng | Sửa text, đổi nền xem trước, lưu bản, tải về |
| Upload template / Cài đặt | Team animation | Upload JSON, đặt nhãn và giới hạn ký tự, chọn font, chỉnh Glow |
| Bản đã tạo | Mọi người | Danh sách các bản đã lưu |

## Định dạng tải về (đều có nền trong suốt)

- **MOV ProRes 4444**: cho Premiere, Resolve, After Effects (~18 MB cho 5 giây 1080p)
- **WebM alpha (VP8)**: cho web, OBS, vMix, rất nhẹ
- **PNG sequence (.zip)**: dùng được ở mọi phần mềm

Mọi thứ chạy ngay trong trình duyệt (ffmpeg.wasm), không cần server. Một lower third 5 giây 1080p mất khoảng 1 phút.
Lần xuất video đầu tiên trình duyệt tải bộ mã hóa ~30 MB.

## Quy ước cho team animation (After Effects)

1. **Layer text cho phép sửa**: đặt tên bắt đầu bằng `#`, ví dụ `#name`, `#title`, `#company`.
2. **Thanh nền tự giãn theo chữ**: layer shape đặt tên `#bg-<tên field>`, ví dụ `#bg-name`.
   - Trong layer có một Rectangle, kích thước cố định, không animate Size.
   - Animate thanh bằng Scale của layer, với Anchor Point ở mép trái.
   - Text căn trái → thanh giãn sang phải; căn phải → giãn sang trái; căn giữa → giãn đều hai bên.
3. **Bodymovin**: tắt **Glyphs** để text còn sửa được.
4. **Effect**:
   - Chạy sẵn trên web: Drop Shadow, Gaussian Blur, Fill, Tint, Tritone, Levels, Stroke.
   - **Glow** (AE Glow): website tự đọc và dựng lại bằng SVG filter. Có thể chỉnh màu, bán kính, cường độ trong trang Cài đặt, hoặc thêm Glow cho layer bất kỳ.
   - Các plugin bên thứ ba (Saber, Particular, Element 3D…) không chạy được.
5. **Font**: trong trang Cài đặt, gán mỗi font của AE với một Google Font (có hỗ trợ tiếng Việt) hoặc upload file font (.ttf/.otf/.woff2).

## Cấu trúc mã

```
src/template.js   Phân tích Lottie → field, font, glow, cảnh báo; dựng lại data từ text người dùng
src/fonts.js      Tải font (Google / file), đăng ký FontFace, tạo @font-face nhúng khi xuất
src/player.js     Phát bằng lottie-web (SVG) + dựng Glow bằng SVG filter
src/exporter.js   Vẽ từng khung hình (SVG → canvas → PNG) và mã hóa MOV/WebM bằng ffmpeg.wasm
src/store.js      Lưu template và bản trong IndexedDB của trình duyệt
src/main.js       Giao diện (thư viện, upload/cài đặt, tạo bản, bản đã tạo)
scripts/make-sample.mjs   Tạo file Lottie mẫu public/samples/lt-corporate-blue.json
```

## Giới hạn của prototype

- Dữ liệu lưu trong trình duyệt của từng máy, chưa có server hay tài khoản dùng chung.
  Bước tiếp theo là thêm backend (lưu template, phân quyền team animation và bên sử dụng).
- Thông số Glow chỉ đọc giá trị tĩnh. Nếu Glow có animate keyframe, website lấy giá trị keyframe đầu.
- Mới test với file mẫu tự tạo; cần test thêm với file Bodymovin thật của team.
