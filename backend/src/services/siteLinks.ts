// Only publish explicit site labels and clean browser URLs, never API credentials.
export function siteLinks(raw?:string):Array<{name:string;url:string}> {
  if(!raw)return [];
  try{
    const sites:unknown=JSON.parse(raw);
    if(!Array.isArray(sites))return [];
    return sites.slice(0,30).flatMap(site=>{
      if(typeof site?.name!=='string'||!site.name.trim()||typeof site.url!=='string')return [];
      try{
        const u=new URL(site.url);
        if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search)return [];
        return [{name:site.name.trim().slice(0,60),url:u.href}];
      }catch{return []}
    });
  }catch{return []}
}

export function browserEndpoint(api?:string,override?:string){
  try{
    const url=new URL(override?.trim()||api||'');
    if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return;
    if(!override?.trim() && !url.pathname.endsWith('/api_jsonrpc.php'))return;
    return url.origin+url.pathname.replace(/api_jsonrpc\.php$/,'').replace(/\/+$/,'')+'/';
  }catch{return undefined}
}
