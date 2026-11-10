(async function(){
  try {
    const response = await fetch('/api/system/public', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const data = await response.json();
    document.querySelectorAll('.mode[data-mode]').forEach(button => {
      const enabled = data.gamePeriods?.[button.dataset.mode] !== false;
      button.disabled = !enabled;
      button.setAttribute('aria-disabled', String(!enabled));
      if (!enabled) button.title = 'This game period is currently disabled.';
    });
    if (data.announcement?.enabled && data.announcement.title && data.announcement.message) {
      const banner = document.createElement('aside');
      banner.className = 'system-announcement';
      const title = document.createElement('strong'); title.textContent = data.announcement.title;
      const message = document.createElement('span'); message.textContent = data.announcement.message;
      banner.append(title, message);
      document.querySelector('.app-shell')?.prepend(banner);
    }
  } catch (_) { /* Game remains usable if optional public settings cannot be fetched. */ }
})();
