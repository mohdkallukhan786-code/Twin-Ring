(()=>{
  const $=id=>document.getElementById(id);
  const form=$('accountForm'),loginTab=$('loginTab'),registerTab=$('registerTab');
  const confirmWrap=$('confirmWrap'),confirmInput=$('confirmPassword'),passwordInput=$('password');
  const referralWrap=$('referralCodeWrap'),referralInput=$('referralCode');
  const submitButton=$('submitButton'),formMessage=$('formMessage');
  const accountPanel=$('accountPanel'),signedInPanel=$('signedInPanel');
  let mode='login';
  const setMessage=(text,type='')=>{formMessage.textContent=text;formMessage.className=`wg-message ${type}`.trim();};
  function setMode(next){
    mode=next;const registering=mode==='register';
    loginTab.classList.toggle('active',!registering);registerTab.classList.toggle('active',registering);
    loginTab.setAttribute('aria-selected',String(!registering));registerTab.setAttribute('aria-selected',String(registering));
    confirmWrap.hidden=!registering;referralWrap.hidden=!registering;confirmInput.required=registering;
    passwordInput.autocomplete=registering?'new-password':'current-password';
    $('heading').textContent=registering?'Create your account':'Welcome to WIN&Go';
    $('subtitle').textContent=registering?'Create an account to access your WIN&Go wallet.':'Sign in to view your balance and manage wallet requests.';
    submitButton.textContent=registering?'Create account':'Log in';setMessage('');
  }
  function showPlayer(player){
    accountPanel.hidden=true;signedInPanel.hidden=false;
    $('signedPhone').textContent=player.phoneNumber||'Player account';
    $('signedBalance').textContent=Number(player.balanceVC||0).toLocaleString('en-IN');
  }
  const params=new URLSearchParams(location.search),invitedCode=params.get('ref');
  if(invitedCode&&/^[A-Z0-9]{4,12}$/i.test(invitedCode)){referralInput.value=invitedCode.toUpperCase();referralWrap.hidden=false;}
  loginTab.addEventListener('click',()=>setMode('login'));
  registerTab.addEventListener('click',()=>setMode('register'));
  form.addEventListener('submit',async event=>{
    event.preventDefault();const phoneNumber=$('phoneNumber').value.trim(),password=passwordInput.value;
    if(mode==='register'&&password!==confirmInput.value){setMessage('The passwords do not match.','error');return;}
    submitButton.disabled=true;setMessage(mode==='register'?'Creating your account…':'Signing in…');
    try{
      const response=await fetch(`/api/auth/${mode}`,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({phoneNumber,password,referralCode:mode==='register'?referralInput.value.trim():''})});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Request failed. Please try again.');showPlayer(data.player);
    }catch(error){setMessage(error.message||'Could not reach the server. Please try again.','error');}
    finally{submitButton.disabled=false;}
  });
  $('logoutButton').addEventListener('click',async()=>{
    const button=$('logoutButton');button.disabled=true;$('signedMessage').textContent='';
    try{const response=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers:{Accept:'application/json'}});const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Could not sign out.');
      signedInPanel.hidden=true;accountPanel.hidden=false;form.reset();setMode('login');setMessage('You have been logged out.','success');
    }catch(error){$('signedMessage').textContent=error.message||'Could not sign out. Please try again.';$('signedMessage').className='wg-message error';}
    finally{button.disabled=false;}
  });
  (async()=>{try{const response=await fetch('/api/auth/me',{credentials:'same-origin',headers:{Accept:'application/json'}});const data=await response.json().catch(()=>({}));if(response.ok&&data.authenticated&&data.player)showPlayer(data.player);else if(!response.ok)setMessage(data.error||'Could not check your account session.','error');}catch{setMessage('Could not check your session. Please refresh the page.','error');}})();
})();
