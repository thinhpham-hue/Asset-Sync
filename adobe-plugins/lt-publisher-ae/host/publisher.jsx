// LT Publisher — phần chạy trong After Effects (ExtendScript).
// json.jsx (LTJSON, LT_call) được panel nạp trước qua $.evalFile — xem shared/cep.js

var LT_TEXT_DOC = 'ADBE Text Document';
var LT_TEXT_PROPS = 'ADBE Text Properties';

function lt_activeComp() {
  var comp = app.project.activeItem;
  if (!(comp instanceof CompItem)) throw new Error('Hãy mở một composition trong After Effects (click vào timeline của comp).');
  return comp;
}

function lt_refTime(comp) {
  // Thời điểm lower third hiện đầy đủ: lấy giữa comp, hoặc marker comp tên "ref" nếu có.
  try {
    var mk = comp.markerProperty;
    for (var i = 1; i <= mk.numKeys; i++) {
      if (String(mk.keyValue(i).comment).toLowerCase() === 'ref') return mk.keyTime(i);
    }
  } catch (e) {}
  return comp.duration / 2;
}

/**
 * Đổi tên một control Essential Graphics từ một trong các tên cũ (aliases) sang newName.
 * Dùng khi trường đã có trong EG với tên cũ (AE không cho thêm lại thuộc tính đó). Trả về tên cũ nếu đổi được.
 */
function lt_renameController(comp, aliases, newName, taken) {
  var n = 0;
  try { n = comp.motionGraphicsTemplateControllerCount; } catch (e) { return ''; }
  for (var a = 0; a < aliases.length; a++) {
    var want = aliases[a];
    if (!want || lt_indexOf(taken, want) >= 0) continue;
    for (var i = 0; i <= n; i++) {
      var nm = '';
      try { nm = comp.getMotionGraphicsTemplateControllerName(i); } catch (e1) { continue; }
      if (nm !== want) continue;
      if (lt_setControllerName(comp, i, newName)) return want;
    }
  }
  return '';
}

/** Đổi tên control thứ i. AE đặt tên hàm khác nhau giữa các bản → thử lần lượt, đọc lại để chắc. */
function lt_setControllerName(comp, i, newName) {
  var fns = ['setMotionGraphicsTemplateControllerName', 'setMotionGraphicsControllerName'];
  for (var k = 0; k < fns.length; k++) {
    try {
      if (typeof comp[fns[k]] !== 'function') continue;
      comp[fns[k]](i, newName);
      if (comp.getMotionGraphicsTemplateControllerName(i) === newName) return true;
    } catch (e) {}
  }
  return false;
}

function lt_controllers(comp) {
  var names = [];
  var n = 0;
  try { n = comp.motionGraphicsTemplateControllerCount; } catch (e) { return names; }
  for (var i = 0; i <= n; i++) {
    try {
      var nm = comp.getMotionGraphicsTemplateControllerName(i);
      if (nm && lt_indexOf(names, nm) < 0) names.push(nm);
    } catch (e2) {}
  }
  return names;
}

function lt_indexOf(arr, v) {
  for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
  return -1;
}

function lt_findRect(group) {
  if (!group) return null;
  for (var i = 1; i <= group.numProperties; i++) {
    var p = group.property(i);
    if (p.matchName === 'ADBE Vector Shape - Rect') return p;
    if (p.propertyType !== PropertyType.PROPERTY) {
      var r = lt_findRect(p);
      if (r) return r;
    }
  }
  return null;
}

function lt_textDoc(layer, t) {
  return layer.property(LT_TEXT_PROPS).property(LT_TEXT_DOC).valueAtTime(t, false);
}

function lt_layerByName(comp, name) {
  for (var i = 1; i <= comp.numLayers; i++) if (comp.layer(i).name === name) return comp.layer(i);
  return null;
}

