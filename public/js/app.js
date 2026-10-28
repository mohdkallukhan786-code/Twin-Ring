(()=>{
 let toastTimer, pollTimer, currentRound=null, busy=false, player=null, cachedRounds=[], cachedBets=[];
 const $=id=>document.getElementById(id);
 const labels={'30':'30sec','60':'1 Min','180':'3 Min','300':'5 Min'};
 window.WinGoUI={
  toast(message){const e=$('toast');e.textContent=message;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),2600);},
  modal(title,message){const modal=$('modalBackdrop').querySelector('.modal');modal.classList.remove('result-modal','result-win','result-loss');$('modalTitle').textContent=title;$('modalText').textContent=message;$('modalText').classList.remove('result-detail');$('modalBackdrop').hidden=false;$('modalOkay').textContent='Okay';$('modalOkay').focus();},
  result(bet){
   const modal=$('modalBackdrop').querySelector('.modal'),n=Number(bet.resultNumber);
   const colour=(n===0?'Red + Violet':n===5?'Green + Violet':([2,4,6,8].includes(n)?'Red':'Green'));
   const won=String(bet.status).toLowerCase()==='won';
   const safe=v=>String(v??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
   modal.classList.remove('result-win','result-loss');modal.classList.add('result-modal',won?'result-win':'result-loss');
   const symbol=$('modalBackdrop').querySelector('.modal-symbol');
   symbol.innerHTML=won?'<img class="result-animation" src="/assets/results/win-celebration.gif" alt="Celebration"><img class="result-badge" src="/assets/results/win-badge.png" alt="Win">':'<img class="result-badge result-loss-badge" src="/assets/results/loss-badge.png" alt="Loss">';
   $('modalTitle').textContent=won?'YOU WON!':'ROUND COMPLETE';
   $('modalText').innerHTML=`<span class="result-outcome ${won?'is-win':'is-loss'}">${won?'WIN':'LOSS'}</span><span class="result-number-large">${safe(n)} <small>${safe(colour)}</small></span><span class="result-detail-row"><small>Period</small><strong>${safe(bet.periodId)}</strong></span><span class="result-detail-row"><small>Your bet</small><strong>${safe(bet.betType)} · ${safe(bet.selection)}</strong></span><span class="result-detail-row"><small>Stake</small><strong>${Number(bet.stakeVC||0).toLocaleString('en-IN')} VC</strong></span><span class="result-credit ${won?'is-win':'is-loss'}"><small>${won?'Credited return':'Stake lost'}</small><strong>${Number(won?bet.creditedReturnVC:bet.stakeVC||0).toLocaleString('en-IN')} VC</strong></span>`;
   $('modalText').classList.add('result-detail');$('modalOkay').textContent='CONTINUE';$('modalBackdrop').hidden=false;$('modalOkay').focus();
  }
 };
 const modalRoot=$('modalBackdrop');if(modalRoot&&modalRoot.parentElement!==document.body)document.body.appendChild(modalRoot);
 const close=()=>{$('modalBackdrop').hidden=true;const m=$('modalBackdrop').querySelector('.modal');m.classList.remove('result-modal','result-win','result-loss');};
 $('modalClose').addEventListener('click',close);$('modalOkay').addEventListener('click',close);
 $('modalBackdrop').addEventListener('click',e=>{if(e.target.id==='modalBackdrop')close();});
 $('rulesButton').addEventListener('click',()=>window.WinGoUI.modal('Game rules','Choose a colour, number, Big or Small before the round closes. The server determines results. A 2% service fee is charged on each stake and rounded down to a whole virtual coin. Displayed multipliers are total credited returns.'));
 $('walletButton').addEventListener('click',()=>location.href='/account.html');
 $('menuButton').addEventListener('click',()=>location.href='/account.html');
 function setBalance(value){if(Number.isFinite(Number(value)))$('balanceValue').textContent=Number(value).toLocaleString('en-IN');}
 function renderTimer(){
  if(!currentRound)return;
  const left=Math.max(0,Math.ceil((new Date(currentRound.closesAt).getTime()-Date.now())/1000));
  const m=String(Math.floor(left/60)).padStart(2,'0'),s=String(left%60).padStart(2,'0');
  $('timerValue').innerHTML=`<span>${m[0]}</span><span>${m[1]}</span><i>:</i><span>${s[0]}</span><span>${s[1]}</span>`;
  $('timerCaption').textContent=left>0?'BETTING CLOSES IN':'ROUND SETTLING';
  $('timerCaption').style.color=left<=5?'#ff6464':'';
  $('periodId').textContent=currentRound.periodId;
  $('timerNote')?.replaceChildren(document.createTextNode(currentRound.status==='settled'?'Result settled':'Server timed')); 
 }
 async function loadRound(){
  try{
   const data=await window.WinGoApi.round(window.WinGoState.modeSeconds);
   const changed=!currentRound||currentRound.periodId!==data.round.periodId;
   currentRound=data.round;
   $('modeLabel').textContent=labels[String(currentRound.modeSeconds)]||`${currentRound.modeSeconds}s`;
   $('timerNote')?.replaceChildren(document.createTextNode('Server timed'));
   renderTimer();
   if(changed)loadHistory();
  }catch(e){if(e.status!==503)console.warn('Round refresh:',e.message);}
 }
 function renderRecentResults(rounds){
  const host=$('recentResults');if(!host)return;
  // The API normally returns newest first; sort explicitly so ordering stays correct if response order changes.
  const recent=(Array.isArray(rounds)?rounds:[]).filter(r=>r&&r.resultNumber!==null&&r.resultNumber!==undefined&&Number.isInteger(Number(r.resultNumber))&&Number(r.resultNumber)>=0&&Number(r.resultNumber)<=9)
   .slice().sort((a,b)=>new Date(b.closesAt||b.settledAt||0).getTime()-new Date(a.closesAt||a.settledAt||0).getTime()).slice(0,10);
  if(!recent.length){host.innerHTML='<span class="recent-placeholder">Results will appear after the first round settles.</span>';return;}
  host.innerHTML=recent.map(r=>{
   const n=Number(r.resultNumber), violet=n===0||n===5, green=[1,3,5,7,9].includes(n), colour=green?'green':'red';
   const classes=`recent-result ${colour}${violet?' violet-result'+(green?' green-base':''):''}`;
   const label=`Period ${escapeHtml(r.periodId)} · ${green?'Green':'Red'}${violet?' + Violet':''} · ${n>=5?'Big':'Small'}`;
   return `<button type="button" class="${classes}" title="${label}" aria-label="${label}" data-period="${escapeHtml(r.periodId)}"><span>${n}</span>${violet?'<small class="result-violet-tag">VIOLET</small>':`<small>${n>=5?'BIG':'SMALL'}</small>`}</button>`;
  }).join('');
 }
 function renderHistory(rounds){
  cachedRounds=rounds.slice();renderRecentResults(cachedRounds);
  const host=$('historyContent');
  const query=(document.getElementById('historySearch')?.value||'').trim().toLowerCase();
  const filter=document.getElementById('historyFilter')?.value||'all';
  const shown=rounds.filter(r=>{
   const n=Number(r.resultNumber), colour=[0,2,4,6,8].includes(n)?'Red':'Green', size=n>=5?'Big':'Small';
   return (!query||`${r.periodId} ${n} ${colour} ${size}`.toLowerCase().includes(query))&&(filter==='all'||(filter==='red'&&colour==='Red')||(filter==='green'&&colour==='Green')||(filter==='big'&&size==='Big')||(filter==='small'&&size==='Small'));
  });
  host.innerHTML='<div class="history-tools"><label class="history-search-label"><span class="sr-only">Search round history</span><input id="historySearch" type="search" placeholder="Search period or result…" value="'+escapeHtml(query)+'"></label><label><span class="sr-only">Filter history</span><select id="historyFilter"><option value="all">All results</option><option value="red">Red</option><option value="green">Green</option><option value="big">Big</option><option value="small">Small</option></select></label><button type="button" class="history-export" id="exportRounds">Export CSV</button></div>'+
   (shown.length?'<div class="history-head"><span>Period</span><span>Number</span><span>Big/Small</span><span>Colour</span></div>'+shown.map(r=>`<div class="history-row"><span>${escapeHtml(r.periodId)}</span><strong class="result-number ${Number(r.resultNumber)>=5?'big-result':'small-result'}">${r.resultNumber}</strong><span>${Number(r.resultNumber)>=5?'Big':'Small'}</span><span class="result-colour ${r.resultColour==='Red'?'red-result':'green-result'}">${escapeHtml(r.resultColour||'—')}</span></div>`).join(''):'<div class="empty-state">No results match your search.</div>');
  const search=$('historySearch'),select=$('historyFilter');if(select)select.value=filter;
  if(search)search.addEventListener('input',()=>{const pos=search.selectionStart;renderHistory(cachedRounds);const next=$('historySearch');if(next){next.focus();try{next.setSelectionRange(pos,pos)}catch{}}});
  if(select)select.addEventListener('change',()=>renderHistory(cachedRounds));
 }

 function csvSafe(value){let v=String(value??'');if(/^[=+@\-\t\r]/.test(v))v="'"+v;return '"'+v.replace(/"/g,'""')+'"';}
 function downloadCSV(filename,headers,rows){
  const csv=[headers,...rows].map(row=>row.map(csvSafe).join(',')).join('\r\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8;'}),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename;a.hidden=true;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 function renderResultsChart(rounds){
  const host=$('historyContent');const recent=rounds.slice(0,10).reverse();
  if(!recent.length){host.innerHTML='<div class="empty-state">Chart data will appear after rounds settle.</div>';return;}
  const width=320,height=184,left=20,right=10,top=18,bottom=34,plotH=height-top-bottom,step=(width-left-right)/recent.length,barW=Math.min(18,step*0.58);
  const bars=recent.map((r,i)=>{const n=Number(r.resultNumber),x=left+i*step+(step-barW)/2,y=top+(9-n)/9*plotH,h=(n/9)*plotH+2,colour=[0,2,4,6,8].includes(n)?'#ef5967':'#36c98a';return `<g><title>Period ${escapeHtml(r.periodId)}: ${n}, ${n>=5?'Big':'Small'}, ${colour==='#ef5967'?'Red':'Green'}</title><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(3,h).toFixed(1)}" rx="4" fill="${colour}"/><text x="${(x+barW/2).toFixed(1)}" y="${Math.max(12,y-4).toFixed(1)}" text-anchor="middle" class="chart-number">${n}</text><text x="${(left+i*step+step/2).toFixed(1)}" y="${height-13}" text-anchor="middle" class="chart-index">${i+1}</text></g>`;}).join('');
  const grid=[0,3,6,9].map(n=>{const y=top+(9-n)/9*plotH;return `<g><line x1="${left}" y1="${y.toFixed(1)}" x2="${width-right}" y2="${y.toFixed(1)}" class="chart-grid"/><text x="${left-6}" y="${(y+3).toFixed(1)}" text-anchor="end" class="chart-index">${n}</text></g>`;}).join('');
  host.innerHTML='<div class="chart-summary"><span>Last '+recent.length+' settled rounds</span><span>Oldest → newest</span></div><div class="results-chart-wrap"><svg class="results-chart" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="Bar chart of the last '+recent.length+' settled results, oldest to newest">'+grid+bars+'</svg></div><div class="chart-legend"><span><i class="legend-dot red"></i>Red: even numbers (0, 2, 4, 6, 8)</span><span><i class="legend-dot green"></i>Green: odd numbers (1, 3, 5, 7, 9)</span></div><p class="chart-note">Historical results only; past results do not predict future rounds.</p>';
 }
 function makeRequestKey(){if(window.crypto&&typeof crypto.randomUUID==='function')return crypto.randomUUID().replace(/-/g,'');const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
 function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
 async function loadHistory(){try{const d=await window.WinGoApi.history(window.WinGoState.modeSeconds);renderHistory(d.rounds);}catch(e){console.warn('Game history:',e.message);}}
 async function refreshPlayer(){try{const d=await window.WinGoApi.me();player=d.authenticated?d.player:null;if(player)setBalance(player.balanceVC);}catch{player=null;}}
 const pendingStorageKey='wingo_pending_result_bets_v1';
 function readPendingIds(){try{return new Set(JSON.parse(localStorage.getItem(pendingStorageKey)||'[]').map(String));}catch{return new Set();}}
 function writePendingIds(ids){try{localStorage.setItem(pendingStorageKey,JSON.stringify([...ids].slice(-100)));}catch{}}
 let resultPollBusy=false;
 async function pollBetResults(){
  if(resultPollBusy||!player)return;resultPollBusy=true;
  try{
   const data=await window.WinGoApi.myBets(),bets=data.bets||[],tracked=readPendingIds();
   // Track only bets that are still pending; keep tracking across reloads until settlement.
   for(const b of bets)if(String(b.status).toLowerCase()==='accepted')tracked.add(String(b.id));
   const settled=bets.find(b=>tracked.has(String(b.id))&&['won','lost'].includes(String(b.status).toLowerCase())&&b.resultNumber!==null&&b.resultNumber!==undefined);
   if(settled){
    tracked.delete(String(settled.id));writePendingIds(tracked);
    await refreshPlayer();
    window.WinGoUI.result(settled);
   }else writePendingIds(tracked);
   if(document.querySelector('[data-tab="myhistory"].active')){cachedBets=bets;renderMyBets();}
  }catch(e){if(e.status===401)player=null;else console.warn('Bet result check:',e.message);}
  finally{resultPollBusy=false;}
 }
 function renderMyBets(){
  const host=$('historyContent');
  const query=(document.getElementById('myBetSearch')?.value||'').trim().toLowerCase();
  const filter=document.getElementById('myBetFilter')?.value||'all';
  const shown=cachedBets.filter(x=>{
   const text=`${x.periodId} ${x.betType} ${x.selection} ${x.status} ${x.resultNumber??''}`.toLowerCase();
   return (!query||text.includes(query))&&(filter==='all'||String(x.status).toLowerCase()===filter);
  });
  const tools='<div class="history-tools"><label class="history-search-label"><span class="sr-only">Search your bets</span><input id="myBetSearch" type="search" placeholder="Search period or selection…" value="'+escapeHtml(query)+'"></label><label><span class="sr-only">Filter bet status</span><select id="myBetFilter"><option value="all">All bets</option><option value="accepted">Pending</option><option value="won">Won</option><option value="lost">Lost</option></select></label><button type="button" class="history-export" id="exportBets">Export CSV</button></div>';
  const cards=shown.map(x=>{
   const settled=x.resultNumber!==null&&x.resultNumber!==undefined,n=Number(x.resultNumber);
   const colour=[0,2,4,6,8].includes(n)?'Red':'Green';
   const result=settled?`${n} · ${n>=5?'Big':'Small'} · ${colour}${n===0||n===5?' + Violet':''}`:'Awaiting result';
   const status=String(x.status||'pending').toUpperCase();
   return `<article class="bet-history-card"><div class="bet-history-top"><span class="bet-period">${escapeHtml(x.periodId)}</span><span class="bet-status ${escapeHtml(x.status)}">${escapeHtml(status)}</span></div><div class="bet-history-selection">${escapeHtml(x.betType)}: <strong>${escapeHtml(x.selection)}</strong></div><div class="bet-history-grid"><div><small>Stake</small><strong>${Number(x.stakeVC).toLocaleString('en-IN')} VC</strong></div><div><small>Service fee</small><strong>${Number(x.serviceFeeVC).toLocaleString('en-IN')} VC</strong></div><div><small>Credited return</small><strong>${Number(x.creditedReturnVC).toLocaleString('en-IN')} VC</strong></div></div><div class="bet-history-result"><small>Round result</small><span>${escapeHtml(result)}</span></div></article>`;
  }).join('');
  host.innerHTML=tools+'<div class="history-count">Showing '+shown.length+' of '+cachedBets.length+' recent bets</div>'+(cards?'<div class="bet-history-list">'+cards+'</div>':'<div class="empty-state">'+(cachedBets.length?'No bets match your search.':'You have not placed any bets yet.')+'</div>');
  $('exportBets')?.addEventListener('click',()=>downloadCSV('wingo-my-bets.csv',['Period','Bet Type','Selection','Status','Stake VC','Service Fee VC','Credited Return VC','Result Number'],shown.map(x=>[x.periodId,x.betType,x.selection,x.status,x.stakeVC,x.serviceFeeVC,x.creditedReturnVC,x.resultNumber??''])));
  const search=$('myBetSearch'),select=$('myBetFilter');if(select)select.value=filter;
  if(search)search.addEventListener('input',()=>{const pos=search.selectionStart;renderMyBets();const next=$('myBetSearch');if(next){next.focus();try{next.setSelectionRange(pos,pos)}catch{}}});
  if(select)select.addEventListener('change',renderMyBets);
 }
 document.querySelectorAll('.mode').forEach(b=>b.addEventListener('click',async()=>{document.querySelectorAll('.mode').forEach(n=>n.classList.toggle('active',n===b));window.WinGoState.modeSeconds=Number(b.dataset.mode);currentRound=null;await loadRound();await loadHistory();}));
 document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',async()=>{
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.tab===b.dataset.tab));
  if(b.dataset.tab==='myhistory'){
   try{const d=await window.WinGoApi.myBets();cachedBets=d.bets||[];renderMyBets();}
   catch(e){window.WinGoUI.toast(e.message);}
  }else if(b.dataset.tab==='chart'){
   const d=await window.WinGoApi.history(window.WinGoState.modeSeconds).catch(()=>({rounds:[]}));
   cachedRounds=d.rounds||[];renderRecentResults(cachedRounds);renderResultsChart(cachedRounds);
  }else loadHistory();
  $('resultsPanel').scrollIntoView({behavior:'smooth',block:'start'});
 }));
 async function submitBet(){
  if(busy)return;
  if(!$('agreeCheckbox').checked)return window.WinGoUI.modal('Agreement required','Please agree to the game rules before continuing.');
  const s=window.WinGoState;if(!s.activeSelection)return window.WinGoUI.toast('Please select a colour, number, Big or Small first.');
  if(!player){window.WinGoUI.modal('Login required','Please log in to your account before placing a bet. Your virtual coins and bet history are linked to your account.');return;}
  if(!currentRound||currentRound.status!=='open'||new Date(currentRound.closesAt).getTime()<=Date.now()){window.WinGoUI.toast('Betting is closed. Wait for the next round.');await loadRound();return;}
  const stake=s.unitAmount*s.multiplier*s.quantity;
  if(!Number.isSafeInteger(stake)||stake<1||stake>1000000)return window.WinGoUI.toast('Bet must be between 1 and 1,000,000 VC.');
  busy=true;$('confirmButton').disabled=true;$('confirmButton').textContent='Submitting…';
  try{
   const d=await window.WinGoApi.placeBet({modeSeconds:s.modeSeconds,betType:s.activeSelection.type,selection:s.activeSelection.selection,stakeVC:stake,idempotencyKey:makeRequestKey()});
   setBalance(d.balanceVC);
   const tracked=readPendingIds();tracked.add(String(d.bet.id));writePendingIds(tracked);
   window.WinGoUI.modal('BET ACCEPTED',`${d.bet.selection} · ${d.bet.stakeVC.toLocaleString('en-IN')} VC stake\nService fee: ${d.bet.serviceFeeVC} VC\nTotal deducted: ${d.totalCostVC.toLocaleString('en-IN')} VC\nPeriod: ${d.bet.periodId}\nYour result popup will appear automatically after settlement.`);
   await refreshPlayer();await loadHistory();
  }catch(e){window.WinGoUI.modal(e.status===401?'Login required':'Bet not placed',e.message);if(e.status===401)player=null;}
  finally{busy=false;$('confirmButton').disabled=false;$('confirmButton').textContent='Confirm';}
 }
 $('confirmButton').addEventListener('click',submitBet);
 $('cancelButton').addEventListener('click',()=>{window.WinGoState.activeSelection=null;document.querySelectorAll('[data-bet-type]').forEach(e=>e.classList.remove('selected'));window.WinGoState.unitAmount=1;window.WinGoState.multiplier=1;window.WinGoState.quantity=1;document.querySelectorAll('[data-amount]').forEach(e=>e.classList.toggle('active',e.dataset.amount==='1'));document.querySelectorAll('[data-multiplier]').forEach(e=>e.classList.toggle('active',e.dataset.multiplier==='1'));$('totalBet').textContent='1';$('quantityValue').textContent='1';window.WinGoUI.toast('Selection cleared');});
 window.WinGoApi.health().then(s=>{if(s.database==='unavailable'||s.database==='not_configured')window.WinGoUI.toast('Database unavailable. Game is read-only.');});
 refreshPlayer();loadRound();loadHistory();setTimeout(pollBetResults,1200);
 setInterval(pollBetResults,3500);
 pollTimer=setInterval(()=>{renderTimer();if(!currentRound||Date.now()>=new Date(currentRound.closesAt).getTime())loadRound();if(Math.floor(Date.now()/3000)!==Math.floor((Date.now()-1000)/3000))refreshPlayer();},1000);
})();
