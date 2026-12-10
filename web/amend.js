import { box,button,clock,el,form,label,metric,panel,status,timeInput } from './elements.js';
import { params,read } from './channel.js';

// 运营台事后核定：先按原号查证归还台原登记，再提交实际归还时点与理由。
// 后端再次校验实际归还必须晚于实际入场，且不产生新的归还办理。
export function amendPanel(live,send) {
  const lookupId=box('amendId','',{ required:true,placeholder:'如 T0001' });
  const actual=box('actual',live.minute,{ type:'number',min:0,max:1440,required:true,step:1 });
  const reason=box('note','',{ required:true,maxlength:160 });
  const detail=el('div');
  const go=button('查证原号登记');
  go.addEventListener('click',async() => {
    const id=lookupId.value.trim();
    if (!id) return;
    go.disabled=true;
    try {
      const item=await read('record?'+params({ id }));
      if (item.registeredReturn === null) {
        detail.replaceChildren(status(item.id+' 尚未办理归还，不能核定归还时间。',true));
        return;
      }
      actual.min=item.admitted+1;
      detail.replaceChildren(metric([['预约号',item.id],['实际入场',clock(item.admitted)],
        ['原登记归还',clock(item.registeredReturn)],
        [item.revised ? '当前核定归还':'待核定',clock(item.actualReturn)]]),
        item.revised ? status('该号已有核定记录，再次核定将保留全部历史。'):null,
        item.returnNote ? el('p',{},'归还说明：'+item.returnNote):null);
    } catch(error) {
      detail.replaceChildren(status(error.message,true));
    } finally { go.disabled=false; }
  });
  const editor=form([label('核定预约号',lookupId),go,
    label('核定实际归还分钟',actual),label('核定更正理由',reason),
    label('核定办理分钟',timeInput(live.minute))],'提交归还时间核定',values => send({
      action:'correct',station:'control',id:values.amendId.trim(),actual:Number(values.actual),
      note:values.note,minute:Number(values.minute),sequence:live.sequence,
    }));
  return panel(el('h2',{},'归还时间核定'),
    el('p',{ class:'muted' },'保留归还台原办理事实，仅更正实际归还时点；同一原号不会被重复计为归还。'),
    detail,editor);
}
