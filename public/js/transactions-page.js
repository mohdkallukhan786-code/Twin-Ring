(()=>{
 'use strict';
 const list=document.getElementById('transactionsList');
 const direction=document.getElementById('transactionFilter');
 const search=document.getElementById('transactionSearch');
 const summary=document.getElementById('transactionSummary');
 const refresh=document.getElementById('refreshTransactions');
 const categoryButtons=[...document.querySelectorAll('[data-filter]')];
 let transactions=[],category='all';
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=value=>Number(value||0).toLocaleString('en-IN',{maximumFractionDigits:2});
 const date=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'Date unavailable':d.toLocaleString('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});};
 const title=type=>String(type||'transaction').replace(/[_-]/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 function classify(type){const v=String(type||'').toLowerCase();if(/deposit|deposit_request|deposit_approved/.test(v))return 'deposit';if(/withdraw/.test(v))return 'withdrawal';if(/bet|wager|fee|win|loss|game|payout/.test(v))return 'game';return 'other';}
 function iconFor(kind){return kind==='deposit'?'↓':kind==='withdrawal'?'↑':kind==='game'?'◉':'◆';}
 function render(){
  const needle=search.value.trim().toLowerCase(),dir=direction.value;
  const shown=transactions.filter(t=>{
   const amount=Number(t.amountVC)||0,kind=classify(t.type);
   if(category!=='all'&&kind!==category)return false;
   if(dir==='credit'&&amount<=0)return false;
   if(dir==='debit'&&amount>=0)return false;
   if(needle&&!`${t.type||''} ${t.requestId||''} ${t.createdAt||''}`.toLowerCase().includes(needle))return false;
   return true;
  });
  summary.textContent=`${shown.length} of ${transactions.length} posted entries`;
  if(!shown.length){list.innerHTML='<div class="transaction-empty"><span>◌</span><strong>No matching activity</strong><small>Try another category or search term.</small></div>';return;}
  list.innerHTML=shown.map(t=>{
   const amount=Number(t.amountVC)||0,positive=amount>0,kind=classify(t.type),ref=t.requestId?`Request #${esc(t.requestId)}`:'Ledger entry';
   return `<article class="transaction-card">
    <span class="transaction-icon ${kind}" aria-hidden="true">${iconFor(kind)}</span>
    <div class="transaction-copy"><strong>${esc(title(t.type))}</strong><small>${esc(date(t.createdAt))}</small><span class="transaction-reference">${ref}</span></div>
    <div class="transaction-amount"><strong class="${positive?'transaction-credit':amount<0?'transaction-debit':'transaction-neutral'}">${positive?'+':''}${fmt(amount)} <small>VC</small></strong><span class="transaction-posted"><i></i> Posted</span><small class="transaction-balance">Balance ${fmt(t.balanceAfterVC)} VC</small></div>
   </article>`;
  }).join('');
 }
 async function load(){
  refresh.disabled=true;summary.textContent='Loading transaction history…';
  try{
   const response=await fetch('/api/wallet/transactions?limit=50',{credentials:'same-origin',headers:{Accept:'application/json'}});
   const data=await response.json().catch(()=>({}));
   if(response.status===401){list.innerHTML='<div class="transaction-empty"><strong>Sign in required</strong><small><a href="/account.html">Log in or create an account</a> to view your transactions.</small></div>';summary.textContent='Sign-in required';return;}
   if(!response.ok)throw new Error(data.error||'Could not load transaction history.');
   transactions=Array.isArray(data.transactions)?data.transactions:[];render();
  }catch(error){list.innerHTML=`<div class="transaction-empty"><strong>Transaction history unavailable</strong><small>${esc(error.message||'Please try again.')}</small></div>`;summary.textContent='Unable to load transactions';}
  finally{refresh.disabled=false;}
 }
 direction.addEventListener('change',render);search.addEventListener('input',render);refresh.addEventListener('click',load);
 categoryButtons.forEach(button=>button.addEventListener('click',()=>{category=button.dataset.filter;categoryButtons.forEach(item=>item.classList.toggle('active',item===button));render();}));
 load();
})();