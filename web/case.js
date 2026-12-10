import { button,clock,el,link,metric,panel,status,table } from './elements.js';
import { params,read } from './channel.js';
import { Selection } from './selection.js';

export async function showCase(root,signal) {
  const query=new URLSearchParams(location.search);
  const id=query.get('id');
  const version=query.get('version');
  const fields={ id };
  if (version !== null) fields.version=version;
  const data=await read('record?'+params(fields),{ signal });
  if (signal.aborted) return;
  const evidence=el('div');
  const open=button('展开此号现场原据');
  open.addEventListener('click',async() => {
    open.disabled=true;
    try {
      const { browse }=await import('./journal.js');
      // 查证页固定在打开时的版次，分页不会被后续新版覆盖。
      const selection=new Selection(data.sequence,data.minute);
      await browse(evidence,selection,signal,id);
      open.hidden=true;
    } catch(error) {
      if (!signal.aborted) evidence.replaceChildren(status(error.message,true));
    } finally { open.disabled=false; }
  });
  const history=data.revised
    ? table('核定历史',['版次','核定实际归还','登记办理时点','更正理由'],
      data.corrections.map(row => [row.sequence,clock(row.returned),clock(row.registered),row.reason]))
    : status('该号暂无核定，实际归还沿用归还台原登记。');
  const corrections=panel(el('h2',{},'归还时间核定'),history,
    el('h2',{},'归还时间对照'),
    metric([['原登记归还',clock(data.registeredReturn)],['核定实际归还',clock(data.actualReturn)],
      ['时间依据',data.revised ? '以核定为准':'原登记']]));
  root.replaceChildren(el('h1',{},data.id+' · '+data.status),panel(el('p',{},data.title+' · '+data.contact),
    metric([['预约人数',data.people],['预约时点',clock(data.reserved)],['实际入场',clock(data.admitted)],
      ['实际归还',clock(data.actualReturn)],['记录版次',data.sequence]]),data.admissionNote && el('p',{},'入场说明：'+data.admissionNote),
    data.returnNote && el('p',{},'归还说明：'+data.returnNote)),
    corrections,
    panel(open,evidence),link('返回运营核对','/control'));
}
