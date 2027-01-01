// 最近一周提交 · 全量回归（接口层 + UI层），测试环境，四段断言留痕
import { chromium } from 'playwright-core';
import fs from 'fs';
import crypto from 'crypto';
import { HERE as CONFIG_HERE, WEB, API as apiBase, token as cfgToken, uiStatePath, chromePath } from './lib/config.mjs';
const HERE = CONFIG_HERE.replace(/\\/g, '/');
const API = apiBase();
const BASE = WEB();
const CHROME = chromePath();
const TS=new Date().toISOString().replace(/[-:T]/g,'').slice(0,14);
const OUT=HERE+'/reports/weekly-full-'+TS;fs.mkdirSync(OUT,{recursive:true});
const LOG=OUT+'/exec.log';
const say=(...a)=>{const s=a.join(' ');console.log(s);fs.appendFileSync(LOG,s+'\n');};
let PASS=0,FAIL=0,DEFECT=0;
const assert=(n,ok,act)=>{say(`  [${n}] ${ok?'PASS':'FAIL'} | ${act}`);ok?PASS++:FAIL++;};
const hash=crypto.createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex');
const tok = cfgToken();
const H={token:tok,'Content-Type':'application/json'};
const post=(p,b)=>fetch(API+p,{method:'POST',headers:H,body:JSON.stringify(b)}).then(r=>r.json());
const get=(p,q)=>fetch(API+p+'?'+new URLSearchParams(q).toString(),{headers:H}).then(r=>r.json());

say('# ===== 最近一周提交 · 全量回归（测试环境）=====');
say('# 时间:',new Date().toISOString());
say('# 分支: 后端 feature_20260929 / 前端 dev_jianong_delivery');
say('# 脚本SHA256:',hash);

// ===== A 合同来源筛选 =====
say('\n## A 合同来源筛选（c12e0a2+80a99180）');
const a={};
for(const cs of [null,1,2,3,4,5]){const c={salesType:1,status:5};if(cs!==null)c.contractSource=cs;const j=await post('/huanghe/contract/query',{pageNo:1,pageSize:3,condition:c});a[cs??'all']=j.totalCount;say(`  source=${cs??'all'} total=${j.totalCount}`);}
assert('A1 各来源过滤生效且计数不同',a[1]!==a[2]&&a[2]!==a[3]&&a[1]+a[2]+a[3]+a[4]+a[5]===a.all,`1=${a[1]} 2=${a[2]} 3=${a[3]} 4=${a[4]} 5=${a[5]} all=${a.all}`);
for(const cs of [1,2]){const j=await post('/huanghe/contract/query',{pageNo:1,pageSize:10,condition:{salesType:1,status:5,contractSource:cs}});const d=j.data?.list||j.data?.records||(Array.isArray(j.data)?j.data:[]);assert(`A2 来源${cs}结果行值一致`,d.length>0&&d.every(x=>Number(x.contractSource)===cs),`${JSON.stringify(d.map(x=>x.contractSource))}`);}
fs.writeFileSync(OUT+'/A.json',JSON.stringify(a,null,2));

// ===== B 销售合同筛选项 =====
say('\n## B 销售合同筛选项（5aedc59a）');
const b1=await post('/huanghe/contract/query',{pageNo:1,pageSize:3,condition:{salesType:2,contractCode:'HT2026'}});
const b2=await post('/huanghe/contract/query',{pageNo:1,pageSize:3,condition:{salesType:2,relationCode:'HT2026'}});
assert('B1 contractCode筛选',b1.code===0&&b1.totalCount>0,`total=${b1.totalCount}`);
assert('B2 relationCode筛选',b2.code===0&&b2.totalCount>0,`total=${b2.totalCount}`);
const BE='HT2026112014224001-04';
const b3=await post('/huanghe/contract/query',{pageNo:1,pageSize:5,condition:{salesType:2,contractCode:BE}});
const br=b3.data?.list||b3.data?.records||(Array.isArray(b3.data)?b3.data:[]);
assert('B3 精确匹配收敛',br.length===1&&br[0].contractCode===BE,`rows=${br.length} code=${br[0]?.contractCode}`);
fs.writeFileSync(OUT+'/B.json',JSON.stringify({c:b1.totalCount,r:b2.totalCount,e:b3.totalCount},null,2));

// ===== E 单合同PDF重生成 =====
say('\n## E 单合同PDF重生成（82d3c1d）');
const e1=await get('/huanghe/agentContract/contract/regeneratePdf',{});
assert('E1 缺参403',e1.code===403&&/contractId/.test(e1.message),`code=${e1.code}`);
const e2=await get('/huanghe/agentContract/contract/regeneratePdf',{contractId:0});
assert('E2 非法ID返回false',e2.code===0&&e2.data===false,`data=${e2.data}`);
const e3=await get('/huanghe/agentContract/contract/regeneratePdf',{contractId:238278});
assert('E3 有效合同返回true',e3.code===0&&e3.data===true,`data=${e3.data}`);
fs.writeFileSync(OUT+'/E.json',JSON.stringify({e1:e1.code,e2:e2.data,e3:e3.data},null,2));

