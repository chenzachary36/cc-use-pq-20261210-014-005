import { button,clock,el,label,pick,status,table } from './elements.js';
import { params,read } from './channel.js';

const events={ reserve:'预约',cancel:'取消',admit:'入场',return:'归还',correct:'归还核定',alert:'开放调整',tick:'现场时钟' };
const stations={ visitor:'访客',entry:'入场岗',return:'归还岗',control:'运营岗' };
export async function browse(root,selection,signal,id) {
  const area=el('div');
  const feedback=el('div',{ 'aria-live':'polite' });
  const more=button('下一页原据');
  const pageSize=pick('size',[['6','每页六条'],['12','每页十二条'],['30','每页三十条']]);
  const information=el('p',{},'第 '+selection.version+' 版');
  let next=0;
  let rows=[];
  let serial=0;
  async function load(reset) {
    const ticket=++serial;
    const chosen=selection.current();
    more.disabled=true;
    const after=reset ? 0:next;
    try {
      const query={ version:chosen.version,after,size:Number(pageSize.value) };
      if (id) query.id=id;
      const result=await read('evidence?'+params(query),{ signal });
      if (signal.aborted || ticket !== serial || !selection.fresh(chosen)) return;
      rows=reset ? result.rows:rows.concat(result.rows);
      next=result.next;
      more.hidden=next === null;
      information.textContent='第 '+result.sequence+' 版 · '+rows.length+' 条原据';
      feedback.replaceChildren();
      area.replaceChildren(rows.length ? table('现场原据',['版次','预约号','时点','动作','岗位','人数','说明'],
        rows.map(row => [row.sequence,row.id,clock(row.minute),events[row.action] ?? row.action,
          stations[row.station] ?? row.station,row.people,
          row.action === 'correct' ? '核定实际归还 '+clock(row.actual)+'：'+row.note:row.note])):status('没有现场原据。'));
    } catch(error) {
      if (!signal.aborted && ticket === serial && selection.fresh(chosen)) feedback.replaceChildren(status(error.message,true));
    } finally { if (ticket === serial && selection.fresh(chosen)) more.disabled=false; }
  }
  more.addEventListener('click',() => next !== null && load(false));
  pageSize.addEventListener('change',() => load(true));
  selection.subscribe(() => load(true));
  root.replaceChildren(el('h2',{},'现场原据分页'),information,label('页长',pageSize),feedback,area,more);
  await load(true);
}
