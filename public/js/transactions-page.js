(()=>{
 'use strict';
 const list=document.getElementById('transactionsList');
 const filter=document.getElementById('transactionFilter');
 const summary=document.getElementById('transactionSummary');
 const refresh=document.getElementById('refreshTransactions');
 let transactions=[];
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=value=>Number(value||0).toLocaleString('en-IN');
 const date=value=>{const d=new Date(value);return Number.isNaN(d.getTime())?'Date unavailable':d.toLocaleString();};
 const title=type=>String(type||'transaction').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
 function render(){
  const selected=filter.value;
  const shown=transactions.filter(t=>{
   if(selected==='credit')return Number(t.amountVC)>0;
   if(selected==='debit')return Number(t.amountVC)<0;
   if(selected==='bet')return /bet|fee|payout/i.test(t.type);
   if(selected==='request')return Boolean(t.requestId)||/coin_request|request|approval|admin_virtual_credit/i.test(t.type);
   return true;
  });
  summary.textContent=`Showing ${shown.length} of ${transactions.length} loaded ledger entries.`;
  if(!shown.length){list.innerHTML='<div class="page-empty">No transactions match this filter.</div>';return;}
  list.innerHTML=shown.map(t=>{
   const amount=Number(t.amountVC)||0, positive=amount>0;
   return `<article class="transaction-row">
    <div class="transaction-main"><strong>${esc(title(t.type))}</strong><small>${esc(date(t.createdAt))}${t.requestId?` · Request #${esc(t.requestId)}`:''}</small></div>
    <div class="transaction-values"><strong class="${positive?'transaction-credit':amount<0?'transaction-debit':''}">${amount>0?'+':''}${fmt(amount)} VC</strong><small>Balance after: ${fmt(t.balanceAfterVC)} VC</small></div>
   </article>`;
  }).join('');
 }
 async function load(){
  refresh.disabled=true;summary.textContent='Loading transaction history…';
  try{
   const response=await fetch('/api/wallet/transactions?limit=50',{credentials:'same-origin',headers:{Accept:'application/json'}});
   const data=await response.json().catch(()=>({}));
   if(response.status===401){list.innerHTML='<div class="page-empty">Please log in to view your transactions.<br><a href="/account.html">Log in or create an account</a></div>';summary.textContent='Sign-in required';return;}
   if(!response.ok)throw new Error(data.error||'Could not load transaction history.');
   transactions=Array.isArray(data.transactions)?data.transactions:[];
   render();
  }catch(error){list.innerHTML=`<div class="page-empty">${esc(error.message||'Transaction history is unavailable.')}<br>Please try again.</div>`;summary.textContent='Unable to load transactions';}
  finally{refresh.disabled=false;}
 }
 filter.addEventListener('change',render);refresh.addEventListener('click',load);load();
})();