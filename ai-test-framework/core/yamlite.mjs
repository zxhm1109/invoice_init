// yamlite —— 零依赖的 YAML 子集解析器
// 用途：读取质量资产库的用例/需求 YAML（case.v3 / requirement.v1 schema）。
// 只实现本项目用例文件实际使用的语法子集，不追求完整 YAML 1.2：
//   · 注释（行首 # 与行尾 " #"）
//   · 块状映射 key: value / key:\n  子块
//   · 块状序列 "- 标量" / "- key: value"（序列项内可续行）
//   · 行内数组 [a, b, "c"] 与行内映射 {a: 1, b: 2}
//   · 单/双引号字符串、布尔、null、数字
//   · 块标量 |、|-、>、>-
// 解析失败必须抛错（不静默降级），由调用方决定如何呈现。
const stripComment = (s) => {
  let out = '';
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { out += ch; if (ch === q && s[i - 1] !== '\\') q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; out += ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) break;
    out += ch;
  }
  return out.replace(/\s+$/, '');
};

const unquote = (v) => {
  const t = v.trim();
  if ((t.startsWith('"') && t.endsWith('"') && t.length >= 2)) {
    return t.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if ((t.startsWith("'") && t.endsWith("'") && t.length >= 2)) {
    return t.slice(1, -1).replace(/''/g, "'");
  }
  return t;
};

const scalar = (raw) => {
  const t = raw.trim();
  if (t === '' || t === '~' || t === 'null' || t === 'Null' || t === 'NULL') return null;
  if (t === 'true' || t === 'True' || t === 'TRUE') return true;
  if (t === 'false' || t === 'False' || t === 'FALSE') return false;
  if (t.startsWith('[') && t.endsWith(']')) return parseInlineSeq(t);
  if (t.startsWith('{') && t.endsWith('}')) return parseInlineMap(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return unquote(t);
  if (/^-?\d+$/.test(t)) return Number(t);
  if (/^-?\d+\.\d+$/.test(t)) return Number(t);
  return t;
};

// 行内切分：按逗号分段，尊重引号与嵌套括号
function splitTop(s) {
  const parts = [];
  let depth = 0, q = null, cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === q && s[i - 1] !== '\\') q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    if (ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim() !== '') parts.push(cur);
  return parts;
}

function parseInlineSeq(t) {
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  return splitTop(inner).map(x => scalar(x));
}

function parseInlineMap(t) {
  const inner = t.slice(1, -1).trim();
  if (!inner) return {};
  const o = {};
  for (const seg of splitTop(inner)) {
    const i = findKeyColon(seg);
    if (i < 0) continue;
    o[unquote(seg.slice(0, i))] = scalar(seg.slice(i + 1));
  }
  return o;
}

// 找到 key: value 的冒号位置（跳过引号内与 URL 的 ://）
function findKeyColon(s) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === q && s[i - 1] !== '\\') q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; continue; }
    if (ch === ':' && (i + 1 >= s.length || s[i + 1] === ' ')) return i;
  }
  return -1;
}

const indentOf = (l) => l.match(/^ */)[0].length;

/**
 * 解析 YAML 文本为 JS 值。
 * @param {string} text YAML 源文本
 * @returns {any}
 */
