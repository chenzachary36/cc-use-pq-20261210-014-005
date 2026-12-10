import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveReturn } from '../station/operations.js';
import { overview,pending,series } from '../station/report.js';
import { reconciliation } from '../station/audit.js';
import { record } from '../station/views.js';
import { scenario } from './fixture.js';

function returnedAt(session,id,minute) {
  return session.step('return',{ id,minute,people:session.state().groups[id].people,
    station:'return',note:'登记晚于实际归还',reason:'normal' });
}
function correct(session,id,actual,minute=actual+30,note='归还台事后核实，实际按时回来') {
  return session.step('correct',{ id,station:'control',actual,minute,note });
}

test('核定只追加更正事实，原登记保留且原号不重复计入归还',() => {
  const session=scenario();
  const id=session.reserve('ridge','early',4);
  session.admit(id,510);
  returnedAt(session,id,700);
  const before=session.state();
  assert.equal(effectiveReturn(before.groups[id]),700);
  correct(session,id,650,720);
  const after=session.state();
  const group=after.groups[id];
  assert.equal(group.phase,'returned');
  assert.equal(group.returned,700); // 原登记不动
  assert.equal(effectiveReturn(group),650); // 新核定生效
  assert.deepEqual(group.corrections,[{ returned:650,registered:700,
    reason:'归还台事后核实，实际按时回来',sequence:4 }]);
  assert.equal(overview(after).totals.returned,4); // 没有被算作归还两遍
  assert.equal(overview(after).totals.inside,0);
  assert.equal(after.events.filter(event => event.action === 'return').length,1);
  assert.equal(after.events.at(-1).action,'correct');
  assert.equal(after.events.at(-1).actual,650);
});

test('实际归还必须晚于实际入场，且不能与当前生效时间相同',() => {
  const session=scenario();
  const id=session.reserve('ridge','early',3);
  const other=session.reserve('fern','early',2);
  session.admit(id,510);
  returnedAt(session,id,700);
  session.reject('correct',{ id,station:'control',actual:510,minute:710,note:'早于入场' },'timing');
  session.reject('correct',{ id,station:'control',actual:500,minute:710,note:'更早' },'timing');
  session.reject('correct',{ id,station:'control',actual:700,minute:710,note:'没有变化' },'timing');
  session.reject('correct',{ id,station:'entry',actual:650,minute:710,note:'岗位不对' },'station',403);
  session.reject('correct',{ id:other,station:'control',actual:600,minute:710,note:'还在途' },'phase');
  correct(session,id,650,710);
  // 第二次核定必须不同于当前生效时间，但可以改回原登记分钟。
  session.reject('correct',{ id,station:'control',actual:650,minute:720,note:'重复' },'timing');
  correct(session,id,700,725,'二次核实改回登记');
  const group=session.state().groups[id];
  assert.equal(group.corrections.length,2);
  assert.equal(effectiveReturn(group),700);
  assert.equal(group.returned,700);
});

test('核定后在途、逾期、峰值与分时依据全部落到核实后的时点，旧版仍可复现',() => {
  const session=scenario();
  const id=session.reserve('ridge','early',4);
  session.admit(id,510);
  session.tick(670);
  const frozen=session.state();
  // 报告冻结：第 4 版时仍在途且逾期 10 分钟。
  assert.equal(overview(frozen).totals.inside,4);
  assert.equal(overview(frozen).totals.late,4);
  assert.equal(pending(frozen).rows[0].late,10);
  // 归还台在 675 才登记，运营随后核定实际 655（约定 660 内）。
  returnedAt(session,id,675);
  correct(session,id,655,720);
  const state=session.state();
  assert.equal(overview(state).totals.returned,4);
  assert.equal(overview(state).totals.late,0);
  const audit=reconciliation(state,'ridge').routes[0];
  assert.deepEqual(audit.entries.map(row => [row.action,row.minute,row.revised]),[
    ['admit',510,false],['return',655,true],
  ]);
  assert.equal(audit.peak,4);
  assert.equal(audit.returnedLate.length,0);
  // 曲线的归还量落到 645-660 段而不是登记的 675 段。
  const bins=series(state,'ridge').bins;
  assert.equal(bins.find(row => row.start === 645).removed,4);
  assert.equal(bins.find(row => row.start === 645).after,0);
  assert.equal(bins.find(row => row.start === 675).removed,0);
  // 冻结版报告内容不被核定改写。
  assert.equal(overview(frozen).totals.inside,4);
  assert.equal(pending(frozen).rows[0].late,10);
  const oldAudit=reconciliation(frozen,'ridge').routes[0];
  assert.equal(oldAudit.stillInside,4);
  assert.equal(oldAudit.entries.length,1);
});

test('核定记录在原号投影和原据中分别可查，CSV 随新版重算',() => {
  const session=scenario();
  const id=session.reserve('grove','early',5);
  session.admit(id,480);
  returnedAt(session,id,590); // 约定 570，登记已逾期
  correct(session,id,560,600); // 核定为按时
  const view=record(session.state(),id);
  assert.equal(view.registeredReturn,590);
  assert.equal(view.actualReturn,560);
  assert.equal(view.revised,true);
  assert.equal(view.corrections[0].reason,'归还台事后核实，实际按时回来');
  const events=session.state().events;
  const mark=events.find(event => event.action === 'correct');
  assert.equal(mark.actual,560);
  assert.equal(mark.note,'归还台事后核实，实际按时回来');
  assert.equal(mark.station,'control');
  const audit=reconciliation(session.state(),'grove').routes[0];
  assert.equal(audit.returnedLate.length,0);
});
