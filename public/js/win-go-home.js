(()=>{
  const balance=document.getElementById('homeBalance');
  if(!balance||!window.WinGoApi?.me)return;
  window.WinGoApi.me().then(data=>{
    if(!data?.authenticated||!data.player)return;
    const amount=Number(data.player.balanceVC);
    if(!Number.isFinite(amount))return;
    balance.replaceChildren(document.createTextNode(amount.toLocaleString('en-IN')));
    const unit=document.createElement('i');unit.textContent='VC';balance.append(' ',unit);
  }).catch(()=>{});
})();
