// 通用 HTTP 执行器：从配置读 baseUrl / token 文件 / header 名，不硬编码环境信息
import fs from 'node:fs';
import path from 'node:path';

export async function callHttp(cfg, { method = 'GET', path: urlPath = '', body, headers = {} } = {}) {
  const base = cfg.baseUrl || '';
  const tokenFile = cfg.tokenFile ? path.resolve(cfg.root || process.cwd(), cfg.tokenFile) : '';
  const token = tokenFile && fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8').trim() : (cfg.token || '');
  const h = { 'Content-Type': 'application/json', ...(cfg.headers || {}), ...headers };
  if (token) h[cfg.tokenHeader || 'token'] = token;
  const res = await fetch(base.replace(/\/+$/, '') + '/' + String(urlPath).replace(/^\/+/, ''), {
    method, headers: h, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, ok: res.ok, data, request: { method, path: urlPath, body } };
}
