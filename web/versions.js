import { button,clock,el,label,pick,status } from './elements.js';
import { read } from './channel.js';

// 版本目录：发布版与核定版同列，标注含核定的版次；切换后所有面板按同一版次重取。
// 选定历史版即钉住，刷新和新办理都不会顶掉；需要回到最新时点时显式解除。
export async function versionPicker(root,selection,signal) {
  const control=pick('version',[]);
  const back=button('回到当前发布版');
  back.hidden=true;
  const hint=el('p',{ class:'muted' },'读取版本目录…');
  const area=el('div',{},label('查阅版次',control),back,hint);
  let catalog=[];
  function syncBack() {
    back.hidden=!selection.pinned || selection.version === catalog.at(-1)?.sequence;
  }
  async function load() {
    try {
      const data=await read('revisions',{ signal });
      if (signal.aborted) return;
      catalog=data.rows;
      control.replaceChildren(...catalog.map(row => {
        const tag=row.corrected ? '（含核定）':'';
        return el('option',{ value:String(row.sequence) },
          '第 '+row.sequence+' 版 · '+clock(row.minute)+tag);
      }));
      control.value=String(selection.current().version);
      hint.replaceChildren(status('共 '+catalog.length+' 个冻结版次，可完整复现当时报告。'));
      if (!catalog.some(row => row.sequence === selection.version)) {
        selection.followHead(data.sequence,data.minute);
        control.value=String(selection.version);
      }
      syncBack();
    } catch(error) {
      if (!signal.aborted) hint.replaceChildren(status(error.message,true));
    }
  }
  control.addEventListener('change',() => {
    const row=catalog.find(item => item.sequence === Number(control.value));
    if (row) {
      selection.choose(row.sequence,row.minute);
      syncBack();
    }
  });
  back.addEventListener('click',() => {
    const head=catalog.at(-1);
    if (head) {
      selection.followHead(head.sequence,head.minute);
      control.value=String(head.sequence);
      syncBack();
    }
  });
  root.replaceChildren(el('h2',{},'报告版次'),area);
  await load();
  return { refresh:load,control };
}
