import { routes,labels,slotOf } from '../trail/catalog.js';
import { choices,isClosed,nextStatus } from '../trail/availability.js';
import { entryReadiness,returnReadiness } from './checkpoint.js';
import { owned,effectiveReturn } from './operations.js';
import { integer,lookup } from '../trail/guards.js';

function basic(group,at) {
  const phase=nextStatus(group,at);
  const route=routes[group.route];
  const slot=slotOf(group.route,group.slot);
  return {
    id:group.id,route:group.route,title:route.title,slot:group.slot,
    window:{ start:slot.start,last:slot.last,end:slot.end },
    phase,status:labels[phase],people:group.people,reserved:group.reserved,
    admitted:group.admitted,returned:group.returned,cancelled:group.cancelled,
    returnReason:group.returnReason,
  };
}
export function home(state) {
  return { sequence:state.sequence,minute:state.minute,routes:choices(state) };
}
export function visitor(state,id,proof) {
  const group=owned(state,id,proof);
  return {
    sequence:state.sequence,minute:state.minute,...basic(group,state.minute),
    closed:isClosed(state,group.route),notice:state.closures[group.route]?.reason ?? null,
    contact:group.contact,
  };
}
export function desk(state,mode) {
  const groups=Object.values(state.groups).map(group => ({
    ...basic(group,state.minute),contact:group.contact,
    closed:isClosed(state,group.route),readiness:mode === 'entry' ? entryReadiness(state,group):returnReadiness(state,group),
  }));
  return {
    sequence:state.sequence,minute:state.minute,
    eligible:groups.filter(group => group.phase === (mode === 'entry' ? 'held':'inside')),
    routes:choices(state).map(({ id,title,closed }) => ({ id,title,closed })),
  };
}
export function record(state,id) {
  const group=lookup(state.groups,id,'预约');
  const corrections=group.corrections ?? [];
  return {
    sequence:state.sequence,minute:state.minute,...basic(group,state.minute),
    contact:group.contact,youngest:group.youngest,admissionNote:group.admissionNote,returnNote:group.returnNote,
    // 原登记与新核定分别可查；基础字段 returned 保持归还台原登记不动。
    registeredReturn:group.returned,
    actualReturn:group.phase === 'returned' ? effectiveReturn(group):null,
    revised:corrections.length > 0,
    corrections:corrections.map(row => ({ sequence:row.sequence,returned:row.returned,
      registered:row.registered,reason:row.reason })),
  };
}
// 版本目录只暴露版次、办理时点和是否含核定；核定原据正文不随首屏报告送达。
export function revisions(store,live) {
  const corrected=new Set();
  for (const event of live.events) {
    if (event.action === 'correct') corrected.add(event.sequence);
  }
  const rows=[];
  for (let sequence=0;sequence<=live.sequence;sequence++) {
    const snapshot=store.at(sequence);
    rows.push({ sequence,minute:snapshot.minute,corrected:corrected.has(sequence) });
  }
  return { sequence:live.sequence,minute:live.minute,rows };
}
export function evidence(state,{ id,after=0,size=12 }) {
  integer(after,0,state.sequence,'起点');
  integer(size,1,40,'页长');
  if (id) lookup(state.groups,id,'预约');
  const rows=state.events.filter(event => event.sequence > after && (!id || event.id === id));
  const selected=rows.slice(0,size);
  return { sequence:state.sequence,rows:selected,next:rows.length > size ? selected.at(-1).sequence : null };
}
