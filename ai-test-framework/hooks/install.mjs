// 安装 AITF 收口守卫到 WorkBuddy hooks（用户级 + 项目级）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const hookScript = path.join(here, 'aitf_guard.mjs').replace(/\\/g, '/');
const hookCmd = `node "${hookScript}"`;
const matcher = 'Bash|PowerShell';
const hooks = { PreToolUse: [{ matcher, hooks: [{ type: 'command', command: hookCmd, timeout: 10 }] }] };

const userFile = 'C:/Users/admin1/.codebuddy/settings.json';
const u = JSON.parse(fs.readFileSync(userFile, 'utf8'));
u.hooks = hooks;
fs.writeFileSync(userFile, JSON.stringify(u, null, 2), 'utf8');

const projDir = path.join(root, '.codebuddy');
fs.mkdirSync(projDir, { recursive: true });
fs.writeFileSync(path.join(projDir, 'settings.json'), JSON.stringify({ hooks }, null, 2), 'utf8');
console.log('installed ->', userFile);
console.log('installed ->', path.join(projDir, 'settings.json'));

// WorkBuddy 桌面端用户级配置目录（~/.workbuddy/settings.json）：合并写入 hooks，保留其它键
const wbFile = 'C:/Users/admin1/.workbuddy/settings.json';
if (fs.existsSync(wbFile)) {
  const wb = JSON.parse(fs.readFileSync(wbFile, 'utf8'));
  wb.hooks = hooks;
  fs.writeFileSync(wbFile, JSON.stringify(wb, null, 2), 'utf8');
  console.log('installed ->', wbFile);
}

// WorkBuddy 桌面端项目级：工作区根目录 .workbuddy/settings.json
const wbProj = path.join(root, '.workbuddy', 'settings.json');
fs.writeFileSync(wbProj, JSON.stringify({ hooks }, null, 2), 'utf8');
console.log('installed ->', wbProj);
