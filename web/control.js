import { box,button,clock,el,form,label,link,metric,panel,pick,status,table,timeInput } from './elements.js';
import { params,read,refresher,transaction } from './channel.js';
import { Selection } from './selection.js';

function summary(data) {
  const total=data.totals;
  return panel(metric([['预约人次',total.booked],['有效预约',total.held],['在途',total.inside],['已归还',total.returned],
    ['逾期未归还',total.late],['过期未入场',total.expired],['取消',total.cancelled]]),
    table('步道运营核对',['步道','开放','有效预约','在途','逾期','提前折返'],
      data.routes.map(route => [route.title,route.closed ? '关闭':'开放',route.held,route.inside,route.late,route.early])));
}
function management(report,send) {
  const choice=pick('route',report.routes.map(route => [route.id,route.title]));
  const closure=pick('closed',[['close','暂缓开放'],['open','恢复开放']]);
  const time=timeInput(report.minute);
  const explanation=box('note','',{ required:true,maxlength:160 });
  const edit=form([label('步道',choice),label('开放调整',closure),label('调整依据',explanation),
    label('操作分钟',time)],'发布开放说明',values => send({
    action:'alert',station:'control',route:values.route,closed:values.closed === 'close',note:values.note,
    minute:Number(values.minute),sequence:report.sequence,
  }));
  const tick=form([label('推进分钟',timeInput(report.minute))],'推进现场时钟',values => send({
    action:'tick',station:'control',minute:Number(values.minute),sequence:report.sequence,
  }));
  return panel(el('h2',{},'当班运营'),el('div',{ class:'grid' },edit,tick));
}
function reveal(name,load) {
  const open=button(name);
  const target=el('div');
  open.addEventListener('click',async() => {
    open.disabled=true;
    try {
      await load(target);
      open.hidden=true;
    } catch (error) { target.replaceChildren(status(error.message,true)); }
    finally { open.disabled=false; }
  });
  return panel(open,target);
}
// 查阅区的所有内容都钉在 selection 当前版次上；版次切换整体重取，杜绝新旧版混页。
function scoped(selection,context,signal) {
  const region=el('div');
  const panels=[
    reveal('核对尚未归还团队',async target => {
      const { showPending }=await import('./pending.js');
      await showPending(target,selection,context.routes,signal);
    }),
    reveal('查看入离场变化',async target => {
      const { showTrend }=await import('./trend.js');
      await showTrend(target,selection,context.routes,signal);
    }),
    reveal('检查名额和现场计数',async target => {
      const { showReconciliation }=await import('./reconcile.js');
      await showReconciliation(target,selection,context.routes,signal);
    }),
    reveal('翻阅当班原据',async target => {
      const { browse }=await import('./journal.js');
      await browse(target,selection,signal);
    }),
  ];
  const scopeLine=el('p',{},'选定版次加载中…');
  const csv=link('下载本版 CSV','#');
  const idBox=box('id','',{ required:true });
  const findForm=form([label('预约号',idBox)],'查证原号',() =>
    location.assign('/record?'+params({ id:idBox.value.trim(),version:selection.version })));
  const content=el('div',...panels,
    panel(el('h2',{},'核对范围'),scopeLine,csv,findForm));
  let turn=0;
  async function load() {
    const request=++turn;
    const chosen=selection.current();
    try {
      const data=await read('report?'+params({ version:chosen.version }),{ signal });
      if (signal.aborted || request !== turn || !selection.fresh(chosen)) return;
      region.dataset.scopeSequence=data.sequence;
      scopeLine.replaceChildren('第 '+data.sequence+' 版 · '+clock(data.minute)
        +(data.sequence < context.head ? '（历史冻结版）':'（当前发布版）'));
      csv.href='/api/report.csv?'+params({ version:data.sequence });
      region.replaceChildren(el('p',{},'选定第 '+data.sequence+' 版的核对摘要'),summary(data));
    } catch(error) {
      if (!signal.aborted && request === turn && selection.fresh(chosen)) {
        region.replaceChildren(status(error.message,true));
      }
    }
  }
  selection.subscribe(load);
  return { region,content,load };
}
export async function control(root,signal) {
  const feedback=el('div',{ 'aria-live':'polite' });
  const liveRegion=el('div');
  const versionSlot=el('div');
  const sender=transaction({ signal,feedback,onReceipt:reload });
  const selection=new Selection(0,420);
  const context={ routes:[],head:0 };
  const viewer=scoped(selection,context,signal);
  let picker=null;
  let request=0;
  async function reload() {
    const turn=++request;
    const data=await read('report',{ signal });
    if (signal.aborted || turn !== request) return;
    context.routes=data.routes;
    context.head=data.sequence;
    liveRegion.dataset.sequence=data.sequence;
    const { amendPanel }=await import('./amend.js');
    if (signal.aborted || turn !== request) return;
    liveRegion.replaceChildren(
      el('p',{},'当前 '+clock(data.minute)+' · 第 '+data.sequence+' 版'),
      summary(data),management(data,sender.run),amendPanel(data,sender.run));
    selection.advance(data.sequence,data.minute);
    if (!picker) {
      const { versionPicker }=await import('./versions.js');
      if (signal.aborted) return;
      picker=await versionPicker(versionSlot,selection,signal);
    } else {
      await picker.refresh();
    }
  }
  root.replaceChildren(el('h1',{},'运营核对'),feedback,liveRegion,versionSlot,
    viewer.region,viewer.content,
    refresher('刷新当班记录',signal,reload,feedback));
  await reload();
  // 首版与初始选择相同，advance 不会触发订阅，这里显式完成查阅区首取。
  await viewer.load();
}