// ===== UI层 C/D =====
say('\n## UI层（playwright-core headless）');
const st=JSON.parse(fs.readFileSync(uiStatePath(),'utf8'));
const browser=await chromium.launch({executablePath:CHROME,headless:true});
try{
  const ctx=await browser.newContext({viewport:{width:1600,height:900}});
  await ctx.addCookies(st.cookies.map(c=>({name:c.name,value:c.value,domain:c.domain,path:c.path||'/',expires:c.expires===-1?-1:c.expires})));
  const page=await ctx.newPage();
  await page.goto(BASE+'/index',{waitUntil:'domcontentloaded'});await page.waitForTimeout(2000);
  const logged=(await page.locator('body').innerText()).includes('欢迎');
  assert('UI0 登录态',logged,'欢迎='+logged);

  // D 提货订单页列
  await page.getByRole('tab',{name:/提货/}).first().click();await page.waitForTimeout(3500);
  await page.getByRole('link',{name:'提货订单'}).first().click();await page.waitForTimeout(4000);
  const ths=(await page.locator('th .cell').allInnerTexts()).map(x=>x.trim());
  assert('D1 表头含销售平台/客户',ths.includes('销售平台')&&ths.includes('客户'),`含=${ths.includes('销售平台')}/${ths.includes('客户')}`);
  assert('D2 已隐藏旧列',!['订单编码','货款金额','定金抵扣金额','结算差额'].some(x=>ths.includes(x)),`表头=${JSON.stringify(ths)}`);
  const txt=await page.locator('body').innerText();
  assert('D3 销售平台固定值渲染',txt.includes('上海甜头菜电子商务有限公司'),'含固定值='+txt.includes('上海甜头菜电子商务有限公司'));
  fs.writeFileSync(OUT+'/D-headers.json',JSON.stringify(ths,null,2));

  // C 提货结算取值（独立新 page，避免 D 段停留 deliveryOrder 子页的状态串扰）
  const cpage=await ctx.newPage();
  await cpage.goto(BASE+'/index',{waitUntil:'domcontentloaded'});await cpage.waitForTimeout(2500);
  await cpage.getByRole('tab',{name:/提货/}).first().click();await cpage.waitForTimeout(3500);
  const allTab=cpage.locator('.el-tabs__item').filter({hasText:'全部'});
  if(await allTab.count()>0){await allTab.first().click();await cpage.waitForTimeout(3500);}
  const row=cpage.locator('.el-table__body tr').filter({hasText:'4732'}).first();
  assert('C0 待结算单4732可见',await row.count()>=1,'行数='+await row.count());
  if(await row.count()>0){
    await row.locator('.el-checkbox').first().click({force:true});await cpage.waitForTimeout(500);
    await cpage.getByRole('button',{name:'批量结算'}).first().click();await cpage.waitForTimeout(2500);
    const dlg=cpage.locator('.el-dialog').filter({hasText:'提货结算'});
    assert('C1 结算弹窗打开',await dlg.count()>=1,'弹窗数='+await dlg.count());
    if(await dlg.count()>0){
      const dt=(await dlg.first().innerText()).replace(/\n/g,' | ');
      fs.writeFileSync(OUT+'/C-dialog.txt',dt);
      say('  弹窗实测: '+dt.slice(0,400));
      const numInput=dlg.first().locator('input[type=number], input.el-input__inner').first();
      const settleVal=await numInput.inputValue().catch(()=>null);
      // 旧逻辑应 fallback 到 applyNum=50；新逻辑 settleNum||0 = 0
      const expectOld=50;
      say(`  结算数量实测=${settleVal}  旧逻辑期望=${expectOld}`);
      assert('C2 首次结算数量应为50(fallback applyNum)',Number(settleVal)===expectOld,
        `实测=${settleVal} 期望=${expectOld} → ${Number(settleVal)===expectOld?'正常':'回归缺陷'}`);
      if(Number(settleVal)!==expectOld){DEFECT++;say('  ★ 确认回归缺陷：77493c63/6ae381f2 将结算数量取值改为 settleNum||0，首次结算(settleNum=0)不再 fallback 到 applyNum');}
      await cpage.screenshot({path:OUT+'/C-dialog.png'});
    }
  }
  await ctx.close();
}catch(e){say('  [UI异常] '+e.message);FAIL++;}
finally{await browser.close();say('# 浏览器已关闭（无残留）');}

say('\n===== 汇总 PASS '+PASS+' / FAIL '+FAIL+' / 确认缺陷 '+DEFECT+' =====');
say('# 证据目录: '+OUT);
fs.writeFileSync(OUT+'/summary.txt',`PASS=${PASS} FAIL=${FAIL} DEFECT=${DEFECT}\nSHA256=${hash}\n`);
process.exit(FAIL===0?0:1);
