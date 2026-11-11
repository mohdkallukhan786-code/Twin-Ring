/* Structured admin navigation and finance workbench shortcuts. Existing section IDs and permissions are preserved. */
(()=>{
 const nav=document.getElementById('mainNav');if(!nav||nav.dataset.grouped==='1')return;nav.dataset.grouped='1';
 const groups=[
  ['WORKSPACE','overview game'],
  ['MONEY & REQUESTS','finance'],
  ['PEOPLE','users agents staff'],
  ['INSIGHTS & SYSTEM','reports audit system']
 ];
 groups.forEach(([label,keys])=>{
  const wrap=document.createElement('section');wrap.className='nav-group';
  const title=document.createElement('div');title.className='nav-group-title';title.textContent=label;wrap.appendChild(title);
  keys.split(' ').forEach(key=>{const b=nav.querySelector(`[data-section="${key}"]`);if(b)wrap.appendChild(b)});
  if(wrap.querySelector('.nav-item'))nav.appendChild(wrap);
 });
 // Finance subtabs jump to existing work areas; no duplicate APIs or permissions are introduced.
 const finance=document.getElementById('view-finance');
 if(finance&&!document.getElementById('financeWorkspaceTabs')){
  const tabs=document.createElement('nav');tabs.id='financeWorkspaceTabs';tabs.className='finance-workspace-tabs';tabs.setAttribute('aria-label','Finance categories');
  tabs.innerHTML='<button type="button" data-finance-anchor="depositRequests">Deposits</button><button type="button" data-finance-anchor="withdrawalRequests">Withdrawals</button><button type="button" data-finance-anchor="referralRewardHistory">Referral rewards</button><button type="button" data-finance-anchor="requests">Other requests</button>';
  finance.querySelector('.page-intro')?.insertAdjacentElement('afterend',tabs);
  tabs.addEventListener('click',e=>{const b=e.target.closest('[data-finance-anchor]');if(!b)return;const target=document.getElementById(b.dataset.financeAnchor);target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});tabs.querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));});
 }
 // Better return-to-top utility on long admin workspaces.
 if(!document.getElementById('adminTopButton')){const b=document.createElement('button');b.id='adminTopButton';b.type='button';b.className='admin-top-button';b.textContent='↑ Top';b.setAttribute('aria-label','Back to top');document.body.appendChild(b);b.addEventListener('click',()=>window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));window.addEventListener('scroll',()=>b.classList.toggle('visible',window.scrollY>500),{passive:true});}
})();
