window.WinGoApi={
 async request(url,options={}){
  const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Content-Type':'application/json',...(options.headers||{})},...options});
  let data={};try{data=await response.json()}catch{}
  if(!response.ok){const e=new Error(data.error||`Request failed (${response.status})`);e.status=response.status;throw e;}
  return data;
 },
 health(){return this.request('/api/health').catch(()=>({ok:false,database:'unavailable'}));},
 me(){return this.request('/api/auth/me');},
 round(mode){return this.request(`/api/game/round?mode=${encodeURIComponent(mode)}`);},
 history(mode){return this.request(`/api/game/history?mode=${encodeURIComponent(mode)}`);},
 myBets(){return this.request('/api/game/my-bets');},
 placeBet(body){return this.request('/api/game/bets',{method:'POST',body:JSON.stringify(body)});}
};
