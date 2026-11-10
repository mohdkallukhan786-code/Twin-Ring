const { getSystemSettings } = require('../services/system-settings');

module.exports = async function maintenanceMode(req, res, next) {
  if (req.path.startsWith('/api/admin') || req.path.startsWith('/api/agent') || req.path.startsWith('/api/health') || req.path === '/admin.html' || req.path === '/agent' || req.path === '/agent.html' || req.path.startsWith('/css/') || req.path.startsWith('/js/') || req.path.startsWith('/assets/')) return next();
  try {
    const settings = await getSystemSettings();
    if (!settings.maintenanceMode) return next();
    if (req.path.startsWith('/api/')) return res.status(503).json({ error: settings.maintenanceMessage, maintenance: true });
    res.status(503).type('html').send(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>WinGo Maintenance</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#101318;color:#f4f5f7;font:16px system-ui;text-align:center;padding:24px;box-sizing:border-box"><main style="max-width:460px"><div style="font-size:42px">⚙</div><h1>We’ll be back soon</h1><p style="line-height:1.6;color:#b8c0cc">${escapeHtml(settings.maintenanceMessage)}</p><small style="color:#8993a1">WinGo · Virtual coins only</small></main></body></html>`);
  } catch (err) { console.error('Maintenance setting check failed:', err.message); next(); }
};
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
