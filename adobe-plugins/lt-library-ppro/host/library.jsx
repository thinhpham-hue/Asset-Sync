// LT Library — phần chạy trong Premiere Pro (ExtendScript).
// json.jsx (LTJSON, LT_call) được panel nạp trước qua $.evalFile — xem shared/cep.js

var LT_TICKS = 254016000000;

function lt_seq() {
  var seq = app.project.activeSequence;
  if (!seq) throw new Error('Chưa mở sequence nào trong Premiere.');
  return seq;
}

function lt_ticks(seconds) {
  return String(Math.round(seconds * LT_TICKS));
}

function lt_markers(seq) {
  var out = [];
  var m = seq.markers.getFirstMarker();
  while (m) {
    out.push({ time: m.start.seconds, name: m.name || '', comments: m.comments || '' });
    m = seq.markers.getNextMarker(m);
  }
  return out;
}

/** Thông tin sequence đang mở. */
function lt_seqInfo() {
  var seq = app.project.activeSequence;
  if (!seq) return { open: false };
  return {
    open: true,
    name: seq.name,
    playhead: seq.getPlayerPosition().seconds,
    videoTracks: seq.videoTracks.numTracks,
    markers: lt_markers(seq)
  };
}

function lt_trackFree(track, start, end) {
  for (var i = 0; i < track.clips.numItems; i++) {
    var c = track.clips[i];
    if (c.start.seconds < end - 0.001 && c.end.seconds > start + 0.001) return false;
  }
  return true;
}

/** Tìm track video trống trong [start, end], bắt đầu từ V2; không có thì thêm track mới. */
function lt_pickTrack(seq, start, end, wanted) {
  if (wanted !== 'auto' && wanted !== undefined && wanted !== null) return +wanted;
  for (var i = 1; i < seq.videoTracks.numTracks; i++) {
    if (!seq.videoTracks[i].isLocked() && lt_trackFree(seq.videoTracks[i], start, end)) return i;
  }
  try {
    app.enableQE();
    qe.project.getActiveSequence().addTracks(1, seq.videoTracks.numTracks, 0);
  } catch (e) {}
  return seq.videoTracks.numTracks - 1;
}

function lt_findParam(comp, label) {
  var p = null;
  try { p = comp.properties.getParamForDisplayName(label); } catch (e) {}
  if (p) return p;
  for (var i = 0; i < comp.properties.numItems; i++) {
    if (comp.properties[i].displayName === label) return comp.properties[i];
  }
  return null;
}

function lt_parseTextValue(v) {
  if (typeof v !== 'string') return null;
  if (v.charAt(0) === '{') {
    try {
      var o = LTJSON.parse(v);
      if (o && o.textEditValue !== undefined) return { json: o, text: o.textEditValue };
    } catch (e) {}
    return null;
  }
  // Trường ảnh trả về một mã GUID, không phải chữ.
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) return null;
  return { json: null, text: v };
}

/** Đổi text của một tham số MOGRT (giữ nguyên font/size AE đã đặt). */
function lt_setText(param, text) {
  var parsed = lt_parseTextValue(param.getValue());
  if (parsed && parsed.json) {
    var o = parsed.json;
    o.textEditValue = text;
    if (o.fontTextRunLength instanceof Array) {
      var runs = o.fontTextRunLength.length;
      for (var k in o) {
        if (o.hasOwnProperty(k) && o[k] instanceof Array && o[k].length === runs && runs > 1) o[k] = [o[k][0]];
      }
      o.fontTextRunLength = [text.length];
    }
    param.setValue(LTJSON.stringify(o), true);
  } else {
    param.setValue(text, true);
  }
}

