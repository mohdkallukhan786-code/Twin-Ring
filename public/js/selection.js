(()=>{
const s=window.WinGoState;
const $=id=>document.getElementById(id);
const total=()=>s.unitAmount*s.multiplier*s.quantity;
const render=()=>{
  $('totalBet').textContent=Number(total()).toLocaleString('en-IN');
  $('quantityValue').textContent=s.quantity;
  const input=$('customStakeAmount');
  if(input && document.activeElement!==input) input.value=s.unitAmount;
};
const active=(selector,target)=>{document.querySelectorAll(selector).forEach(e=>e.classList.toggle('active',e===target));};
window.openStakePopup=()=>{
  const chosen=s.activeSelection;
  if(!chosen)return;
  $('stakeSelectionLabel').textContent=`${chosen.type.charAt(0).toUpperCase()+chosen.type.slice(1)} · ${chosen.selection}`;
  $('stakeBackdrop').hidden=false;
  document.body.classList.add('stake-popup-open');
  render();
  setTimeout(()=>$('customStakeAmount').focus({preventScroll:true}),80);
};
window.closeStakePopup=()=>{ $('stakeBackdrop').hidden=true; document.body.classList.remove('stake-popup-open'); };
document.querySelectorAll('[data-bet-type]').forEach(b=>b.addEventListener('click',()=>{
  s.activeSelection={type:b.dataset.betType,selection:b.dataset.selection};
  document.querySelectorAll('[data-bet-type]').forEach(e=>e.classList.toggle('selected',e===b));
  window.openStakePopup();
}));
document.querySelectorAll('[data-amount]').forEach(b=>b.addEventListener('click',()=>{
  s.unitAmount=Number(b.dataset.amount);active('[data-amount]',b);$('customStakeAmount').value=s.unitAmount;render();
}));
document.querySelectorAll('[data-multiplier]').forEach(b=>b.addEventListener('click',()=>{s.multiplier=Number(b.dataset.multiplier);active('[data-multiplier]',b);render();}));
$('customStakeAmount').addEventListener('input',e=>{
  const value=Number(e.target.value);
  s.unitAmount=Number.isFinite(value)?value:0;
  document.querySelectorAll('[data-amount]').forEach(b=>b.classList.toggle('active',Number(b.dataset.amount)===s.unitAmount));
  $('totalBet').textContent=Number(total()).toLocaleString('en-IN');
});
$('quantityMinus').addEventListener('click',()=>{s.quantity=Math.max(1,s.quantity-1);render();});
$('quantityPlus').addEventListener('click',()=>{s.quantity=Math.min(999,s.quantity+1);render();});
$('randomButton')?.addEventListener('click',()=>{const a=[...document.querySelectorAll('[data-bet-type="number"]')];a[Math.floor(Math.random()*a.length)].click();});
const clear=()=>{
  s.activeSelection=null;s.unitAmount=1;s.multiplier=1;s.quantity=1;
  document.querySelectorAll('[data-bet-type]').forEach(e=>e.classList.remove('selected'));
  document.querySelectorAll('[data-amount]').forEach(e=>e.classList.toggle('active',e.dataset.amount==='1'));
  document.querySelectorAll('[data-multiplier]').forEach(e=>e.classList.toggle('active',e.dataset.multiplier==='1'));
  $('customStakeAmount').value='1';render();window.closeStakePopup();
};
$('cancelButton').addEventListener('click',()=>{clear();window.WinGoUI.toast('Selection cancelled');});
$('stakePopupClose').addEventListener('click',()=>{window.closeStakePopup();});
$('stakeBackdrop').addEventListener('click',e=>{if(e.target===$('stakeBackdrop'))window.closeStakePopup();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('stakeBackdrop').hidden)window.closeStakePopup();});
render();
})();
