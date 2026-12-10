import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp,mkdir,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { application } from '../station/server.js';

const base={ action:'reserve',route:'ridge',slot:'early',people:4,youngest:20,proof:'http-visit-proof',contact:'合成核验团',confirmed:true,minute:420,sequence:0 };
async function setup(t) {
  const root=await mkdtemp(join(tmpdir(),'trail-http-'));
  const app=application(root);
  await new Promise((resolve,reject) => { app.once('error',reject); app.listen(0,'127.0.0.1',resolve); });
  t.after(async () => {
    await new Promise(resolve => app.close(resolve));
    await rm(root,{ recursive:true,force:true });
  });
  const send=(path,options) => fetch('http://127.0.0.1:'+app.address().port+path,options);
  const get=async(path,status=200,error) => {
    const response=await send('/api/'+path);
    assert.equal(response.status,status);
    const data=await response.json();
    if (error) assert.equal(data.code,error);
    return data;
  };
  return { send,get,root };
}
function post(body,id='http-operation-one') {
  return { method:'POST',headers:{ 'Content-Type':'application/json','X-Operation-Id':id },body:JSON.stringify(body) };
}
async function expect(response,status,code) {
  assert.equal(response.status,status);
  const data=await response.json();
  if (code) assert.equal(data.code,code);
  return data;
}

test('公开入口处理名额、岗位、关闭、冻结复盘的完整交错',async t => {
  const { send,get }=await setup(t);
  const start=await get('home');
  assert.equal(start.routes.find(row => row.id === 'ridge').slots[0].remaining,8);
  const create=await expect(await send('/api/operate',post(base)),201);
  assert.equal(create.id,'T0001');
  await get('visitor?id=T0001',403,'proof');
  const read=await expect(await send('/api/visitor?id=T0001',{ headers:{ 'X-Visit-Proof':base.proof } }),200);
  assert.equal(read.phase,'held');
  assert.equal(read.proof,undefined);
  const entered={ action:'admit',id:create.id,station:'entry',people:4,minute:510,sequence:1,note:'现场实际进入' };
  const done=await expect(await send('/api/operate',post(entered,'http-operation-two')),201);
  assert.equal(done.sequence,2);
  const replay=await expect(await send('/api/operate',post(entered,'http-operation-two')),200);
  assert.deepEqual(replay,done);
  await expect(await send('/api/operate',post({ ...entered,people:3 },'http-operation-two')),409,'replay');
  const close={ action:'alert',route:'ridge',station:'control',closed:true,minute:520,sequence:2,note:'合成天气' };
  await expect(await send('/api/operate',post(close,'http-operation-three')),201);
  const notice=await get('notice?route=ridge');
  assert.equal(notice.notice.closed,true);
  assert.equal(notice.notice.reason,'合成天气');
  const older=await get('report?version=1');
  assert.equal(older.totals.held,4);
  assert.equal(older.totals.inside,0);
  const live=await get('return');
  assert.equal(live.eligible[0].closed,true);
  assert.equal(live.eligible[0].readiness.ready,true);
  await expect(await send('/api/operate',post({ action:'return',id:create.id,station:'return',
    people:4,minute:530,sequence:3,note:'全团回到核验台',reason:'early' },'http-operation-four')),201);
  const original=await get('pending?version=3&route=ridge');
  assert.equal(original.rows[0].people,4);
  assert.equal((await get('pending')).rows.length,0);
  assert.equal((await get('reconcile?route=ridge')).routes[0].running,0);
  const exportFile=await send('/api/report.csv?version=3');
  assert.equal(exportFile.status,200);
  assert.match(exportFile.headers.get('content-disposition'),/trail-summary.csv/);
  const text=await exportFile.text();
  assert.match(text,/"核对版次","3"/);
  assert.match(text,/"青石观景道","4","0","4","0"/);
});

