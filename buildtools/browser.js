import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { application } from '../station/server.js';
import { instrument } from './profile.js';

const action=(page,name) => page.getByRole('button',{ name,exact:true });
const heading=(page,name) => page.getByRole('heading',{ name,exact:true });
const ready=(page,version) => page.locator('[data-sequence="'+version+'"]').waitFor();
// reveal 面板跨步骤保持展开：按钮隐藏说明已打开，此时点击应跳过。
async function openReveal(page,name) {
  const button=action(page,name);
  if (await button.count() && await button.isVisible().catch(() => false)) await button.click();
}

async function get(origin,path) {
  const response=await fetch(origin+'/api/'+path);
  assert.equal(response.status,200,path);
  return response.json();
}
async function booking(client,origin) {
  await client.step('游客手机冷开',async page => {
    await page.goto(origin);
    await ready(page,0);
    await heading(page,'归途步道服务台').waitFor();
    await action(page,'选择青石观景道').waitFor();
  },true);
  await client.step('选时段按需打开告知',async page => {
    await action(page,'选择青石观景道').click();
    await action(page,'查阅完整安全告知').click();
    await heading(page,'青石观景道 · 安全告知').waitFor();
    await page.getByLabel('团队人数').fill('4');
    await page.getByLabel('最小年龄').fill('17');
    await page.getByLabel('团队简称').fill('晨行队');
    await page.getByLabel('已确认安全告知').check();
  });
  await client.step('原预约回执丢失后的重试',async page => {
    let key;
    await page.route('**/api/operate',async route => {
      key=route.request().headers()['x-operation-id'];
      const response=await route.fetch();
      assert.equal(response.status(),201);
      await route.abort('connectionreset');
    },{ times:1 });
    await action(page,'确认预约').click();
    await action(page,'重试原办理').waitFor();
    const next=page.waitForResponse(response => response.url().endsWith('/api/operate'));
    await action(page,'重试原办理').click();
    const response=await next;
    assert.equal(response.status(),200);
    assert.equal(response.request().headers()['x-operation-id'],key);
    await ready(page,1);
    await heading(page,'预约有效').waitFor();
  });
}
async function admit(entrance,origin) {
  await entrance.step('现场打开入场核验',async page => {
    await page.goto(origin+'/entry');
    await ready(page,1);
    await action(page,'办理 T0001').click();
    await page.getByLabel('办理分钟').fill('510');
    await page.getByLabel('现场人数').fill('3');
    await page.getByLabel('现场说明').fill('现场核对');
    await action(page,'确认入场').click();
    await page.getByRole('alert').filter({ hasText:'现场人数与预约不一致' }).waitFor();
    await page.getByLabel('现场人数').fill('4');
    await action(page,'确认入场').click();
    await ready(page,2);
    await page.getByText('当前没有待办团队。').waitFor();
  },true);
}
async function closure(ops,origin) {
  await ops.step('关闭后仍需核对在途',async page => {
    await page.goto(origin+'/control');
    await ready(page,2);
    await page.getByLabel('步道',{ exact:true }).selectOption('ridge');
    await page.getByLabel('调整依据').fill('合成天气提示');
    await page.getByLabel('操作分钟').fill('520');
    await action(page,'发布开放说明').click();
    await ready(page,3);
    await page.getByLabel('推进分钟').fill('670');
    await action(page,'推进现场时钟').click();
    await ready(page,4);
  },true);
  await ops.step('打开未归还和时间曲线',async page => {
    await action(page,'核对尚未归还团队').click();
    await page.getByRole('table',{ name:'尚未归还团队' }).getByText('10 分钟').waitFor();
    await action(page,'查看入离场变化').click();
    await action(page,'渲染在途曲线').click();
    await page.locator('canvas').waitFor();
  });
}
async function returned(exit,origin) {
  await exit.step('关闭步道仍可确认全员归还',async page => {
    await page.goto(origin+'/return');
    await ready(page,4);
    await action(page,'办理 T0001').click();
    await page.getByLabel('归还情形').selectOption('early');
    await page.getByLabel('现场说明').fill('全员按现场要求折返归还');
    await page.getByLabel('办理分钟').fill('675');
    await action(page,'确认归还').click();
    await ready(page,5);
    await page.getByText('当前没有待办团队。').waitFor();
  },true);
}
async function finishAudit(ops,origin) {
  let csv;
  await ops.step('旧版核对和实际归还归属',async page => {
    await action(page,'检查名额和现场计数').click();
    await page.getByLabel('核验步道').selectOption('ridge');
    await page.getByRole('table',{ name:'分段名额核对' }).waitFor();
    await action(page,'核对逐次入离场').click();
    await page.getByRole('table',{ name:'逐次入离场' }).getByText('T0001').waitFor();
    const start=page.waitForEvent('download');
    await page.getByRole('link',{ name:'下载本版 CSV' }).click();
    const download=await start;
    const pieces=[];
    for await (const portion of await download.createReadStream()) pieces.push(portion);
    csv=Buffer.concat(pieces).toString();
    assert.ok(csv.includes('"4","演练分钟","670"'));
    await action(page,'刷新当班记录').click();
    await ready(page,5);
    await action(page,'翻阅当班原据').click();
    await page.getByRole('table',{ name:'现场原据' }).getByText('归还',{ exact:true }).waitFor();
  });
  const frozen=await get(origin,'report?version=4');
  const current=await get(origin,'report');
  const check=await get(origin,'reconcile?route=ridge');
  assert.equal(frozen.totals.inside,4);
  assert.equal(frozen.totals.late,4);
  assert.equal(current.totals.inside,0);
  assert.equal(current.totals.returned,4);
  assert.equal(current.totals.early,4);
  assert.deepEqual(check.routes[0].entries.map(row => row.running),[4,0]);
  assert.equal(check.routes[0].returnedLate[0].delay,15);
  return { csv,current,frozen,check };
}
async function amendAndCompare(ops,origin) {
  let evidence=[];
  await ops.step('运营台核定实际归还时间并保留原登记',async page => {
    await page.getByLabel('核定预约号').fill('T0001');
    await action(page,'查证原号登记').click();
    await page.getByText('原登记归还').waitFor();
    await page.getByLabel('核定实际归还分钟').fill('655');
    await page.getByLabel('核定更正理由').fill('归还台事后核实，团队在约定时间内已回来');
    await page.getByLabel('核定办理分钟').fill('700');
    await action(page,'提交归还时间核定').click();
    await ready(page,6);
    // 没有产生第二次归还：已归还仍是 4，在途为 0。
    const live=await get(origin,'report');
    assert.equal(live.totals.returned,4);
    assert.equal(live.totals.inside,0);
    const detail=await get(origin,'record?id=T0001');
    assert.equal(detail.registeredReturn,675);
    assert.equal(detail.actualReturn,655);
    assert.equal(detail.revised,true);
    const revisions=await get(origin,'revisions');
    assert.equal(revisions.rows.at(-1).corrected,true);
    assert.ok(!JSON.stringify(revisions).includes('事后核实'));
  });
  await ops.step('慢网下切换发布版与核定版，摘要证据曲线CSV各取同一版',async page => {
    // 先钉在第 4 版（在途逾期的冻结发布版）。
    await page.getByLabel('查阅版次').selectOption('4');
    await page.locator('[data-scope-sequence="4"]').waitFor();
    await openReveal(page,'核对尚未归还团队');
    await page.getByRole('table',{ name:'尚未归还团队' }).getByText('10 分钟').waitFor();
    await openReveal(page,'查看入离场变化');
    await action(page,'渲染在途曲线').click();
    await page.locator('canvas').waitFor();
    // 模拟第 4 版的在途接口慢返回：先放行拦截、切到第 6 版，再让旧请求 resolve，
    // 旧响应因版次代号过期必须被丢弃，不能覆盖当前选择。
    let releaseOld;
    const gate=new Promise(resolve => { releaseOld=resolve; });
    await page.route('**/api/pending?version=4**',async route => {
      await gate;
      route.continue();
    });
    await page.getByLabel('查阅版次').selectOption('6');
    await page.locator('[data-scope-sequence="6"]').waitFor();
    releaseOld();
    await page.waitForTimeout(400);
    // 选定第 6 版后，未归还面板应为空，且没有混入第 4 版的“10 分钟”。
    await page.getByText('此版没有未归还团队。').waitFor();
    assert.equal(await page.getByText('10 分钟').count(),0);
    await page.unroute('**/api/pending?version=4**');
    // 核定版的逐次入离场以 655 为归还时点并标注核定。
    await openReveal(page,'检查名额和现场计数');
    await page.getByLabel('核验步道').selectOption('ridge');
    await action(page,'核对逐次入离场').click();
    const entries=page.getByRole('table',{ name:'逐次入离场' });
    await entries.getByText('核定').waitFor();
    // 原据分页包含“归还核定”事件且带核定分钟。
    await openReveal(page,'翻阅当班原据');
    await page.getByRole('table',{ name:'现场原据' }).getByText('归还核定').waitFor();
    evidence=await page.evaluate(() => performance.getEntriesByType('resource')
      .map(row => ({ path:new URL(row.name).pathname,query:new URL(row.name).search,
        bytes:row.encodedBodySize,wire:row.transferSize })));
    // 核定理由正文只随 record/evidence 等查证接口送达，不进 report/revisions 首屏。
    const summaryBodies=await Promise.all(['report?version=6','revisions'].map(path =>
      fetch(origin+'/api/'+path).then(response => response.text())));
    assert.ok(summaryBodies.every(text => !text.includes('事后核实')));
    const csvText=await (await fetch(origin+'/api/report.csv?version=6')).text();
    const oldCsv=await (await fetch(origin+'/api/report.csv?version=4')).text();
    assert.ok(csvText.includes('"核对版次","6"'));
    assert.ok(oldCsv.includes('"核对版次","4"'));
    assert.notEqual(csvText,oldCsv);
    return { evidence,csvText,oldCsv };
  });
  const corrected=await get(origin,'reconcile?route=ridge&version=6');
  assert.deepEqual(corrected.routes[0].entries.map(row => [row.minute,row.revised]),
    [[510,false],[655,true]]);
  assert.equal(corrected.routes[0].returnedLate.length,0);
  const series=await get(origin,'series?route=ridge&version=6');
  assert.equal(series.bins.find(row => row.start === 645).removed,4);
  return { corrected,series,evidence };
}
async function run(browser,mode) {
  const server=application(resolve('dist',mode));
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const clients=[];
  try {
    for (const mobile of [true,false,false,false]) clients.push(await instrument(browser,mobile));
    const [visitor,entry,ops,exit]=clients;
    await booking(visitor,base);
    await admit(entry,base);
    await closure(ops,base);
    await visitor.step('住户核对关闭告知',async page => {
      await action(page,'刷新预约状态').click();
      await ready(page,4);
      await heading(page,'在途').waitFor();
      await page.getByText('步道暂缓开放。合成天气提示').waitFor();
    });
    await returned(exit,base);
    await visitor.step('重新打开原凭证',async page => {
      await page.reload();
      await ready(page,5);
      await heading(page,'已归还').waitFor();
    },true);
    const result=await finishAudit(ops,base);
    const amended=await amendAndCompare(ops,base);
    const profiles=await Promise.all(clients.map(client => client.finish()));
    for (const profile of profiles) {
      assert.deepEqual(profile.faults,[]);
      assert.ok(profile.coverage.length);
      assert.ok(profile.phases.every(row => !row.overflow));
    }
    return { result,amended,profiles };
  } finally {
    await Promise.all(clients.map(client => client.close()));
    await new Promise(resolve => server.close(resolve));
  }
}
function validateSplit(manifest,data) {
  const first=data.profiles[0].phases[0];
  const requested=new Set(first.scripts.rows.map(row => row.path));
  const sources=manifest.scripts.filter(row => requested.has(row.url)).flatMap(row => row.sources);
  assert.ok(sources.includes('web/book.js'));
  // 运营、核定、版本目录、原据、曲线等都按需加载，不进首屏脚本。
  assert.ok(!sources.some(path =>
    /\/(gate|control|journal|chart|notice|reconcile|amend|versions|selection|pending|trend)\.js$/.test(path)));
  assert.ok(data.profiles[0].phases[1].scripts.rows.some(row => row.path.includes('/notice-')));
  const trend=data.profiles[2].phases[1].scripts.rows;
  assert.ok(trend.some(row => row.path.includes('/chart-')));
  assert.ok(trend.some(row => row.path.includes('/pending-')));
  // 首屏选定报告所需脚本正文不超过 18 KiB（以构建清单的初始依赖图为准）。
  assert.ok(manifest.initial.bytes <= 18*1024,'首屏脚本正文 '+manifest.initial.bytes+' 超过 18 KiB');
}
const browser=await chromium.launch({ args:['--no-sandbox','--disable-dev-shm-usage'] });
try {
  const manifest=JSON.parse(await readFile('dist/split/manifest.json','utf8'));
  const split=await run(browser,'split');
  const single=await run(browser,'single');
  assert.deepEqual(split.result,single.result);
  // 两套构建的核定业务结论必须一致（资源计时数据不参与比较）。
  assert.deepEqual(split.amended.corrected,single.amended.corrected);
  assert.deepEqual(split.amended.series,single.amended.series);
  validateSplit(manifest,split);
  const first=split.profiles[0].phases[0].scripts.bytes;
  const all=single.profiles[0].phases[0].scripts.bytes;
  assert.ok(first < all*.75);
  assert.ok(first <= 18*1024);
  console.log(JSON.stringify({ chromium:browser.version(),coldScript:{ split:first,single:all },
    split:split.profiles,single:single.profiles,result:split.result,amended:split.amended },null,2));
} finally { await browser.close(); }
