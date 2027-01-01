// 海天 CTRM 登录态刷新（AITF guard 白名单入口 refresh_auth.mjs）
// 仅调用登录接口并更新 raw/haitian_auth.json，不触碰任何业务数据。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CASELIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cfg = JSON.parse(fs.readFileSync(path.join(CASELIB, 'config/caselib.config.json'), 'utf8'))
  .profiles['haitian-full'].systems.CTRM;
const authCfg = cfg.auth;
const authFile = path.join(CASELIB, authCfg.file);

const r = await fetch(cfg.api + '/huanghe/user/userLogin', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json;charset=utf-8' },
  body: JSON.stringify({ account: authCfg.account, password: authCfg.password, systemId: authCfg.systemId || 1 }),
  signal: AbortSignal.timeout(20000),
});
const j = await r.json();
const d = j?.data || {};
const token = d.token || d.user?.token;
if (!token) {
  console.error('登录失败:', JSON.stringify(j).slice(0, 300));
  process.exit(1);
}
let prev = {};
try { prev = JSON.parse(fs.readFileSync(authFile, 'utf8')); } catch {}
const next = { ...prev, ...d, token, account: authCfg.account, systemId: authCfg.systemId || 1 };
delete next.password;
fs.writeFileSync(authFile, JSON.stringify(next, null, 2) + '\n', 'utf8');
// 只同步海天独立登录态（禁止污染甲农 raw/ui_auth.json 与 raw/uistate/logged.json）：
// 海天 API 读 raw/haitian_auth.json；海天真实浏览器 UI 读 raw/uistate/haitian_logged.json。
// 此前只同步 logged.json（efunong 域名）导致海天 UI 长期使用过期 JWT，页面弹「登录状态已过期」。
const uiState = path.join(CASELIB, 'raw/uistate/haitian_logged.json');
if (fs.existsSync(uiState)) {
  const st = JSON.parse(fs.readFileSync(uiState, 'utf8'));
  const domain = 'public.inner.ai-xinke.com';
  for (const c of st.cookies || []) {
    c.domain = domain;
    if (c.name === 'Admin-Token') c.value = token;
    if (c.name === 'Admin-UserId') c.value = String(next.id ?? '2');
    if (c.name === 'Admin-userName') c.value = String(next.account ?? authCfg.account);
  }
  if (!(st.cookies || []).some(c => c.name === 'Admin-Token')) {
    st.cookies = [...(st.cookies || []), { name: 'Admin-Token', value: token, domain, path: '/' }];
  }
  st.origins = [{ origin: `http://${domain}`, localStorage: [], sessionStorage: [] }];
  fs.writeFileSync(uiState, JSON.stringify(st, null, 2), 'utf8');
}
const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
console.log('登录态已刷新:', new Date(payload.exp * 1000).toLocaleString('zh-CN'), 'account=', payload.account || authCfg.account, '（含 haitian_auth.json / haitian_logged.json 同步）');
