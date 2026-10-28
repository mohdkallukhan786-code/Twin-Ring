(()=>{
 let toastTimer, pollTimer, currentRound=null, busy=false, player=null, cachedRounds=[], cachedBets=[];
 const $=id=>document.getElementById(id);
 const labels={'30':'30sec','60':'1 Min','180':'3 Min','300':'5 Min'};
 window.WinGoUI={
  toast(message){const e=$('toast');e.textContent=message;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),2600);},
  modal(title,message){$('modalTitle').textContent=title;$('modalText').textContent=message;$('modalBackdrop').hidden=false;$('modalOkay').focus();}
 };
 const close=()=>$('modalBackdrop').hidden=true;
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
  const recent=rounds.slice(0,10);
  if(!recent.length){host.innerHTML='<span class="recent-placeholder">Results will appear after the first round settles.</span>';return;}
  host.innerHTML=recent.map(r=>{
   const n=Number(r.resultNumber), colour=[0,2,4,6,8].includes(n)?'red':'green';
   return `<button type="button" class="recent-result ${colour}" title="Period ${escapeHtml(r.periodId)} · ${escapeHtml(r.resultColour||'')} · ${n>=5?'Big':'Small'}" data-period="${escapeHtml(r.periodId)}"><span>${n}</span><small>${n>=5?'B':'S'}</small></button>`;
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
  host.innerHTML='<div class="history-tools"><label class="history-search-label"><span class="sr-only">Search round history</span><input id="historySearch" type="search" placeholder="Search period or result…" value="'+escapeHtml(query)+'"></label><label><span class="sr-only">Filter history</span><select id="historyFilter"><option value="all">All results</option><option value="red">Red</option><option value="green">Green</option><option value="big">Big</option><option value="small">Small</option></select></label></div>'+
   (shown.length?'<div class="history-head"><span>Period</span><span>Number</span><span>Big/Small</span><span>Colour</span></div>'+shown.map(r=>`<div class="history-row"><span>${escapeHtml(r.periodId)}</span><strong class="result-number ${Number(r.resultNumber)>=5?'big-result':'small-result'}">${r.resultNumber}</strong><span>${Number(r.resultNumber)>=5?'Big':'Small'}</span><span class="result-colour ${r.resultColour==='Red'?'red-result':'green-result'}">${escapeHtml(r.resultColour||'—')}</span></div>`).join(''):'<div class="empty-state">No results match your search.</div>');
  const search=$('historySearch'),select=$('historyFilter');if(select)select.value=filter;
  if(search)search.addEventListener('input',()=>{const pos=search.selectionStart;renderHistory(cachedRounds);const next=$('historySearch');if(next){next.focus();try{next.setSelectionRange(pos,pos)}catch{}}});
  if(select)select.addEventListener('change',()=>renderHistory(cachedRounds));
 }
 function makeRequestKey(){if(window.crypto&&typeof crypto.randomUUID==='function')return crypto.randomUUID().replace(/-/g,'');const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
 function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
 async function loadHistory(){try{const d=await window.WinGoApi.history(window.WinGoState.modeSeconds);renderHistory(d.rounds);}catch(e){console.warn('Game history:',e.message);}}
 async function refreshPlayer(){try{const d=await window.WinGoApi.me();player=d.authenticated?d.player:null;if(player)setBalance(player.balanceVC);}catch{player=null;}}
 function renderMyBets(){
  const host=$('historyContent');
  const query=(document.getElementById('myBetSearch')?.value||'').trim().toLowerCase();
  const filter=document.getElementById('myBetFilter')?.value||'all';
  const shown=cachedBets.filter(x=>{
   const text=`${x.periodId} ${x.betType} ${x.selection} ${x.status} ${x.resultNumber??''}`.toLowerCase();
   return (!query||text.includes(query))&&(filter==='all'||String(x.status).toLowerCase()===filter);
  });
  const tools='<div class="history-tools"><label class="history-search-label"><span class="sr-only">Search your bets</span><input id="myBetSearch" type="search" placeholder="Search period or selection…" value="'+escapeHtml(query)+'"></label><label><span class="sr-only">Filter bet status</span><select id="myBetFilter"><option value="all">All bets</option><option value="accepted">Pending</option><option value="won">Won</option><option value="lost">Lost</option></select></label></div>';
  const cards=shown.map(x=>{
   const settled=x.resultNumber!==null&&x.resultNumber!==undefined,n=Number(x.resultNumber);
   const colour=[0,2,4,6,8].includes(n)?'Red':'Green';
   const result=settled?`${n} · ${n>=5?'Big':'Small'} · ${colour}${n===0||n===5?' + Violet':''}`:'Awaiting result';
   const status=String(x.status||'pending').toUpperCase();
   return `<article class="bet-history-card"><div class="bet-history-top"><span class="bet-period">${escapeHtml(x.periodId)}</span><span class="bet-status ${escapeHtml(x.status)}">${escapeHtml(status)}</span></div><div class="bet-history-selection">${escapeHtml(x.betType)}: <strong>${escapeHtml(x.selection)}</strong></div><div class="bet-history-grid"><div><small>Stake</small><strong>${Number(x.stakeVC).toLocaleString('en-IN')} VC</strong></div><div><small>Service fee</small><strong>${Number(x.serviceFeeVC).toLocaleString('en-IN')} VC</strong></div><div><small>Credited return</small><strong>${Number(x.creditedReturnVC).toLocaleString('en-IN')} VC</strong></div></div><div class="bet-history-result"><small>Round result</small><span>${escapeHtml(result)}</span></div></article>`;
  }).join('');
  host.innerHTML=tools+'<div class="history-count">Showing '+shown.length+' of '+cachedBets.length+' recent bets</div>'+(cards?'<div class="bet-history-list">'+cards+'</div>':'<div class="empty-state">'+(cachedBets.length?'No bets match your search.':'You have not placed any bets yet.')+'</div>');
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
   cachedRounds=d.rounds||[];renderRecentResults(cachedRounds);
   $('historyContent').innerHTML=d.rounds.length?'<div class="empty-state">Recent results (oldest to newest):<br>'+d.rounds.slice().reverse().map(r=>`${escapeHtml(r.resultNumber)} · ${escapeHtml(r.resultColour)} · ${Number(r.resultNumber)>=5?'Big':'Small'}`).join('<br>')+'</div>':'<div class="empty-state">Chart data will appear after rounds settle.</div>';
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
   setBalance(d.balanceVC);window.WinGoUI.modal('Bet accepted',`${d.bet.selection} · ${d.bet.stakeVC.toLocaleString('en-IN')} VC stake\nService fee: ${d.bet.serviceFeeVC} VC\nTotal deducted: ${d.totalCostVC.toLocaleString('en-IN')} VC\nPeriod: ${d.bet.periodId}`);
   await refreshPlayer();await loadHistory();
  }catch(e){window.WinGoUI.modal(e.status===401?'Login required':'Bet not placed',e.message);if(e.status===401)player=null;}
  finally{busy=false;$('confirmButton').disabled=false;$('confirmButton').textContent='Confirm';}
 }
 $('confirmButton').addEventListener('click',submitBet);
 $('cancelButton').addEventListener('click',()=>{window.WinGoState.activeSelection=null;document.querySelectorAll('[data-bet-type]').forEach(e=>e.classList.remove('selected'));window.WinGoState.unitAmount=1;window.WinGoState.multiplier=1;window.WinGoState.quantity=1;document.querySelectorAll('[data-amount]').forEach(e=>e.classList.toggle('active',e.dataset.amount==='1'));document.querySelectorAll('[data-multiplier]').forEach(e=>e.classList.toggle('active',e.dataset.multiplier==='1'));$('totalBet').textContent='1';$('quantityValue').textContent='1';window.WinGoUI.toast('Selection cleared');});
 window.WinGoApi.health().then(s=>{if(s.database==='unavailable'||s.database==='not_configured')window.WinGoUI.toast('Database unavailable. Game is read-only.');});
 refreshPlayer();loadRound();loadHistory();
 pollTimer=setInterval(()=>{renderTimer();if(!currentRound||Date.now()>=new Date(currentRound.closesAt).getTime())loadRound();if(Math.floor(Date.now()/3000)!==Math.floor((Date.now()-1000)/3000))refreshPlayer();},1000);
})();