/** So sánh text bỏ qua xuống dòng, ký tự điều khiển, khoảng trắng thừa. */
function lt_normText(t) {
  return String(t).replace(/[\r\n\u0003]+/g, ' ').replace(/[\u0000-\u001f\ufffd]/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
}

/**
 * Ghi text vào các trường. Tìm trường theo nhãn; không thấy thì tìm control đang chứa đúng chữ mặc định
 * của trường đó (defaults: { nhãn: chữ mặc định }); còn đúng 1 trường và 1 control chưa ghép thì ghép với nhau.
 * Trả về các nhãn không ghép được.
 */
function lt_applyValues(trackItem, values, defaults) {
  var comp = trackItem.getMGTComponent();
  if (!comp) throw new Error('Clip không phải Motion Graphics Template.');
  defaults = defaults || {};
  var used = {}, pending = [], missing = [];
  for (var label in values) {
    if (!values.hasOwnProperty(label)) continue;
    var p = lt_findParam(comp, label);
    if (p) { lt_setText(p, values[label]); used[p.displayName] = true; } else pending.push(label);
  }
  if (!pending.length) return missing;
  // Các control text chưa được ghép.
  var free = [];
  for (var i = 0; i < comp.properties.numItems; i++) {
    var prop = comp.properties[i], parsed = null;
    if (used[prop.displayName]) continue;
    try { parsed = lt_parseTextValue(prop.getValue()); } catch (e) {}
    if (parsed) free.push({ prop: prop, text: lt_normText(parsed.text) });
  }
  var rest = [];
  for (var k = 0; k < pending.length; k++) {
    var lb = pending[k], def = defaults[lb] !== undefined ? lt_normText(defaults[lb]) : null, hit = -1;
    for (var j = 0; def !== null && j < free.length; j++) if (free[j].text === def) { hit = j; break; }
    if (hit >= 0) { lt_setText(free[hit].prop, values[lb]); free.splice(hit, 1); } else rest.push(lb);
  }
  if (rest.length === 1 && free.length === 1) { lt_setText(free[0].prop, values[rest[0]]); rest = []; }
  return rest;
}

function lt_insertOne(seq, p, start) {
  var vIdx = lt_pickTrack(seq, start, start + (p.duration || 5), p.track);
  var item = seq.importMGT(p.mogrtPath, lt_ticks(start), vIdx, 0);
  if (!item) throw new Error('Premiere không chèn được MOGRT: ' + p.mogrtPath);
  var missing = lt_applyValues(item, p.values, p.defaults);
  if (p.clipName) { try { item.name = p.clipName; } catch (e) {} }
  return { track: vIdx + 1, start: start, missing: missing };
}

/** Chèn một lower third tại playhead (hoặc p.time). payload: { mogrtPath, values, duration, track, clipName } */
function lt_insert(p) {
  var seq = lt_seq();
  var start = p.time !== undefined && p.time !== null ? p.time : seq.getPlayerPosition().seconds;
  return lt_insertOne(seq, p, start);
}

/**
 * Chèn hàng loạt. payload: { mogrtPath, rows: [values], duration, track, mode: 'markers'|'sequence', gap }
 */
function lt_batch(p) {
  var seq = lt_seq();
  var times = [];
  if (p.mode === 'markers') {
    var mk = lt_markers(seq);
    for (var i = 0; i < mk.length; i++) times.push(mk[i].time);
    if (!times.length) throw new Error('Sequence không có marker nào.');
  } else {
    var t = seq.getPlayerPosition().seconds;
    for (var j = 0; j < p.rows.length; j++) { times.push(t); t += (p.duration || 5) + (p.gap || 0); }
  }
  var results = [];
  var n = Math.min(times.length, p.rows.length);
  for (var r = 0; r < n; r++) {
    results.push(lt_insertOne(seq, {
      mogrtPath: p.mogrtPath, values: p.rows[r], defaults: p.defaults, duration: p.duration, track: p.track, clipName: p.clipNames ? p.clipNames[r] : null
    }, times[r]));
  }
  return { inserted: results.length, skipped: p.rows.length - n, results: results };
}

function lt_selectedMGT(seq) {
  var sel = seq.getSelection();
  for (var i = 0; i < sel.length; i++) {
    if (sel[i].isMGT && sel[i].isMGT()) return sel[i];
  }
  return null;
}

/** Đọc các trường text của clip MOGRT đang chọn trên timeline. */
function lt_readSelected() {
  var seq = lt_seq();
  var item = lt_selectedMGT(seq);
  if (!item) throw new Error('Hãy chọn một clip lower third (MOGRT) trên timeline.');
  var comp = item.getMGTComponent();
  var params = [];
  for (var i = 0; i < comp.properties.numItems; i++) {
    var prop = comp.properties[i];
    var parsed = null;
    try { parsed = lt_parseTextValue(prop.getValue()); } catch (e) {}
    if (parsed) params.push({ label: prop.displayName, text: String(parsed.text) });
  }
  var mogrtName = '', capsule = '';
  try { mogrtName = item.projectItem.name; } catch (e2) {}
  // Premiere giải nén MOGRT vào thư mục mang tên capsuleID → biết clip dùng template nào, bản nào.
  try {
    var mp = String(item.projectItem.getMediaPath()).split(/[\\\/]/);
    capsule = mp.length > 1 ? mp[mp.length - 2] : '';
    // Clip đã đổi ảnh tại chỗ: tên file mới là đúng, tên mục trong Project panel vẫn là của ảnh đầu tiên.
    var pf = /^(.* v\d+ p-[0-9a-f]{8})\.aegraphic$/.exec(mp[mp.length - 1]);
    if (pf) mogrtName = pf[1];
  } catch (e3) {}
  var count = 0;
  try { var sel = seq.getSelection(); for (var s = 0; s < sel.length; s++) if (sel[s].isMGT && sel[s].isMGT()) count++; } catch (e4) {}
  return { clipName: item.name, mogrtName: mogrtName, capsule: capsule, count: count, start: item.start.seconds, params: params };
}

/** Cập nhật text cho clip MOGRT đang chọn. payload: { values } */
function lt_applySelected(p) {
  var seq = lt_seq();
  var item = lt_selectedMGT(seq);
  if (!item) throw new Error('Hãy chọn một clip lower third (MOGRT) trên timeline.');
  return { missing: lt_applyValues(item, p.values, p.defaults) };
}

/** File của clip có ảnh đang chọn, và có clip nào khác dùng chung file đó không (clip chép ra bằng copy/paste). */
function lt_photoTarget() {
  var seq = lt_seq(), item = lt_selectedMGT(seq);
  if (!item) throw new Error('Hãy chọn một clip intro trên timeline.');
  var id = item.projectItem.nodeId, uses = 0, seqs = app.project.sequences;
  for (var s = 0; s < seqs.numSequences && uses < 2; s++) {
    for (var t = 0; t < seqs[s].videoTracks.numTracks && uses < 2; t++) {
      var clips = seqs[s].videoTracks[t].clips;
      for (var i = 0; i < clips.numItems && uses < 2; i++) {
        try { if (clips[i].projectItem.nodeId === id) uses++; } catch (e) {}
      }
    }
  }
  return { nodeId: item.nodeId, file: String(item.projectItem.getMediaPath()), shared: uses !== 1, project: String(app.project.path) };
}

/** Trỏ clip đang chọn sang file ảnh mới: effect, keyframe, transition, đoạn cắt đều giữ nguyên. */
function lt_swapPhoto(p) {
  var item = lt_selectedMGT(lt_seq());
  if (!item || item.nodeId !== p.nodeId) throw new Error('Clip đang chọn đã đổi. Chọn lại clip rồi bấm cập nhật.');
  item.projectItem.changeMediaPath(p.file, true);
  var now = String(item.projectItem.getMediaPath()).replace(/\\/g, '/').toLowerCase();
  if (now !== String(p.file).replace(/\\/g, '/').toLowerCase()) return { ok: false, missing: [] };
  return { ok: true, missing: lt_applyValues(item, p.values, p.defaults) };
}

/* ---------- Tạo clip mới từ template khác, giữ nội dung clip đang chọn ---------- */

/** Các trường text của một clip MOGRT, theo thứ tự: [{ label, text }]. */
function lt_textParams(item) {
  var out = [];
  var comp = item.getMGTComponent();
  if (!comp) return out;
  for (var i = 0; i < comp.properties.numItems; i++) {
    var prop = comp.properties[i];
    var parsed = null;
    try { parsed = lt_parseTextValue(prop.getValue()); } catch (e) {}
    if (parsed) out.push({ label: prop.displayName, text: String(parsed.text) });
  }
  return out;
}

function lt_time(ticks) {
  var t = new Time();
  t.ticks = String(ticks);
  return t;
}

/** Giá trị tĩnh của Motion / Opacity (vị trí, scale… editor đã chỉnh) để chép sang clip mới. */
var LT_COPY_COMPONENTS = { 'AE.ADBE Motion': 1, 'AE.ADBE Opacity': 1 };

function lt_readComponents(item, warnings) {
  var out = {};
  for (var i = 0; i < item.components.numItems; i++) {
    var comp = item.components[i];
    if (!LT_COPY_COMPONENTS[comp.matchName]) continue;
    var vals = [];
    for (var k = 0; k < comp.properties.numItems; k++) {
      var p = comp.properties[k];
      var tv = false;
      try { tv = p.isTimeVarying(); } catch (e0) {}
      if (tv) { warnings.push(comp.displayName + ' › ' + p.displayName + ' có keyframe, không chép được'); vals.push(null); continue; }
      try { vals.push(p.getValue()); } catch (e1) { vals.push(null); }
    }
    out[comp.matchName] = vals;
  }
  return out;
}

function lt_writeComponents(item, saved) {
  for (var i = 0; i < item.components.numItems; i++) {
    var comp = item.components[i];
    var vals = saved[comp.matchName];
    if (!vals) continue;
    for (var k = 0; k < comp.properties.numItems && k < vals.length; k++) {
      if (vals[k] === null || vals[k] === undefined) continue;
      try { comp.properties[k].setValue(vals[k], true); } catch (e) {}
    }
  }
}

/**
 * Thay các clip MOGRT bằng MOGRT mới, giữ nguyên text, vị trí, độ dài, tên clip, Motion/Opacity.
 * payload: { items: [{ track, nodeId, mogrtPath }] }
 */
/** Track trống trong [start, end], tìm từ track `from` trở lên; không có thì thêm track mới trên cùng. */
function lt_freeTrackAbove(seq, from, start, end) {
  for (var i = from; i < seq.videoTracks.numTracks; i++) {
    if (!seq.videoTracks[i].isLocked() && lt_trackFree(seq.videoTracks[i], start, end)) return i;
  }
  try {
    app.enableQE();
    qe.project.getActiveSequence().addTracks(1, seq.videoTracks.numTracks, 0);
  } catch (e) {}
  return seq.videoTracks.numTracks - 1;
}

/** Lý do không nên thay clip tại chỗ (sẽ làm mất phần editor đã chỉnh); '' nếu thay được. */
function lt_keepReason(seq, track, clip, warnings) {
  var tr = seq.videoTracks[track], EPS = 0.02;
  if (warnings.length) return 'Motion/Opacity có keyframe';
  if (clip.inPoint.seconds > EPS) return 'clip đã bị cắt phần đầu';
  try { if (tr.isLocked()) return 'track đang khoá'; } catch (e) {}
  for (var i = 0; i < clip.components.numItems; i++) {
    var c = clip.components[i];
    if (!LT_COPY_COMPONENTS[c.matchName] && c.matchName !== 'AE.ADBE Capsule') return 'có effect thêm tay (' + c.displayName + ')';
  }
  try {
    for (var k = 0; k < tr.transitions.numItems; k++) {
      var x = tr.transitions[k];
      if (x.end.seconds > clip.start.seconds - EPS && x.start.seconds < clip.end.seconds + EPS) return 'có transition';
    }
  } catch (e2) {}
  return '';
}

/** Xoá các đoạn còn lại của clip có nodeId trên track (trừ clip mới). */
function lt_removeNode(track, nodeId, keepId) {
  for (var i = track.clips.numItems - 1; i >= 0; i--) {
    var c = track.clips[i];
    if (c.nodeId === nodeId && c.nodeId !== keepId) c.remove(false, false);
  }
}

/**
 * Với mỗi clip MOGRT đang chọn: chèn template mới ở track trống ngay phía trên, cùng điểm bắt đầu,
 * chép text (khớp theo nhãn trường, nhãn khác thì theo thứ tự), độ dài, tên clip, Motion/Opacity.
 * Clip cũ giữ nguyên. payload: { mogrtPath, duration, values, inPlace }
 * inPlace (đổi ảnh của chính clip đó): thay ngay trên track cũ, không thêm layer. Chỉ khi clip có thứ không chép
 * sang được (effect thêm tay, keyframe, transition, cắt đầu) thì mới tạo ở track trên và giữ clip cũ.
 */
function lt_upgradeSelected(p) {
  var seq = lt_seq();
  if (!new File(p.mogrtPath).exists) throw new Error('Không đọc được file template: ' + p.mogrtPath);
  var sel = seq.getSelection();
  var olds = [];
  for (var i = 0; i < sel.length; i++) {
    try { if (sel[i].isMGT && sel[i].isMGT()) olds.push(sel[i]); } catch (e) {}
  }
  if (!olds.length) throw new Error('Hãy chọn ít nhất một clip lower third (MOGRT) trên timeline.');

  var fps = 1 / 25;
  try { fps = seq.getSettings().videoFrameRate.seconds; } catch (eF) {}
  var done = [], notes = [];
  for (var n = 0; n < olds.length; n++) {
    var old = olds[n];
    var warnings = [];
    var texts = lt_textParams(old);
    var comps = lt_readComponents(old, warnings);
    var start = old.start.seconds, oldDur = old.end.seconds - start;
    var oldTrack = 0;
    for (var t = 0; t < seq.videoTracks.numTracks; t++) {
      var tr = seq.videoTracks[t];
      for (var k = 0; k < tr.clips.numItems; k++) if (tr.clips[k].nodeId === old.nodeId) oldTrack = t;
    }
    // Clip cũ chưa bị cắt → clip mới dài theo template mới; đã cắt → giữ đúng độ dài editor đã cắt.
    var oldFull = -1;
    try { oldFull = old.projectItem.getOutPoint().seconds - old.projectItem.getInPoint().seconds; } catch (eO) {}
    var untrimmed = old.inPoint.seconds < fps / 2 && oldFull > 0 && Math.abs(oldDur - oldFull) < fps;
    // Track phải trống suốt độ dài template mới, vì Premiere chèn MOGRT với độ dài đầy đủ trước khi cắt.
    var span = Math.max(oldDur, p.duration || 0);
    // Thay tại chỗ: lưu lại mọi thứ của clip cũ trước, vì chèn đè xong thì clip cũ không còn đọc được.
    var oldName = old.name, oldId = old.nodeId, oldEnd = old.end.seconds, oldEndTicks = old.end.ticks, oldDisabled = false, raws = {};
    try { oldDisabled = !!old.disabled; } catch (eD) {}
    var inPlace = !!p.inPlace && olds.length === 1, keep = '', room = true;
    if (inPlace) {
      keep = lt_keepReason(seq, oldTrack, old, warnings);
      var others = seq.videoTracks[oldTrack].clips;
      for (var z = 0; z < others.numItems; z++) {
        if (others[z].nodeId !== oldId && others[z].start.seconds < start + span - 0.001 && others[z].end.seconds > start + 0.001) room = false;
      }
      var oc = old.getMGTComponent();
      for (var w = 0; w < oc.properties.numItems; w++) {
        try { var rv = oc.properties[w].getValue(); if (lt_parseTextValue(rv)) raws[oc.properties[w].displayName] = rv; } catch (eR) {}
      }
    }
    var here = inPlace && !keep && room;
    var vIdx = here ? oldTrack : lt_freeTrackAbove(seq, oldTrack + 1, start, start + span);

    var item = seq.importMGT(p.mogrtPath, lt_ticks(start), vIdx, 0);
    if (!item) { notes.push(oldName + ': Premiere không chèn được template mới'); continue; }

    var comp = item.getMGTComponent();
    var fresh = lt_textParams(item);
    var byLabel = {};
    for (var a = 0; a < texts.length; a++) byLabel[texts[a].label] = texts[a].text;
    // Một clip + panel gửi sẵn chữ (đã sửa trong khung) → dùng chữ đó thay vì chép từ clip cũ.
    var given = p.values && olds.length === 1 ? p.values : null;
    for (var b = 0; b < fresh.length; b++) {
      var val = given && given.hasOwnProperty(fresh[b].label) ? given[fresh[b].label]
        : byLabel.hasOwnProperty(fresh[b].label) ? byLabel[fresh[b].label] : (b < texts.length ? texts[b].text : null);
      // Cùng template: giữ cả font, cỡ chữ editor đã chỉnh trong Essential Graphics.
      if (raws.hasOwnProperty(fresh[b].label)) { try { lt_findParam(comp, fresh[b].label).setValue(raws[fresh[b].label], true); } catch (eW) {} }
      if (val === null) { warnings.push('trường "' + fresh[b].label + '" không có ở clip cũ, để mặc định'); continue; }
      lt_setText(lt_findParam(comp, fresh[b].label), val);
    }
    if (here) lt_removeNode(seq.videoTracks[oldTrack], oldId, item.nodeId);   // clip cũ dài hơn thì còn sót phần đuôi
    if (inPlace ? Math.abs(item.end.seconds - oldEnd) > fps / 2 : !untrimmed) {
      try { item.end = lt_time(oldEndTicks); } catch (e4) { warnings.push('không đặt được độ dài giống clip cũ'); }
    }
    try { item.name = oldName; } catch (e5) {}
    lt_writeComponents(item, comps);
    if (inPlace) {
      if (oldDisabled) { try { item.disabled = true; } catch (e6) {} }
      // Sát bên có clip khác: không chèn đè được cả độ dài template → clip mới ở track trên, bỏ clip cũ.
      if (!here && !keep) lt_removeNode(seq.videoTracks[oldTrack], oldId, item.nodeId);
      if (!keep) { try { item.setSelected(true, true); } catch (e7) {} }
    }
    done.push({ name: oldName, track: vIdx + 1, from: oldTrack + 1, inPlace: here, kept: keep });
    if (warnings.length) notes.push(oldName + ': ' + warnings.join('; '));
  }
  return { created: done, notes: notes };
}

/* ---------- Theo dõi clip đang chọn trên timeline ---------- */
// Giữ giá trị khi file được nạp lại (mở lại panel) để không gắn sự kiện hai lần.
var LT_PLUG = typeof LT_PLUG !== 'undefined' ? LT_PLUG : null;
var LT_SEL_BOUND = typeof LT_SEL_BOUND !== 'undefined' ? LT_SEL_BOUND : false;

/** Báo cho panel mỗi khi editor chọn clip khác trên timeline (panel tự đọc clip, không cần bấm vào panel). */
function lt_onSelChanged() {
  try { var ev = new CSXSEvent(); ev.type = 'com.ltstudio.selection'; ev.data = ''; ev.dispatch(); } catch (e) {}
}

function lt_watchSelection() {
  if (LT_SEL_BOUND) return 'ok';
  try { if (!LT_PLUG) LT_PLUG = new ExternalObject('lib:PlugPlugExternalObject'); } catch (e) { return 'noplug'; }
  try { app.bind('onActiveSequenceSelectionChanged', lt_onSelChanged); } catch (e2) { return 'nobind'; }
  LT_SEL_BOUND = true;
  return 'ok';
}

/** Chữ ký rẻ của vùng chọn hiện tại — dùng khi không gắn được sự kiện (panel hỏi định kỳ). */
function lt_selSig() {
  var seq = app.project.activeSequence;
  if (!seq) return '';
  var sel = seq.getSelection(), o = [];
  for (var i = 0; i < sel.length; i++) { try { o.push(sel[i].nodeId); } catch (e) {} }
  return seq.sequenceID + ':' + o.join(',');
}
