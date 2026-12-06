(() => {
  'use strict';

  const NAV_ID = 'wingo-player-navigation';
  const STYLE_ID = 'wingo-player-navigation-style';
  const items = [
    { id: 'home', label: 'Home', href: '/', icon: '⌂' },
    { id: 'play', label: 'Play', href: '/play', icon: '◉' },
    { id: 'promotion', label: 'Invite Friends', href: '/referrals', icon: '✦' },
    { id: 'wallet', label: 'Wallet', href: '/wallet', icon: '◈' },
    { id: 'account', label: 'Account', href: '/account.html', icon: '◎' }
  ];

  function currentSection(pathname) {
    const path = pathname.replace(/\/$/, '') || '/';
    if (path === '/' || path === '/home.html' || path === '/index.html') return 'home';
    if (path === '/play' || path === '/play.html' || path === '/results' || path === '/results.html' || path === '/my-bets' || path === '/my-bets.html' || path === '/game-history' || path === '/game-history.html') return 'play';
    if (path === '/referrals' || path === '/referrals.html') return 'promotion';
    if (path === '/wallet' || path.startsWith('/wallet/') || path === '/transactions' || path === '/transactions.html') return 'wallet';
    return 'account';
  }

  function installStylesheet() {
    if (document.getElementById(STYLE_ID)) return;
    const link = document.createElement('link');
    link.id = STYLE_ID;
    link.rel = 'stylesheet';
    link.href = '/css/player-navigation.css';
    document.head.appendChild(link);
  }

  function renderNavigation() {
    document.querySelectorAll('.bottom-nav, .wg-bottom-nav, nav[aria-label="Main navigation"]').forEach(nav => nav.remove());
    document.getElementById(NAV_ID)?.remove();

    const active = currentSection(window.location.pathname);
    const nav = document.createElement('nav');
    nav.id = NAV_ID;
    nav.className = 'player-bottom-nav';
    nav.setAttribute('aria-label', 'Main navigation');

    items.forEach(item => {
      const link = document.createElement('a');
      link.className = 'player-nav-item';
      link.href = item.href;
      link.dataset.nav = item.id;
      link.setAttribute('aria-label', item.label);
      if (item.id === active) {
        link.classList.add('is-active');
        link.setAttribute('aria-current', 'page');
      }
      const icon = document.createElement('span');
      icon.className = 'player-nav-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = item.icon;
      const label = document.createElement('span');
      label.className = 'player-nav-label';
      label.textContent = item.label;
      link.append(icon, label);
      nav.appendChild(link);
    });
    document.body.appendChild(nav);
    document.documentElement.classList.add('has-player-navigation');
  }

  function init() {
    installStylesheet();
    renderNavigation();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
