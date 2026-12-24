// Chạy trong After Effects (ngầm). LT_JOB do host/ae.js ghi vào đầu file:
// { log, fps, sources: [{ aep, jobs: [{ out, fields: [{ label, layer, def, text }] }] }] }
(function () {
  function toFile(p) { return new File(encodeURI(p)); }
  function log(s) {
    var f = toFile(LT_JOB.log);
    f.encoding = 'UTF-8'; f.open('a'); f.write(s + '\n'); f.close();
  }
  function norm(s) { return String(s).replace(/[\r\n\u0003]+/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); }
  function key(s) { return norm(s).replace(/^#/, '').toLowerCase(); }

  // Phiên AE này phải trống: tuyệt đối không đóng project người dùng đang mở.
  if (app.project && (app.project.file || app.project.numItems > 0)) { log('BUSY'); return; }

  function texts(comp, out, seen) {
    if (seen[comp.id]) return out;
    seen[comp.id] = true;
    for (var i = 1; i <= comp.numLayers; i++) {
      var l = comp.layer(i);
      if (l instanceof TextLayer) out.push(l);
      else if (l.source instanceof CompItem) texts(l.source, out, seen);
    }
    return out;
  }
  function rootComp() {
    var best = null, score = -1;
    for (var i = 1; i <= app.project.numItems; i++) {
      var c = app.project.item(i);
      if (!(c instanceof CompItem)) continue;
      var n = (c.motionGraphicsTemplateControllerCount || 0) * 100 + (c.usedIn.length ? 0 : 10) + texts(c, [], {}).length;
      if (n > score) { score = n; best = c; }
    }
    return best;
  }
  /** Layer của từng trường: theo tên layer, rồi nhãn, rồi chữ mặc định. */
  function mapFields(layers, fields) {
    var used = {}, map = {};
    function take(test) {
      for (var f = 0; f < fields.length; f++) {
        if (map[fields[f].label]) continue;
        for (var i = 0; i < layers.length; i++) {
          if (used[i] || !test(layers[i], fields[f])) continue;
          used[i] = true; map[fields[f].label] = layers[i]; break;
        }
      }
    }
    take(function (l, f) { return f.layer && l.name === f.layer; });
    take(function (l, f) { return key(l.name) === key(f.label); });
    take(function (l, f) { return f.def && norm(l.property('Source Text').value.text) === norm(f.def); });
    return map;
  }
  function setText(layer, text) {
    var p = layer.property('Source Text'), d;
    if (!p.numKeys) { d = p.value; d.text = text; p.setValue(d); return; }
    for (var k = 1; k <= p.numKeys; k++) { d = p.keyValue(k); d.text = text; p.setValueAtKey(k, d); }
  }
  /** Chọn output QuickTime có alpha (ProRes 4444). */
  function alphaModule(om) {
    function ok() { var s = om.getSettings(GetSettingsFormat.STRING); return /quicktime/i.test(s['Format']) && /alpha/i.test(s['Channels']) && /rgb/i.test(s['Channels']); }
    var names = ['High Quality with Alpha'].concat(om.templates);
    for (var i = 0; i < names.length; i++) {
      if (/^_HIDDEN/.test(names[i])) continue;
      try { om.applyTemplate(names[i]); if (ok()) return true; } catch (e) {}
    }
    return false;
  }

  try {
    app.beginSuppressDialogs();
    log('START ' + app.version);
    for (var s = 0; s < LT_JOB.sources.length; s++) {
      var src = LT_JOB.sources[s];
      app.open(toFile(src.aep));
      var comp = rootComp();
      if (!comp) throw new Error('Template không có comp nào.');
      comp.bgColor = [0, 0, 0];   // AE trộn màu nền comp vào viền alpha; nền đen thì Resolve đọc đúng kiểu Premultiplied
      var layers = texts(comp, [], {}), map = mapFields(layers, src.jobs[0].fields);
      while (app.project.renderQueue.numItems) app.project.renderQueue.item(1).remove();
      for (var j = 0; j < src.jobs.length; j++) {
        var job = src.jobs[j], missing = [];
        for (var f = 0; f < job.fields.length; f++) {
          var fd = job.fields[f];
          if (map[fd.label]) setText(map[fd.label], fd.text); else missing.push(fd.label);
        }
        log('RENDER ' + job.id);
        var q = app.project.renderQueue.items.add(comp);
        q.timeSpanStart = 0; q.timeSpanDuration = comp.duration;
        if (LT_JOB.fps) { try { q.setSettings({ 'Use this frame rate': String(LT_JOB.fps) }); } catch (eF) {} }
        if (!alphaModule(q.outputModule(1))) throw new Error('After Effects không có output QuickTime kèm alpha.');
        q.outputModule(1).file = toFile(job.out);
        app.project.renderQueue.render();
        if (q.status !== RQItemStatus.DONE) throw new Error('After Effects render không xong.');
        q.remove();
        log('DONE ' + job.id + ' ' + encodeURIComponent(missing.join('\n')));
      }
      app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    }
    log('END');
  } catch (e) {
    log('ERR ' + encodeURIComponent(e.message + (e.line ? ' (dòng ' + e.line + ')' : '')));
    try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); } catch (e2) {}
  }
  app.quit();
})();
