(() => {
  const menu = document.getElementById('homeMenuButton');
  menu?.addEventListener('click', () => { window.location.href = '/account.html'; });
  // Balance is intentionally not guessed; the wallet remains the authoritative view.
  const balance = document.getElementById('homeBalance');
  if (balance) balance.innerHTML = '— <small>VC</small>';
})();
