// 哈希真源（唯一实现）：全部按原始字节流计算 SHA256
// 依据：S1 —— token.mjs / review.mjs 曾用 update(String(buffer)) 强转 UTF-8，
// 导致 PNG 等二进制文件的摘要与 sha256sum 不一致，证据门禁名实不符。
// 任何哈希需求必须从本模块导入，禁止各自实现。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 文本/JSON 摘要（结构化数据用）
export function shaText(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

// 原始字节流摘要：与 sha256sum 完全一致（二进制安全）
export function sha256Buf(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function hashFile(file) {
  return sha256Buf(fs.readFileSync(file));
}

// 目录指纹树：相对路径（POSIX 风格）→ 字节流 SHA256
// S4：限额 fail-closed——超限直接报错而不是静默截断；截断产生的"完整指纹"会留下篡改窗口。
export function hashTree(dir, { maxFiles = 5000, maxTotalBytes = 256 * 1024 * 1024 } = {}) {
  if (!fs.existsSync(dir)) return {};
  const out = {};
  let totalBytes = 0;
  const walk = d => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      const st = fs.statSync(p);
      if (st.isDirectory()) { walk(p); continue; }
      if (Object.keys(out).length >= maxFiles) {
        throw new Error(`HASH_TREE_LIMIT_EXCEEDED：${dir} 文件数超过上限 ${maxFiles}，指纹拒绝生成（fail-closed，不做静默截断）`);
      }
      totalBytes += st.size;
      if (totalBytes > maxTotalBytes) {
        throw new Error(`HASH_TREE_LIMIT_EXCEEDED：${dir} 总字节数超过上限 ${maxTotalBytes}，指纹拒绝生成（fail-closed，不做静默截断）`);
      }
      out[path.relative(dir, p).replace(/\\/g, '/')] = hashFile(p);
    }
  };
  walk(dir);
  return out;
}

// 片段库指纹树（B4）：steps/index.json + 全部登记的 impl 实现，
// 纳入用例签名与执行令牌钉扎，防「人工放行后替换执行代码」。
// 参数 root = 知识库根（即 <root>/steps/index.json）；impl 越出根的不纳入（resolveSteps 会拒绝加载）。
// steps/index.json 不存在时返回 {}（该轮次未使用片段库，签名/令牌行为与旧版完全一致）。
export function stepsTree(root) {
  const out = {};
  const idxPath = path.join(root, 'steps', 'index.json');
  if (!fs.existsSync(idxPath)) return out;
  out['steps/index.json'] = hashFile(idxPath);
  let idx;
  try { idx = JSON.parse(fs.readFileSync(idxPath, 'utf8')); } catch { return out; }
  const base = path.resolve(root);
  for (const [id, e] of Object.entries(idx.steps || {})) {
    if (!e?.impl) continue;
    const implPath = path.resolve(root, e.impl);
    if (implPath !== base && !implPath.startsWith(base + path.sep)) continue;
    if (fs.existsSync(implPath)) out[`steps/${id}`] = hashFile(implPath);
  }
  return out;
}
