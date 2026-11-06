(() => {
 const $=id=>document.getElementById(id);
 const escapeHTML=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const coins=v=>Number(v||0).toLocaleString('en-IN');
 async function load(){try{const response=await fetch('/api/referrals/me',{credentials:'same-origin',headers:{Accept:'application/json'}});const data=await response.json().catch(()=>({}));if(response.status===401){location.href='/account.html';return;}if(!response.ok)throw new Error(data.error||'Could not load invitations.');
  $('referralCode').textContent=data.referralCode;$('referralLink').value=data.referralLink;['copyCode','copyLink','shareLink'].forEach(id=>$(id).disabled=false);
  $('totalInvited').textContent=data.summary.total;$('qualifiedInvited').textContent=data.summary.qualified;$('rewardedInvited').textContent=data.summary.rewarded;
  $('rewardNotice').textContent=data.rewardNotice;
  $('referralList').innerHTML=data.referrals.length?data.referrals.map(x=>`<div class="referral-row"><div><strong>${escapeHTML(x.phoneNumber)}</strong><small>${new Date(x.createdAt).toLocaleDateString()} · ${Number(x.rewardsCount)} reward(s), ${coins(x.rewardsVC)} VC</small></div><span class="referral-status">${escapeHTML(x.status)}</span></div>`).join(''):'<div class="page-empty">No one has joined through your code yet.</div>';
  const rewards=data.rewards||[];$('referralRewardHistory').innerHTML=rewards.length?rewards.map(r=>`<div class="referral-row"><div><strong>${coins(r.rewardVC)} VC credited</strong><small>${escapeHTML(r.referredPhone)} · Deposit ${r.depositNumber} (${coins(r.depositAmountVC)} VC at ${r.percentage}%) · ${new Date(r.createdAt).toLocaleString()}</small></div><span class="referral-status">Credited</span></div>`).join(''):'<div class="page-empty">No referral rewards credited yet.</div>';
 }catch(e){$('referralList').textContent=e.message||'Could not load invitations.';$('referralRewardHistory').textContent=e.message||'Could not load rewards.';}}
 async function copy(value,button){try{await navigator.clipboard.writeText(value);const old=button.textContent;button.textContent='Copied';setTimeout(()=>button.textContent=old,1400);}catch{window.prompt('Copy this invitation:',value);}}
 $('copyCode').addEventListener('click',()=>copy($('referralCode').textContent,$('copyCode')));$('copyLink').addEventListener('click',()=>copy($('referralLink').value,$('copyLink')));
 $('shareLink').addEventListener('click',async()=>{const url=$('referralLink').value;if(navigator.share){try{await navigator.share({title:'Join me on WinGo',text:'Create your WinGo account using my invitation link.',url});}catch{}}else copy(url,$('shareLink'));});load();
})();