test('归还时间核定保留原登记、重算新版报告，版本目录与冻结版互不串内容',async t => {
  const { send,get }=await setup(t);
  await expect(await send('/api/operate',post(base)),201);
  await expect(await send('/api/operate',post(
    { action:'admit',id:'T0001',station:'entry',people:4,minute:510,sequence:1,note:'实际入场' },
    'http-correct-two')),201);
  // 675 才登记归还，超过 ridge early 的约定 660。
  await expect(await send('/api/operate',post(
    { action:'return',id:'T0001',station:'return',people:4,minute:675,sequence:2,note:'登记晚了',reason:'normal' },
    'http-correct-three')),201);
  const before=await get('reconcile?route=ridge');
  assert.equal(before.routes[0].returnedLate[0].delay,15);
  const frozen=await get('reconcile?route=ridge&version=3');
  // 运营核定实际 655 归还（约定时间内），办理分钟 700。
  const correction=await expect(await send('/api/operate',post(
    { action:'correct',id:'T0001',station:'control',actual:655,minute:700,sequence:3,note:'事后核实按时回来' },
    'http-correct-four')),201);
  assert.equal(correction.sequence,4);
  // 同一凭证重放仍是同一回执，不会再产生一版。
  assert.deepEqual(await expect(await send('/api/operate',post(
    { action:'correct',id:'T0001',station:'control',actual:655,minute:700,sequence:3,note:'事后核实按时回来' },
    'http-correct-four')),200),correction);
  // 非法核定被拒：实际归还不晚于入场（办理分钟与版次合规，才会走到时点校验）。
  await expect(await send('/api/operate',post(
    { action:'correct',id:'T0001',station:'control',actual:510,minute:700,sequence:4,note:'早于入场' },
    'http-correct-five')),409,'timing');
  const live=await get('report');
  assert.equal(live.totals.returned,4);
  assert.equal(live.totals.late,0);
  const after=await get('reconcile?route=ridge');
  assert.equal(after.routes[0].returnedLate.length,0);
  assert.deepEqual(after.routes[0].entries.map(row => [row.minute,row.revised]),[[510,false],[655,true]]);
  // 冻结版第 3 版仍保留登记口径的逾期 15 分钟。
  assert.equal(frozen.routes[0].returnedLate[0].delay,15);
  assert.deepEqual((await get('reconcile?route=ridge&version=3')).routes[0].returnedLate.map(row => row.delay),[15]);
  const revisions=await get('revisions');
  assert.equal(revisions.rows.length,5);
  assert.equal(revisions.rows.at(-1).corrected,true);
  assert.equal(revisions.rows.filter(row => row.corrected).length,1);
  // 版本目录不含核定理由正文。
  assert.equal(JSON.stringify(revisions).includes('事后核实'),false);
  const detail=await get('record?id=T0001');
  assert.equal(detail.registeredReturn,675);
  assert.equal(detail.actualReturn,655);
  assert.equal(detail.revised,true);
  assert.equal(detail.corrections[0].reason,'事后核实按时回来');
  // 原据分页包含核定事件且带核定分钟。
  const journal=await get('evidence?size=12');
  const mark=journal.rows.find(row => row.action === 'correct');
  assert.equal(mark.actual,655);
  assert.equal(mark.note,'事后核实按时回来');
});

test('HTTP 输入解析、拒绝与资源缓存合同',async t => {
  const { send,get,root }=await setup(t);
  await expect(await send('/api/operate',{ method:'POST',body:'普通字串' }),415,'format');
  await expect(await send('/api/operate',{ ...post(base),body:'{' }),400,'json');
  await expect(await send('/api/operate',{ ...post(base),body:'null' }),400,'json');
  await expect(await send('/api/operate',{ ...post(base),body:'[]' }),400,'json');
  await expect(await send('/api/operate',post({ ...base,contact:'过'.repeat(4000) })),413,'body');
  await expect(await send('/api/operate',post({ ...base,minute:419 })),422,'number');
  await expect(await send('/api/operate',post(base)),201);
  assert.equal((await get('home')).sequence,1);
  await get('report?version=-1',422,'number');
  await get('report?version=2',422,'number');
  await get('evidence?size=1.0',422,'number');
  await get('pending?route=unknown',404,'missing');
  await get('unavailable',404,'path');
  await expect(await send('/api/home',{ method:'POST' }),405,'method');
  await mkdir(join(root,'js'));
  await writeFile(join(root,'js/trail-sample.js'),'export const landmark = 1;');
  await writeFile(join(root,'index.html'),'<title>归途核验</title>');
  await writeFile(join(root,'style.css'),'body{margin:0}');
  for (const path of ['/','/entry','/return','/control','/record?id=T0001']) {
    const response=await send(path);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.match(await response.text(),/归途核验/);
  }
  const bundle=await send('/js/trail-sample.js');
  assert.match(bundle.headers.get('cache-control'),/immutable/);
  assert.equal(await bundle.text(),'export const landmark = 1;');
  const sheet=await send('/style.css');
  assert.equal(sheet.headers.get('content-type'),'text/css; charset=utf-8');
});
