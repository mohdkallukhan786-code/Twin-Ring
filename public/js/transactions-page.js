(()=>{
 'use strict';
 const list=document.getElementById('transactionsList');
 const filter=document.getElementById('transactionFilter');
 const search=document.getElementById('transactionSearch');
 const summary=document.getElementById('transactionSummary');
 const count=document.getElementById('transactionCount');
 const refresh=document.getElementById('refreshTransactions');
 let transactions=[];
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=value=>Number(value||0).toLocaleString('en-IN');
 const date=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'Date unavailable':d.toLocaleString('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});};
 const title=type=>String(type||'transaction').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 const category=type=>{const t=String(type||'').toLowerCase();if(t.includes('deposit'))return'deposit';if(t.includes('withdraw'))return'withdrawal';if(/bet|payout|service_fee/.test(t))return'game';return'other';};
 function render(){
  const selected=filter.value, term=search.value.trim().toLowerCase();
  const shown=transactions.filter(t=>{
   const amount=Number(t.amountVC)||0, kind=category(t.type), type=String(t.type||'').toLowerCase();
   if(selected==='deposit'&&kind!=='deposit')return false;
   if(selected==='withdrawal'&&kind!=='withdrawal')return false;
   if(selected==='game'&&kind!=='game')return false;
   if(selected==='credit'&&amount<=0)return false;
   if(selected==='debit'&&amount>=0)return false;
   if(selected==='request'&&!Boolean(t.requestId)&&!/coin_request|request|approval|admin_virtual_credit/.test(type))return false;
   if(term&&!`${type} ${t.requestId||''} ${date(t.createdAt)}`.toLowerCase().includes(term))return false;
   return true;
  });
  count.textContent=fmt(shown.length);
  summary.textContent=`Showing ${shown.length} of ${transactions.length} loaded entries`;
  if(!shown.length){list.innerHTML='<div class="wg-transaction-empty"><span>⌕</span><strong>No matching transactions</strong><small>Try another filter or search term.</small></div>';return;}
  list.innerHTML=shown.map(t=>{
   const amount=Number(t.amountVC)||0, positive=amount>0, kind=category(t.type), label=kind==='deposit'?'Deposit':kind==='withdrawal'?'Withdrawal':kind==='game'?'Game':'Wallet';
   const sign=positive?'+':'';
   return `<article class="wg-transaction-item">
    <span class="wg-transaction-type-icon ${positive?'is-credit':'is-debit'}">${kind==='deposit'?'↓':kind==='withdrawal'?'↑':kind==='game'?'◎':'◆'}</span>
    <div class="wg-transaction-main"><strong>${esc(title(t.type))}</strong><span class="wg-transaction-meta"><i>${esc(label)}</i>${esc(date(t.createdAt))}${t.requestId?` · Ref #${esc(t.requestId)}`:''}</span><small>Balance after: ${fmt(t.balanceAfterVC)} VC</small></div>
    <div class="wg-transaction-amount"><strong class="${positive?'is-credit':amount<0?'is-debit':'is-neutral'}">${sign}${fmt(amount)}</strong><small>VC</small><span>${positive?'CREDIT':amount<0?'DEBIT':'RECORD'}</span></div>
   </article>`;
  }).join('');
 }
 async function load(){
  refresh.disabled=true;summary.textContent='Loading your activity…';
  try{
   const response=await fetch('/api/wallet/transactions?limit=50',{credentials:'same-origin',headers:{Accept:'application/json'}});
   const data=await response.json().catch(()=>({}));
   if(response.status===401){const loginUrl='/account.html?return='+encodeURIComponent(location.pathname+location.search);list.innerHTML=`<div class="wg-transaction-empty"><strong>Sign in to view transactions</strong><small><a href="${loginUrl}">Log in or create an account</a></small></div>`;summary.textContent='Sign-in required';count.textContent='—';return;}
   if(!response.ok)throw new Error(data.error||'Could not load transaction history.');
   transactions=Array.isArray(data.transactions)?data.transactions:[];render();
  }catch(error){list.innerHTML=`<div class="wg-transaction-empty"><strong>${esc(error.message||'Transaction history is unavailable.')}</strong><small>Please try again.</small></div>`;summary.textContent='Unable to load transactions';count.textContent='—';}
  finally{refresh.disabled=false;}
 }
 filter.addEventListener('change',render);search.addEventListener('input',render);refresh.addEventListener('click',load);load();
})();
