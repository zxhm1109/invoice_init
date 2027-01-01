// 海天主数据录入 · 第一步：表单结构探测（只读）
// 逐页打开主数据页面，点新增按钮，抓弹窗表单 label/控件类型，落 JSON 供录入脚本取数。
// 用法：CASELIB_PROFILE=haitian-full node tools/haitian/md_probe.mjs [--out=<json路径>]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { openUi } from '../regression/ui_layer.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const outArg = (argv.find(a => a.startsWith('--out=')) || '').slice(6);
const OUT = outArg || path.join(HERE, 'md_probe_result.json');

const PAGES = [
  { key: 'brand', name: '品牌', href: '/setting/basic/brand' },
  { key: 'modelSpec', name: '型号规格', href: '/setting/basic/model-spec' },
  { key: 'unit', name: '单位', href: '/setting/basic/unit' },
  { key: 'currency', name: '币别', href: '/setting/basic/currency' },
  { key: 'exchangeRate', name: '汇率', href: '/setting/basic/exchange-rate' },
  { key: 'contractMonth', name: '合约月', href: '/setting/basic/contract-month' },
  { key: 'logisticsCompany', name: '物流公司', href: '/setting/basic/logisticsCompany' },
  { key: 'category', name: '品类', href: '/setting/basic/category' },
  { key: 'warehouse', name: '仓库', href: '/setting/common/warehouse' },
  { key: 'location', name: '库位', href: '/setting/common/location' },
  { key: 'goods', name: '商品', href: '/setting/common/goods' },
  { key: 'marketPrice', name: '市场价格', href: '/setting/common/marketPrice' },
  { key: 'quote', name: '报价', href: '/setting/common/quote' },
  { key: 'corporation', name: '公司主体', href: '/setting/common/corporation' },
  { key: 'group', name: '集团', href: '/setting/client_manage/group' },
  { key: 'customer', name: '客户', href: '/setting/client_manage/customer' },
  { key: 'whitelist', name: '白名单', href: '/setting/client_manage/whitelist' },
  { key: 'blacklist', name: '黑名单', href: '/setting/client_manage/blacklist' },
  { key: 'bankAccount', name: '银行账户', href: '/setting/client_manage/businessBankAccount' },
];

const ADD_RE = /^(新增|添加|新建|录入)$/;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const ui = await openUi();
const home = await ui.gotoHome();
if (!home) { console.error('UI 登录态失效'); process.exit(1); }
console.log('UI ready:', home.replace(/\s+/g, ' ').slice(0, 60));

const results = [];
for (const p of PAGES) {
  const rec = { key: p.key, name: p.name, href: p.href, ok: false };
  try {
    await ui.nav('基础设置', p.href);
    rec.ok = true;
    rec.pageText = (await ui.text()).slice(0, 400).replace(/\s+/g, ' ');
    // 找页面级新增按钮（排除表头查询区）
    const btns = ui.page.locator('button:visible');
    const n = await btns.count();
    const texts = [];
    for (let i = 0; i < n; i++) texts.push((await btns.nth(i).innerText()).trim());
    rec.buttons = texts.filter(Boolean);
    const addIdx = texts.findIndex(t => ADD_RE.test(t));
    rec.addButton = addIdx >= 0 ? texts[addIdx] : null;
    if (addIdx >= 0) {
      await btns.nth(addIdx).click();
      // 等弹窗/抽屉出现
      const end = Date.now() + 8000;
      let dlg = null;
      while (Date.now() < end && !dlg) {
        dlg = await ui.page.evaluate(() => {
          const els = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(x => x.offsetParent);
          return els.length ? true : false;
        });
        if (!dlg) await sleep(300);
      }
      if (dlg) {
        await sleep(800);
        rec.form = await ui.page.evaluate(() => {
          const host = [...document.querySelectorAll('.el-dialog, .el-drawer')].filter(x => x.offsetParent)[0];
          if (!host) return null;
          const items = [...host.querySelectorAll('.el-form-item')];
          const dlgBtns = [...host.querySelectorAll('button')].map(b => (b.innerText || '').trim()).filter(Boolean);
          return {
            title: (host.querySelector('.el-dialog__title, .el-drawer__title')?.innerText || '').trim(),
            buttons: dlgBtns,
            fields: items.map(it => {
              const label = (it.querySelector('.el-form-item__label')?.innerText || '').trim();
              const required = !!it.querySelector('.el-form-item.is-required') || it.classList.contains('is-required');
              const input = it.querySelector('input, textarea');
              const placeholder = input?.placeholder || '';
              let type = 'text';
              if (it.querySelector('textarea')) type = 'textarea';
              else if (it.querySelector('.el-select')) type = 'select';
              else if (it.querySelector('.el-date-editor')) type = 'date';
              else if (it.querySelector('.el-cascader')) type = 'cascader';
              else if (it.querySelector('.el-radio')) type = 'radio';
              else if (it.querySelector('.el-switch')) type = 'switch';
              else if (it.querySelector('.el-upload')) type = 'upload';
              else if (it.querySelector('.el-input-number')) type = 'number';
              else if (it.querySelector('input[type="number"]')) type = 'number';
              return { label, required, type, placeholder };
            }).filter(f => f.label),
          };
        });
        // 关闭弹窗（点取消或 ESC）
        const cancel = ui.page.locator('.el-dialog button:has-text("取 消"), .el-dialog button:has-text("取消"), .el-drawer button:has-text("取 消"), .el-drawer button:has-text("取消")').first();
        if (await cancel.count()) await cancel.click().catch(() => {});
        else await ui.page.keyboard.press('Escape').catch(() => {});
        await sleep(400);
      } else {
        rec.formError = '点击新增后未出现弹窗/抽屉';
      }
    }
  } catch (e) {
    rec.error = String(e.message || e).slice(0, 300);
    await ui.snapshot('probe-' + p.key, path.join(HERE, 'probe-fail')).catch(() => {});
  }
  results.push(rec);
  console.log(`${rec.ok ? 'OK ' : 'ERR'} ${p.name} ${rec.error || ''} fields=${rec.form ? rec.form.fields.map(f => (f.required ? '*' : '') + f.label + ':' + f.type).join(', ') : '-'}`);
}
await ui.close();
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
console.log('探测完成 →', OUT);
