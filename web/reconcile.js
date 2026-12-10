import { button,clock,el,label,metric,pick,status,table } from './elements.js';
import { params,read } from './channel.js';

function detailed(route) {
  return el('section',{},el('h3',{},route.title),
    metric([['现场峰值',route.peak],['在途事实',route.stillInside],['事件在途',route.running],['核对',route.consistent ? '一致':'待查']]),
    table('分段名额核对',['开始','截止放行','有效预约','入场','归还','在途','过期','取消'],
      route.slots.map(row => [clock(row.start),clock(row.last),row.valid,row.entered,row.exited,row.outstanding,row.expired,row.cancelled])),
    route.returnedLate.length ? table('已经归还的超时记录',['预约号','人数','超时分钟','时间依据'],
      route.returnedLate.map(row => [row.id,row.people,row.delay,row.revised ? '核定 '+clock(row.returned)+'（原登记 '+clock(row.registered)+'）':'原登记'])):status('没有超时归还记录。'));
}
export async function showReconciliation(root,selection,routes,signal) {
  const filter=pick('route',routes.map(row => [row.id,row.title]));
  const area=el('div');
  const events=el('div');
  const reveal=button('核对逐次入离场');
  let serial=0;
  let report;
  async function load() {
    const turn=++serial;
    const chosen=selection.current();
    reveal.hidden=true;
    events.replaceChildren();
    try {
      const value=await read('reconcile?'+params({ version:chosen.version,route:filter.value }),{ signal });
      if (signal.aborted || turn !== serial || !selection.fresh(chosen)) return;
      report=value.routes[0];
      area.replaceChildren(detailed(report));
      reveal.hidden=false;
    } catch(error) {
      if (!signal.aborted && turn === serial && selection.fresh(chosen)) area.replaceChildren(status(error.message,true));
    }
  }
  reveal.addEventListener('click',() => {
    if (!report) return;
    events.replaceChildren(table('逐次入离场',['版次','预约号','时点','人数','动作','在途','依据'],
      report.entries.map(row => [row.sequence,row.id,clock(row.minute),row.people,
        row.action === 'admit' ? '入场':'归还',row.running,row.revised ? '核定':'原登记'])));
  });
  filter.addEventListener('change',load);
  selection.subscribe(load);
  root.replaceChildren(el('h2',{},'名额与现场计数'),label('核验步道',filter),area,reveal,events);
  await load();
}
