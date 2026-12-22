// JSON tối giản cho ExtendScript (ES3 không có JSON). Dùng chung cho AE và Premiere.
// parse chỉ dùng cho dữ liệu do panel của chính plugin gửi sang.
var LTJSON = (function () {
  function esc(s) {
    var out = '"';
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i), code = s.charCodeAt(i);
      if (c === '"') out += '\\"';
      else if (c === '\\') out += '\\\\';
      else if (c === '\n') out += '\\n';
      else if (c === '\r') out += '\\r';
      else if (c === '\t') out += '\\t';
      else if (code < 32 || code > 126) {
        var hx = code.toString(16);
        while (hx.length < 4) hx = '0' + hx;
        out += '\\u' + hx;
      } else out += c;
    }
    return out + '"';
  }
  function stringify(v) {
    if (v === null || v === undefined) return 'null';
    var t = typeof v;
    if (t === 'string') return esc(v);
    if (t === 'number') return isFinite(v) ? String(v) : 'null';
    if (t === 'boolean') return v ? 'true' : 'false';
    if (v instanceof Array) {
      var a = [];
      for (var i = 0; i < v.length; i++) a.push(stringify(v[i]));
      return '[' + a.join(',') + ']';
    }
    if (t === 'object') {
      var p = [];
      for (var k in v) {
        if (v.hasOwnProperty(k) && typeof v[k] !== 'function') p.push(esc(k) + ':' + stringify(v[k]));
      }
      return '{' + p.join(',') + '}';
    }
    return 'null';
  }
  function parse(s) {
    return eval('(' + s + ')');
  }
  return { stringify: stringify, parse: parse };
})();

// Bọc mọi hàm gọi từ panel: nhận payload đã encodeURIComponent, trả về JSON {ok, data|error}.
function LT_call(fn, encodedPayload) {
  try {
    var payload = encodedPayload ? LTJSON.parse(decodeURIComponent(encodedPayload)) : {};
    return LTJSON.stringify({ ok: true, data: fn(payload) });
  } catch (e) {
    return LTJSON.stringify({ ok: false, error: String(e.message || e) + (e.line ? ' (dòng ' + e.line + ')' : '') });
  }
}
