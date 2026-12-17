const fallback='Asia/Taipei';
export function validZone(zone:unknown):string {
  if(typeof zone==='string' && zone.length<=80){
    try{return new Intl.DateTimeFormat('en',{timeZone:zone}).resolvedOptions().timeZone}catch{/* fallback */}
  }
  return fallback;
}
function preference(){
  try{return localStorage.getItem('twin.timeZone')}catch{return null}
}
export const timeZone=validZone(preference() || import.meta.env.VITE_TIME_ZONE);
export const zoneLabel=timeZone===fallback?'UTC+8':timeZone;
const format=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
export function displayTime(iso:string|number,date=false){
  const d=new Date(iso);
  if(!Number.isFinite(d.getTime()))return '—';
  const local=format.format(d);
  return date ? local.slice(0,16) : local.slice(-8);
}
