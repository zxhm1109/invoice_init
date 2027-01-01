import { erpApiBase } from '../lib/config.mjs';
import fs from 'fs';
import path from 'path';

const STATE = path.resolve('raw/erp/state.json');
const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const DEFAULT_BASE = erpApiBase() || st.api_base.replace(/dealer-web\/$/, 'erp/');

export async function erpApi({ path: apiPath, method = 'post', data = {}, base = DEFAULT_BASE, headers = {} }) {
  const url = String(base).replace(/\/+$/, '') + '/' + String(apiPath).replace(/^\/+/, '');
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      token: st.token,
      'Auth-satoken': st.auth_satoken || st.token,
      ACCOUNTID: String(st.account_id || '1'),
      system: 'ERP',
      ...headers
    },
    body: method.toLowerCase() === 'get' ? undefined : JSON.stringify(data)
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { code: -999, raw: text.slice(0, 2000) }; }
  return { status: res.status, ...json };
}

if (process.argv[1] && process.argv[1].endsWith('erp_api.mjs')) {
  const apiPath = process.argv[2];
  const data = process.argv[3] ? JSON.parse(process.argv[3]) : {};
  const method = process.argv[4] || 'post';
  const base = process.argv[5] || DEFAULT_BASE;
  const r = await erpApi({ path: apiPath, data, method, base });
  console.log(JSON.stringify(r, null, 2).slice(0, 20000));
}
