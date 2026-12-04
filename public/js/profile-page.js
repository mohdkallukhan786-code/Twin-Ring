(()=>{
 const el=document.getElementById('profileSummary');
 const loginUrl='/account.html?return='+encodeURIComponent(location.pathname+location.search);
 window.WinGoApi.me().then(d=>{
  if(!d.authenticated){el.innerHTML=`<p>Sign in to view your player profile.</p><a class="page-link" href="${loginUrl}">Log in or create account</a>`;return;}
  const p=d.player;
  el.innerHTML=`<h2>Signed in</h2><p>Player: <strong>${String(p.phoneNumber||'Account').replace(/[&<>"']/g,'')}</strong></p><p>Virtual coin balance: <strong>${Number(p.balanceVC||0).toLocaleString('en-IN')} VC</strong></p><a class="page-link" href="/account.html">Manage account and coin requests</a>`;
 }).catch(()=>{el.innerHTML='<div class="page-empty">Profile is unavailable. Please try again.</div>';});
})();
