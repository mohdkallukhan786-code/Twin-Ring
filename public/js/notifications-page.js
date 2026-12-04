(()=>{
 'use strict';
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=v=>{const d=new Date(v);return Number.isNaN(d.getTime())?'Date unavailable':d.toLocaleString();};
 const status=$('notificationStatus'),list=$('notificationList');
 async function json(url){const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json','Cache-Control':'no-cache'}});const d=await r.json().catch(()=>({}));if(r.status===401)throw new Error('Please sign in to view your notifications.');if(!r.ok)throw new Error(d.error||'Could not load notifications.');return d;}
 async function markRead(id){const r=await fetch('/api/communications/announcements/'+encodeURIComponent(id)+'/read',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Could not mark as read.');}
 function card(titleText,bodyText,time,extra=''){const article=document.createElement('article');article.className='notice-card';const h=document.createElement('h2');h.textContent=titleText;const p=document.createElement('p');p.textContent=bodyText;const meta=document.createElement('div');meta.className='notice-meta';const t=document.createElement('span');t.textContent=date(time);meta.append(t);if(extra){const e=document.createElement('span');e.textContent=extra;meta.append(e);}article.append(h,p,meta);return article;}
 async function load(){status.textContent='Loading notifications…';list.replaceChildren();try{
  const [a,w]=await Promise.all([json('/api/communications/announcements'),json('/api/communications/wallet-activity')]);
  const announcements=a.announcements||[],updates=w.updates||[];
  status.textContent=`${announcements.filter(x=>!x.isRead).length} unread announcements · ${updates.length} wallet updates`;
  if(!announcements.length&&!updates.length){status.textContent='You have no notifications yet.';return;}
  if(updates.length){const heading=document.createElement('h2');heading.textContent='Wallet request updates';list.append(heading);updates.forEach(x=>{const label=x.type==='deposit'?'Deposit':'Withdrawal';const state=x.status==='approved'?'approved':'rejected';const reason=x.adminNote?` Admin note: ${x.adminNote}`:'';list.append(card(`${label} #${x.id} ${state}`,`${Number(x.amountVC).toLocaleString('en-IN')} VC · Your ${label.toLowerCase()} request was ${state}.${reason}`,x.reviewedAt||x.createdAt,state.toUpperCase()));});}
  if(announcements.length){const heading=document.createElement('h2');heading.textContent='Announcements';list.append(heading);announcements.forEach(a=>{const item=card(a.title,a.body,a.createdAt,a.isRead?'READ':'UNREAD');if(!a.isRead){item.classList.add('unread');const meta=item.querySelector('.notice-meta');const btn=document.createElement('button');btn.className='read-btn';btn.textContent='Mark as read';btn.onclick=async()=>{btn.disabled=true;try{await markRead(a.id);await load();}catch(e){btn.disabled=false;status.textContent=e.message;}};meta.append(btn);}list.append(item);});}
 }catch(e){status.textContent=e.message;if(/sign in/i.test(e.message)){const login=document.createElement('a');login.href='/account.html?return='+encodeURIComponent(location.pathname+location.search);login.textContent='Log in or create account';status.append(' ',login);return;}const retry=document.createElement('button');retry.className='read-btn';retry.textContent='Try again';retry.onclick=load;status.append(' ',retry);}}
 $('refreshNotifications').addEventListener('click',load);load();
})();
