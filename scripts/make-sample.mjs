// Tạo file Lottie lower third mẫu (giống cấu trúc Bodymovin xuất ra) để test website.
// Chạy: npm run sample
import { writeFileSync } from 'node:fs';

const W = 1920, H = 1080, FPS = 30, OP = 150;
const easeOut = (n) => ({ o: { x: Array(n).fill(0.25), y: Array(n).fill(0) }, i: { x: Array(n).fill(0.1), y: Array(n).fill(1) } });
const easeIn = (n) => ({ o: { x: Array(n).fill(0.7), y: Array(n).fill(0) }, i: { x: Array(n).fill(0.9), y: Array(n).fill(1) } });
const st = (k) => ({ a: 0, k });
const anim = (...kfs) => ({ a: 1, k: kfs });
const kf = (t, s, ease) => (ease ? { t, s, ...ease } : { t, s });

const transform = ({ p, s = st([100, 100, 100]), o = st(100), a = st([0, 0, 0]) }) => ({
  o, r: st(0), p, a, s,
});

const rectGroup = (w, h, color) => ({
  ty: 'gr', nm: 'Bar', it: [
    { ty: 'rc', nm: 'Rect', d: 1, p: st([w / 2, 0]), s: st([w, h]), r: st(0) },
    { ty: 'fl', nm: 'Fill', c: st([...color, 1]), o: st(100), r: 1 },
    { ty: 'tr', p: st([0, 0]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100), sk: st(0), sa: st(0) },
  ],
});

const dropShadow = { ty: 25, nm: 'Drop Shadow', mn: 'ADBE Drop Shadow', en: 1, ef: [
  { ty: 2, nm: 'Shadow Color', mn: 'ADBE Drop Shadow-0001', v: st([0, 0, 0, 1]) },
  { ty: 0, nm: 'Opacity', mn: 'ADBE Drop Shadow-0002', v: st(140) },
  { ty: 0, nm: 'Direction', mn: 'ADBE Drop Shadow-0003', v: st(135) },
  { ty: 0, nm: 'Distance', mn: 'ADBE Drop Shadow-0004', v: st(10) },
  { ty: 0, nm: 'Softness', mn: 'ADBE Drop Shadow-0005', v: st(30) },
  { ty: 7, nm: 'Shadow Only', mn: 'ADBE Drop Shadow-0006', v: st(0) },
] };

// Glow của AE: lottie-web không render, website sẽ tự dựng lại bằng SVG filter.
const glow = { ty: 5, nm: 'Glow', mn: 'ADBE Glo2', en: 1, ef: [
  { ty: 0, nm: 'Glow Threshold', mn: 'ADBE Glo2-0002', v: st(60) },
  { ty: 0, nm: 'Glow Radius', mn: 'ADBE Glo2-0003', v: st(18) },
  { ty: 0, nm: 'Glow Intensity', mn: 'ADBE Glo2-0004', v: st(1.2) },
  { ty: 2, nm: 'Color A', mn: 'ADBE Glo2-0010', v: st([0.45, 0.75, 1, 1]) },
] };

const textLayer = ({ ind, nm, text, font, size, color, p, o }) => ({
  ddd: 0, ind, ty: 5, nm, sr: 1, ao: 0, ip: 0, op: OP, st: 0, bm: 0,
  ks: transform({ p, o }),
  t: {
    d: { k: [{ s: { s: size, f: font, t: text, j: 0, tr: 0, lh: size * 1.2, ls: 0, fc: color }, t: 0 }] },
    p: {}, m: { g: 1, a: st([0, 0]) }, a: [],
  },
});

const shapeLayer = ({ ind, nm, p, s, shapes, ef }) => ({
  ddd: 0, ind, ty: 4, nm, sr: 1, ao: 0, ip: 0, op: OP, st: 0, bm: 0,
  ks: transform({ p, s }), shapes, ...(ef ? { ef } : {}),
});

const X = 140;
const layers = [
  { ...textLayer({
      ind: 1, nm: '#name', text: 'Nguyễn Văn An', font: 'BeVietnamPro-Bold', size: 56, color: [1, 1, 1],
      p: anim(kf(8, [X + 10, 878, 0], easeOut(3)), kf(24, [X + 40, 878, 0], easeIn(3)), kf(132, [X + 40, 878, 0], easeIn(3)), kf(144, [X + 10, 878, 0])),
      o: anim(kf(8, [0], easeOut(1)), kf(20, [100], easeIn(1)), kf(132, [100], easeIn(1)), kf(142, [0])),
    }), ef: [glow] },
  textLayer({
    ind: 2, nm: '#title', text: 'Giám đốc Sáng tạo', font: 'BeVietnamPro-Regular', size: 30, color: [0.06, 0.09, 0.18],
    p: anim(kf(14, [X + 10, 936, 0], easeOut(3)), kf(30, [X + 40, 936, 0], easeIn(3)), kf(128, [X + 40, 936, 0], easeIn(3)), kf(140, [X + 10, 936, 0])),
    o: anim(kf(14, [0], easeOut(1)), kf(26, [100], easeIn(1)), kf(128, [100], easeIn(1)), kf(138, [0])),
  }),
  shapeLayer({
    ind: 3, nm: '#bg-name', p: st([X, 858, 0]),
    s: anim(kf(0, [0, 100, 100], easeOut(3)), kf(16, [100, 100, 100], easeIn(3)), kf(134, [100, 100, 100], easeIn(3)), kf(148, [0, 100, 100])),
    shapes: [rectGroup(508, 84, [0.09, 0.33, 0.96])], ef: [dropShadow],
  }),
  shapeLayer({
    ind: 4, nm: '#bg-title', p: st([X, 926, 0]),
    s: anim(kf(6, [0, 100, 100], easeOut(3)), kf(22, [100, 100, 100], easeIn(3)), kf(128, [100, 100, 100], easeIn(3)), kf(142, [0, 100, 100])),
    shapes: [rectGroup(364, 52, [0.97, 0.97, 0.98])], ef: [dropShadow],
  }),
  shapeLayer({
    ind: 5, nm: 'Accent', p: st([X - 14, 884, 0]),
    s: anim(kf(0, [100, 0, 100], easeOut(3)), kf(10, [100, 100, 100], easeIn(3)), kf(140, [100, 100, 100], easeIn(3)), kf(150, [100, 0, 100])),
    shapes: [{ ...rectGroup(10, 136, [1, 0.56, 0.1]), it: [
      { ty: 'rc', nm: 'Rect', d: 1, p: st([0, 0]), s: st([10, 136]), r: st(0) },
      { ty: 'fl', nm: 'Fill', c: st([1, 0.56, 0.1, 1]), o: st(100), r: 1 },
      { ty: 'tr', p: st([0, 0]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100), sk: st(0), sa: st(0) },
    ] }],
  }),
];

const data = {
  v: '5.12.1', fr: FPS, ip: 0, op: OP, w: W, h: H, nm: 'LT_Corporate_Blue', ddd: 0,
  assets: [],
  fonts: { list: [
    { fName: 'BeVietnamPro-Bold', fFamily: 'Be Vietnam Pro', fStyle: 'Bold', ascent: 75 },
    { fName: 'BeVietnamPro-Regular', fFamily: 'Be Vietnam Pro', fStyle: 'Regular', ascent: 75 },
  ] },
  layers, markers: [],
};

writeFileSync(new URL('../public/samples/lt-corporate-blue.json', import.meta.url), JSON.stringify(data));
console.log('OK: public/samples/lt-corporate-blue.json');
