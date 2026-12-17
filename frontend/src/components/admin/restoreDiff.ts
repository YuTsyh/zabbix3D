// Compare v3 identifiers. Merge uses a different, name-aware matching policy.
type Entity = {id:string; [key:string]:unknown};
type Rack = Entity & {devices:Entity[]};
type Room = Rack & {racks:Rack[]; snacks:Entity[]};
export type Inventory = {rooms:Room[]; assetModels:Entity[]; connections:Entity[]; settings:{key:string;value:unknown}[]};
function index(data:Inventory) {
  const map=new Map<string,string>();
  function add(key:string, value:unknown){
    map.set(key,JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v));
  }
  for(const {devices,racks,snacks,...room} of data.rooms){
    add('room/'+room.id,room);
    for(const d of devices)add('device/'+d.id,d);
    for(const {devices:mounted,...rack} of racks){
      add('rack/'+rack.id,rack);
      for(const d of mounted)add('device/'+d.id,d);
    }
    for(const bag of snacks)add('bag/'+JSON.stringify([room.id,bag.id]),bag);
  }
  for(const model of data.assetModels)add('model/'+model.id,model);
  for(const {source,target,...wire} of data.connections)add('wire/'+wire.id,wire);
  for(const setting of data.settings)add('setting/'+setting.key,setting.value);
  return map;
}
export function restoreDiff(before:Inventory,after:Inventory) {
  const existing=index(before);
  let added=0, changed=0;
  for(const [key,value] of index(after)){
    if(!existing.has(key))added++;
    else if(existing.get(key)!==value)changed++;
    existing.delete(key);
  }
  return {added,changed,removed:existing.size};
}
