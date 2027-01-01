// 通用文件/输入安全工具（批次 2 引入）
// B1：campaign id 白名单 + 目录包含性校验，杜绝路径穿越；
// B8：原子写（临时文件 + rename），崩溃/并发下 state.json 不出现半写。
import fs from 'node:fs';
import path from 'node:path';

// 轮次 ID 白名单：字母数字开头，仅允许 [A-Za-z0-9._-]，≤64 字符，且不得包含 ..
export const CAMPAIGN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function validCampaignId(id) {
  return typeof id === 'string' && CAMPAIGN_ID_RE.test(id) && !id.includes('..');
}

// 由合法 id 解析轮次目录；id 非法或解析结果越出 campaigns 根时返回 null（fail-closed）
export function campaignDir(root, id) {
  if (!validCampaignId(id)) return null;
  const base = path.resolve(root, 'campaigns');
  const dir = path.resolve(base, id);
  if (dir !== base && !dir.startsWith(base + path.sep)) return null;
  return dir;
}

// 原子写：先写临时文件再 rename（同目录内原子替换），任意时刻目标文件完整可解析
export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

export function writeJsonAtomic(file, obj) {
  writeTextAtomic(file, JSON.stringify(obj, null, 2) + '\n');
}

// S7：统一 JSON 读取——失败时报出具体文件与解析原因，不再裸抛无上下文的 SyntaxError；
// 文件不存在返回 def（保持既有「缺省即跳过/重建」语义）。
export function readJson(file, def = null) {
  if (!fs.existsSync(file)) return def;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`JSON 解析失败：${file} — ${e.message}（文件可能被截断或非 JSON 内容）`);
  }
}
