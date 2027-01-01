// 海天环境凭据复用探测：用已配置档位的账号/密码试连海天 API 与 DB（不打印明文）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(fs.readFileSync(path.resolve(HERE, '../../config/caselib.config.json'), 'utf8'));
const src = CONFIG.profiles['ctrm-full'];
const apiBase = 'http://public.inner.ai-xinke.com/trial-ctrm-api';

const result = { api: {}, db: {} };

// 1) API 登录
try {
  const r = await fetch(`${apiBase}/huanghe/user/userLogin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: src.systems.CTRM.auth.account, password: src.systems.CTRM.auth.password, systemId: 1 }),
  });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  result.api = {
    status: r.status,
    code: j?.code ?? j?.status,
    msg: j?.msg ?? j?.message,
    hasToken: !!(j?.data?.token || j?.token || j?.data?.access_token),
    dataKeys: j?.data && typeof j.data === 'object' ? Object.keys(j.data) : [],
    preview: text.slice(0, 300),
  };
} catch (e) { result.api = { error: String(e.message || e) }; }

// 2) DB 连接（复用 ctrm-full 的 root 密码）
try {
  const c = await mysql.createConnection({
    host: src.db.host, port: src.db.port, user: src.db.user,
    password: src.db.password, database: 'haitian-ctrm', charset: 'utf8mb4',
  });
  const [rows] = await c.query('SELECT COUNT(*) AS tables_n FROM information_schema.tables WHERE table_schema=?', ['haitian-ctrm']);
  result.db = { ok: true, tables: rows[0].tables_n };
  await c.end();
} catch (e) { result.db = { ok: false, error: String(e.message || e) }; }

console.log(JSON.stringify(result, null, 2));
