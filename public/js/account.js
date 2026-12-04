(()=>{
  const $=id=>document.getElementById(id);
  const loading=$('walletLoading'),signedInPanel=$('signedInPanel');
  const accountUrl=()=>{
    const target=new URL('/account.html',location.origin);
    target.searchParams.set('return',location.pathname+location.search);
    const ref=new URLSearchParams(location.search).get('ref');
    if(ref&&/^[A-Z0-9]{4,12}$/i.test(ref))target.searchParams.set('ref',ref.toUpperCase());
    return target.pathname+target.search;
  };
  function showPlayer(player){
    loading.hidden=true;
    signedInPanel.hidden=false;
    $('signedPhone').textContent=player.phoneNumber||'Player account';
    $('signedBalance').textContent=Number(player.balanceVC||0).toLocaleString('en-IN');
  }
  async function checkSession(){
    try{
      const response=await fetch('/api/auth/me',{credentials:'same-origin',headers:{Accept:'application/json'}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Could not check your account session.');
      if(data.authenticated&&data.player){showPlayer(data.player);return;}
      location.replace(accountUrl());
    }catch(error){
      loading.hidden=false;
      loading.textContent=error.message||'Could not check your session. Please refresh the page.';
    }
  }
  $('logoutButton').addEventListener('click',async()=>{
    const button=$('logoutButton');button.disabled=true;$('signedMessage').textContent='';
    try{
      const response=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Could not sign out.');
      location.replace('/account.html?return=%2Fwallet');
    }catch(error){
      $('signedMessage').textContent=error.message||'Could not sign out. Please try again.';
      $('signedMessage').className='wg-message error';
    }finally{button.disabled=false;}
  });
  checkSession();
})();
