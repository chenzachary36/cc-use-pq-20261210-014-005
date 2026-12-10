import { clock,el,label,link,metric,pick,status,table } from './elements.js';
import { params,read } from './channel.js';

export async function showPending(root,selection,routes,signal) {
  const scope=pick('route',[['','全部步道'],...routes.map(row => [row.id,row.title])]);
  const content=el('div');
  let generation=0;
  async function load() {
    const request=++generation;
    const chosen=selection.current();
    try {
      const query={ version:chosen.version };
      if (scope.value) query.route=scope.value;
      const data=await read('pending?'+params(query),{ signal });
      if (signal.aborted || request !== generation || !selection.fresh(chosen)) return;
      content.replaceChildren(metric([['未归还人数',data.rows.reduce((sum,row) => sum+row.people,0)],
        ['逾期团队',data.rows.filter(row => row.late > 0).length],['核对时点',clock(data.minute)]]),
        data.rows.length ? table('尚未归还团队',['预约号','步道','人数','入场时间','归还约定','逾期','开放状态'],
          data.rows.map(row => [link(row.id,'/record?'+params({ id:row.id,version:data.sequence })),row.title,row.people,
            clock(row.admitted),clock(row.end),row.late+' 分钟',row.closed ? '关闭':'开放'])):status('此版没有未归还团队。'));
    } catch (error) {
      if (!signal.aborted && request === generation && selection.fresh(chosen)) content.replaceChildren(status(error.message,true));
    }
  }
  scope.addEventListener('change',load);
  selection.subscribe(load);
  root.replaceChildren(el('h2',{},'核对未归还'),label('核对步道',scope),content);
  await load();
}
