(()=>{
 const target=document.getElementById('resultsPanel');
 document.querySelectorAll('[data-nav]').forEach(button=>button.addEventListener('click',()=>{
  document.querySelectorAll('.nav-item').forEach(item=>item.classList.toggle('active',item===button));
  if(button.dataset.nav==='history'){
   target.scrollIntoView({behavior:'smooth',block:'start'});
   document.querySelector('.tab[data-tab="history"]')?.click();
  }else if(button.dataset.nav==='wallet'||button.dataset.nav==='profile'){
   location.href='/account.html';
  }else{
   window.scrollTo({top:0,behavior:'smooth'});
  }
 }));
})();