/** Quét comp đang mở: text layer, thanh nền #bg-*, effect, font, controller Essential Graphics. */
/** Layer ảnh thay được: tên bắt đầu bằng #photo, #image hoặc #logo (kể cả nằm trong precomp). */
function lt_findPhotos(comp, depth, out) {
  for (var i = 1; i <= comp.numLayers; i++) {
    var L = comp.layer(i), src = null;
    try { src = L.source; } catch (e) {}
    if (/^#(photo|image|logo)/i.test(L.name) && !(L instanceof TextLayer)) {
      var o = { index: depth === 0 ? i : 0, name: L.name, key: L.name.replace(/^#\s*/, ''), nested: depth > 0, file: '', width: 0, height: 0, problem: '' };
      if (!(src instanceof FootageItem) || !(src.mainSource instanceof FileSource)) o.problem = 'layer này phải là file ảnh, không phải precomp, solid hay shape';
      else if (src.footageMissing) o.problem = 'file ảnh đang bị thiếu (missing footage)';
      else {
        o.file = decodeURI(src.mainSource.file.name); o.width = src.width; o.height = src.height;
        if (!src.mainSource.isStill || !/\.(png|jpe?g)$/i.test(o.file)) o.problem = 'ảnh mẫu phải là file PNG hoặc JPG';
      }
      out.push(o);
    } else if (src instanceof CompItem && depth < 6) lt_findPhotos(src, depth + 1, out);
  }
  return out;
}

function lt_scan() {
  var comp = lt_activeComp();
  var ref = lt_refTime(comp);
  var controllers = lt_controllers(comp);
  var textLayers = [], bgLayers = [], effects = [], fonts = [];

  for (var i = 1; i <= comp.numLayers; i++) {
    var L = comp.layer(i);
    if (L instanceof TextLayer) {
      var td = lt_textDoc(L, ref);
      var isField = /^#/.test(L.name) && !/^#bg-/i.test(L.name);
      var fam = '', sty = '';
      try { fam = td.fontFamily; sty = td.fontStyle; } catch (eF) {}
      textLayers.push({
        index: i, name: L.name, text: td.text, font: td.font, fontSize: td.fontSize,
        fontFamily: fam, fontStyle: sty, variants: lt_fontVariants(fam),
        isField: isField, multiline: /[\r\n\u0003]/.test(td.text),
        key: isField ? L.name.replace(/^#\s*/, '') : '',
        richText: lt_hasRichExpr(L)
      });
      if (lt_indexOf(fonts, td.font) < 0) fonts.push(td.font);
    }
    if (/^#bg-/i.test(L.name)) {
      var rect = null;
      try { rect = lt_findRect(L.property('ADBE Root Vectors Group')); } catch (e) {}
      var key = L.name.replace(/^#bg-/i, '');
      bgLayers.push({
        index: i, name: L.name, key: key,
        hasRect: !!rect,
        sizeAnimated: rect ? rect.property('ADBE Vector Rect Size').numKeys > 0 : false,
        hasTextLayer: !!lt_layerByName(comp, '#' + key)
      });
    }
    try {
      var fx = L.property('ADBE Effect Parade');
      for (var j = 1; j <= fx.numProperties; j++) {
        if (lt_indexOf(effects, fx.property(j).name) < 0) effects.push(fx.property(j).name);
      }
    } catch (e3) {}
  }

  var egName = '';
  try { egName = comp.motionGraphicsTemplateName || ''; } catch (e4) {}

  return {
    name: comp.name, egName: egName, width: comp.width, height: comp.height,
    fps: comp.frameRate, duration: comp.duration, refTime: ref,
    textLayers: textLayers, photoLayers: lt_findPhotos(comp, 0, []), bgLayers: bgLayers, effects: effects, fonts: fonts, controllers: controllers
  };
}

/** Các biến thể (Bold, Italic…) đã cài của một họ font: [{ ps, style }]. */
function lt_fontVariants(family) {
  var out = [];
  if (!family) return out;
  try {
    var groups = app.fonts.allFonts;
    for (var g = 0; g < groups.length; g++) {
      var grp = groups[g];
      if (!grp.length || grp[0].familyName !== family) continue;
      for (var k = 0; k < grp.length; k++) out.push({ ps: grp[k].postScriptName, style: grp[k].styleName });
      break;
    }
  } catch (e) {}
  return out;
}

/** File font trên máy theo tên PostScript. payload: { names } → [{ ps, path, adobe }] */
function lt_fontFiles(p) {
  var out = [];
  for (var i = 0; i < p.names.length; i++) {
    var o = { ps: p.names[i], path: '', adobe: false };
    try {
      var f = app.fonts.getFontsByPostScriptName(p.names[i])[0];
      if (f && !f.isSubstitute) { o.adobe = !!f.isFromAdobeFonts; o.path = String(f.location || ''); }
    } catch (e) {}
    out.push(o);
  }
  return out;
}

var LT_RICH_MARK = '// LT Publisher: rich text';

function lt_hasRichExpr(layer) {
  try {
    return layer.property(LT_TEXT_PROPS).property(LT_TEXT_DOC).expression.indexOf(LT_RICH_MARK) === 0;
  } catch (e) { return false; }
}

/**
 * Expression cho Source Text: editor gõ **đậm**, *nghiêng*, ***đậm nghiêng***, ^chỉ số trên^,
 * \\* và \\^ để giữ nguyên ký tự. Expression bỏ ký hiệu và định dạng đúng đoạn chữ.
 * Font rỗng = dùng faux bold/italic. Cần After Effects / Premiere 2025 trở lên.
 */
function lt_richExpression(fonts) {
  return LT_RICH_MARK + ' (gõ **đậm**, *nghiêng*, ***đậm nghiêng***, ^chỉ số trên^)\n' +
    'var B = ' + lt_q(fonts.bold || '') + ', I = ' + lt_q(fonts.italic || '') + ', BI = ' + lt_q(fonts.boldItalic || '') + ';\n' +
    'var raw = String(value), out = "", ranges = [], b = false, it = false, sup = false, start = 0;\n' +
    'function flush() { if (out.length > start && (b || it || sup)) ranges.push([start, out.length - start, b, it, sup]); start = out.length; }\n' +
    'for (var i = 0; i < raw.length; i++) {\n' +
    '  var c = raw.charAt(i);\n' +
    '  if (c === "\\\\" && (raw.charAt(i + 1) === "*" || raw.charAt(i + 1) === "^")) { out += raw.charAt(i + 1); i++; continue; }\n' +
    '  if (c === "^") { flush(); sup = !sup; continue; }\n' +
    '  if (c === "*") {\n' +
    '    var n = 1; while (n < 3 && raw.charAt(i + n) === "*") n++;\n' +
    '    flush();\n' +
    '    if (n === 3) { b = !b; it = !it; } else if (n === 2) { b = !b; } else { it = !it; }\n' +
    '    i += n - 1; continue;\n' +
    '  }\n' +
    '  out += c;\n' +
    '}\n' +
    'flush();\n' +
    'var st = text.sourceText.style.setText(out);\n' +
    'var fs0 = text.sourceText.style.fontSize;\n' +
    'for (var k = 0; k < ranges.length; k++) {\n' +
    '  var r = ranges[k], s0 = r[0], n0 = r[1];\n' +
    '  if (r[2] && r[3]) {\n' +
    '    if (BI) st = st.setFont(BI, s0, n0);\n' +
    '    else { st = B ? st.setFont(B, s0, n0) : st.setFauxBold(true, s0, n0); st = st.setFauxItalic(true, s0, n0); }\n' +
    '  } else if (r[2]) {\n' +
    '    st = B ? st.setFont(B, s0, n0) : st.setFauxBold(true, s0, n0);\n' +
    '  } else if (r[3]) {\n' +
    '    st = I ? st.setFont(I, s0, n0) : st.setFauxItalic(true, s0, n0);\n' +
    '  }\n' +
    '  if (r[4]) {\n' +
    '    try { st = st.setBaselineOption("superscript", s0, n0); }\n' +
    '    catch (eSup) { st = st.setFontSize(fs0 * 0.58, s0, n0).setBaselineShift(fs0 * 0.33, s0, n0); }\n' +
    '  }\n' +
    '}\n' +
    'st;';
}

function lt_q(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/** Gắn expression để thanh nền #bg-<key> tự giãn theo độ dài chữ của layer #<key>. */
function lt_autoWidth(comp, bg, ref, warnings) {
  var key = bg.name.replace(/^#bg-/i, '');
  var T = lt_layerByName(comp, '#' + key);
  if (!T || !(T instanceof TextLayer)) { warnings.push(bg.name + ': không có layer text "#' + key + '".'); return false; }
  var rect = lt_findRect(bg.property('ADBE Root Vectors Group'));
  if (!rect) { warnings.push(bg.name + ': không tìm thấy Rectangle trong layer shape.'); return false; }
  var size = rect.property('ADBE Vector Rect Size');
  var pos = rect.property('ADBE Vector Rect Position');
  if (size.numKeys > 0) { warnings.push(bg.name + ': Size của Rectangle đang có keyframe — bỏ qua tự giãn (hãy animate bằng Scale của layer).'); return false; }

  var sr = T.sourceRectAtTime(ref, false);
  var ts = Math.abs(T.transform.scale.valueAtTime(ref, false)[0]) / 100;
  var bs = Math.abs(bg.transform.scale.valueAtTime(ref, false)[0]) / 100 || 1;
  var rectW = size.valueAtTime(ref, false)[0];
  var pad = rectW - (sr.width * ts) / bs;
  var j = lt_textDoc(T, ref).justification;
  var sign = j === ParagraphJustification.RIGHT_JUSTIFY ? -1 : (j === ParagraphJustification.CENTER_JUSTIFY ? 0 : 1);

  var core =
    '// LT Publisher: thanh nền tự giãn theo chữ của ' + T.name + '\n' +
    'var t = thisComp.layer(' + lt_q(T.name) + ');\n' +
    'var ref = ' + ref + ';\n' +
    'var ts = Math.abs(t.transform.scale.valueAtTime(ref)[0]) / 100;\n' +
    'var bs = Math.abs(thisLayer.transform.scale.valueAtTime(ref)[0]) / 100 || 1;\n' +
    'var w = Math.max(0, t.sourceRectAtTime(ref, false).width * ts / bs + ' + pad + ');\n';
  size.expression = core + '[w, value[1]]';
  pos.expression = core + '[value[0] + ' + sign + ' * (w - ' + rectW + ') / 2, value[1]]';
  return true;
}

/**
 * Thiết lập template: đặt tên Essential Graphics, đưa Source Text của các trường vào EG,
 * gắn expression tự giãn cho thanh nền.
 * payload: { templateName, fields: [{ layerIndex, label, richText, fonts: {bold, italic, boldItalic} }], autoWidth: bool }
 */
function lt_setup(p) {
  var comp = lt_activeComp();
  var ref = lt_refTime(comp);
  var added = [], existed = [], autoWidth = [], warnings = [], rich = [], renamed = [], unmatched = [], controlOf = {};
  app.beginUndoGroup('LT Publisher: thiết lập template');
  try {
    try {
      if (app.project.expressionEngine !== 'javascript-1.0') {
        app.project.expressionEngine = 'javascript-1.0';
        warnings.push('Đã chuyển Expression Engine của project sang JavaScript (cần cho expression của plugin).');
      }
    } catch (eE) {}
    try { comp.motionGraphicsTemplateName = p.templateName; } catch (e) {}
    try { comp.openInEssentialGraphics(); } catch (e1) {}
    var controllers = lt_controllers(comp);
    for (var i = 0; i < p.fields.length; i++) {
      var f = p.fields[i];
      var L = comp.layer(f.layerIndex);
      var prop = L.property(LT_TEXT_PROPS).property(LT_TEXT_DOC);
      if (f.richText) {
        prop.expression = lt_richExpression(f.fonts || {});
        rich.push(f.label);
      } else if (lt_hasRichExpr(L)) {
        prop.expression = '';
      }
      if (lt_indexOf(controllers, f.label) >= 0) { existed.push(f.label); continue; }
      if (!prop.canAddToMotionGraphicsTemplate(comp)) {
        // Đã có trong EG nhưng với tên khác → đổi tên control cho khớp nhãn.
        var labels = [];
        for (var q = 0; q < p.fields.length; q++) labels.push(p.fields[q].label);
        var aliases = f.egControl ? [f.egControl] : (f.aliases || []);
        var from = lt_renameController(comp, aliases, f.label, labels);
        if (from) { renamed.push('"' + from + '" → "' + f.label + '"'); controllers = lt_controllers(comp); }
        else if (f.egControl && lt_indexOf(controllers, f.egControl) >= 0) controlOf[f.label] = f.egControl; // không đổi tên được → ghi lại tên control
        else {
          // canAdd đôi khi trả về false dù trường chưa có trong EG → thử thêm thẳng rồi đọc lại để chắc.
          try { prop.addToMotionGraphicsTemplateAs(comp, f.label); } catch (eAdd) {}
          controllers = lt_controllers(comp);
          if (lt_indexOf(controllers, f.label) >= 0) added.push(f.label); else unmatched.push(f);
        }
        continue;
      }
      prop.addToMotionGraphicsTemplateAs(comp, f.label);
      added.push(f.label);
    }
    // Layer ảnh: đưa vào Essential Graphics để editor vẫn thay tay được. Không bắt buộc: LT Library tự đóng gói ảnh.
    var photos = p.photos || [];
    for (var ph = 0; ph < photos.length; ph++) {
      if (lt_indexOf(controllers, photos[ph].label) >= 0) { existed.push(photos[ph].label); continue; }
      if (!photos[ph].layerIndex) continue;   // nằm trong precomp
      try {
        var PL = comp.layer(photos[ph].layerIndex);
        if (PL.canAddToMotionGraphicsTemplate(comp) && PL.addToMotionGraphicsTemplateAs(comp, photos[ph].label)) added.push(photos[ph].label);
      } catch (eP) {}
    }
    controllers = lt_controllers(comp);
    // Còn đúng 1 trường chưa khớp và 1 control không thuộc trường nào → chắc chắn là của nhau.
    if (unmatched.length) {
      var allLabels = [];
      for (var q2 = 0; q2 < p.fields.length; q2++) allLabels.push(p.fields[q2].label);
      for (var q3 = 0; q3 < photos.length; q3++) allLabels.push(photos[q3].label);
      var orphans = [];
      for (var c2 = 0; c2 < controllers.length; c2++) if (lt_indexOf(allLabels, controllers[c2]) < 0) orphans.push(controllers[c2]);
      if (unmatched.length === 1 && orphans.length === 1 && lt_renameController(comp, orphans, unmatched[0].label, [])) {
        renamed.push('"' + orphans[0] + '" → "' + unmatched[0].label + '"');
        unmatched = [];
      }

    }
    if (p.autoWidth) {
      for (var k = 1; k <= comp.numLayers; k++) {
        var bg = comp.layer(k);
        if (/^#bg-/i.test(bg.name) && lt_autoWidth(comp, bg, ref, warnings)) autoWidth.push(bg.name);
      }
    }
  } finally {
    app.endUndoGroup();
  }
  var unmatchedLabels = [];
  for (var m = 0; m < unmatched.length; m++) unmatchedLabels.push(unmatched[m].label);
  return { added: added, existed: existed, renamed: renamed, autoWidth: autoWidth, rich: rich, warnings: warnings,
    controllers: lt_controllers(comp), controlOf: controlOf, unmatched: unmatchedLabels };
}

/**
 * Xuất MOGRT. payload: { exportDir }
 * Lưu ý: exportAsMotionGraphicsTemplate nhận THƯ MỤC; tên file do AE đặt theo tên template trong
 * Essential Graphics. Panel sẽ tự đổi tên file thành template.mogrt.
 */
function lt_export(p) {
  var comp = lt_activeComp();
  var folder = new Folder(p.exportDir);
  if (!folder.exists) folder.create();
  var ok = comp.exportAsMotionGraphicsTemplate(true, folder.fsName);
  if (!ok) throw new Error('After Effects không xuất được MOGRT. Kiểm tra comp đã có thuộc tính trong Essential Graphics chưa.');
  return { mogrt: true };
}

/** Thumbnail cách nhanh (hàm không chính thức, có bản AE không chạy). payload: { thumbPath } */
function lt_thumbQuick(p) {
  var comp = lt_activeComp();
  var f = new File(p.thumbPath);
  if (f.exists) f.remove();
  comp.saveFrameToPng(lt_refTime(comp), f);
  return true;
}

/**
 * Thumbnail cách chắc chắn: render đúng 1 khung hình PNG (có alpha) qua Render Queue.
 * Tạm tắt các mục khác đang chờ render rồi bật lại, và xóa mục vừa thêm.
 * payload: { dir } → trả về đường dẫn file PNG.
 */
function lt_thumbRender(p) {
  var comp = lt_activeComp();
  var rq = app.project.renderQueue;
  var paused = [];
  for (var i = 1; i <= rq.numItems; i++) {
    var it = rq.item(i);
    if (it.status === RQItemStatus.QUEUED) { it.render = false; paused.push(it); }
  }
  var folder = new Folder(p.dir);
  if (!folder.exists) folder.create();
  var item = rq.items.add(comp);
  try {
    item.timeSpanStart = lt_refTime(comp);
    item.timeSpanDuration = comp.frameDuration;
    var om = item.outputModule(1);
    try { om.setSettings({ 'Format': 'PNG Sequence' }); } catch (e1) {}
    try { om.setSettings({ 'Video Output': { 'Channels': 'RGB + Alpha' } }); } catch (e2) {}
    om.file = new File(folder.fsName + '/lt_thumb_[#####].png');
    rq.render();
  } finally {
    try { item.remove(); } catch (e3) {}
    for (var j = 0; j < paused.length; j++) { try { paused[j].render = true; } catch (e4) {} }
  }
  var files = folder.getFiles('lt_thumb_*.png');
  if (!files.length) throw new Error('Render Queue không tạo ra file PNG (kiểm tra output module PNG Sequence).');
  return files[0].fsName;
}