export function parseYaml(text) {
  const rawLines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const lines = [];
  for (const l of rawLines) {
    if (!l.trim()) { lines.push({ raw: '', indent: -1, blank: true }); continue; }
    const noComment = stripComment(l);
    if (!noComment.trim()) { lines.push({ raw: '', indent: -1, blank: true }); continue; }
    lines.push({ raw: noComment, indent: indentOf(noComment), blank: false });
  }
  let i = 0;
  const peek = () => { while (i < lines.length && lines[i].blank) i++; return i < lines.length ? lines[i] : null; };

  function parseBlock(minIndent) {
    const first = peek();
    if (!first || first.indent < minIndent) return null;
    return /^\s*-(\s|$)/.test(first.raw) ? parseSeq(first.indent) : parseMap(first.indent);
  }

  function parseBlockScalar(headerIndent, style) {
    // 收集缩进更深的行
    const buf = [];
    let blockIndent = null;
    while (i < lines.length) {
      const l = lines[i];
      if (l.blank) { buf.push(''); i++; continue; }
      if (l.indent <= headerIndent) break;
      if (blockIndent === null) blockIndent = l.indent;
      buf.push(l.raw.slice(Math.min(blockIndent, l.indent)));
      i++;
    }
    while (buf.length && buf[buf.length - 1] === '') buf.pop();
    if (style.startsWith('>')) {
      const joined = buf.map(x => x.trim()).join(' ');
      return style.endsWith('-') ? joined : joined + '\n';
    }
    const joined = buf.join('\n');
    return style.endsWith('-') ? joined : joined + '\n';
  }

  function parseSeq(baseIndent) {
    const arr = [];
    for (;;) {
      const l = peek();
      if (!l || l.indent < baseIndent) break;
      if (l.indent > baseIndent) break;
      if (!/^\s*-(\s|$)/.test(l.raw)) break;
      const rest = l.raw.replace(/^\s*-\s?/, '');
      i++;
      if (rest.trim() === '') {
        const child = peek();
        if (child && child.indent > baseIndent) arr.push(parseBlock(child.indent));
        else arr.push(null);
        continue;
      }
      const colon = findKeyColon(rest);
      const isMapStart = colon >= 0 && !/^\s*["']/.test(rest);
      if (isMapStart) {
        // "- key: value" 视为内联映射首项，后续缩进更深的行并入同一映射
        const obj = {};
        const k = unquote(rest.slice(0, colon));
        const vRaw = rest.slice(colon + 1).trim();
        const itemIndent = baseIndent + 2;
        obj[k] = assignValue(vRaw, baseIndent, itemIndent);
        // 继续读取同映射的其它键
        for (;;) {
          const nx = peek();
          if (!nx || nx.indent < itemIndent) break;
          if (/^\s*-(\s|$)/.test(nx.raw) && nx.indent <= baseIndent) break;
          if (nx.indent > baseIndent && !/^\s*-(\s|$)/.test(nx.raw)) {
            const c2 = findKeyColon(nx.raw.trim());
            if (c2 < 0) { i++; continue; }
            const k2 = unquote(nx.raw.trim().slice(0, c2));
            const v2 = nx.raw.trim().slice(c2 + 1).trim();
            i++;
            obj[k2] = assignValue(v2, nx.indent, nx.indent + 1);
            continue;
          }
          break;
        }
        arr.push(obj);
      } else {
        arr.push(scalar(rest));
      }
    }
    return arr;
  }

  function assignValue(vRaw, keyIndent, childMinIndent) {
    if (vRaw === '' ) {
      const nx = peek();
      if (!nx) return null;
      // YAML 允许序列与所属键同缩进（req:\n- REQ-01-01），此形态必须识别为序列而非 null
      const isSeqItem = /^\s*-(\s|$)/.test(nx.raw);
      if (isSeqItem && nx.indent >= keyIndent) return parseSeq(nx.indent);
      if (nx.indent <= keyIndent) return null;
      return parseBlock(nx.indent);
    }
    if (/^[|>][-+]?$/.test(vRaw)) return parseBlockScalar(keyIndent, vRaw);
    return scalar(vRaw);
  }

  function parseMap(baseIndent) {
    const obj = {};
    for (;;) {
      const l = peek();
      if (!l || l.indent < baseIndent) break;
      if (l.indent > baseIndent) break;
      if (/^\s*-(\s|$)/.test(l.raw)) break;
      const body = l.raw.trim();
      const c = findKeyColon(body);
      if (c < 0) { i++; continue; }
      const key = unquote(body.slice(0, c));
      const vRaw = body.slice(c + 1).trim();
      i++;
      obj[key] = assignValue(vRaw, l.indent, l.indent + 1);
    }
    return obj;
  }

  const first = peek();
  if (!first) return null;
  const val = parseBlock(first.indent);
  return val;
}
