const router = require('express').Router();
const { getSystemSettings } = require('../services/system-settings');
router.get('/public', async (_req, res) => {
  try {
    const s = await getSystemSettings();
    res.set('Cache-Control', 'no-store');
    res.json({ maintenanceMode: s.maintenanceMode, gamePeriods: s.gamePeriods, minBetVC: s.minBetVC, maxBetVC: s.maxBetVC, announcement: s.announcement });
  } catch (err) { console.error('Public system settings failed:', err.message); res.status(503).json({ error: 'System settings are temporarily unavailable.' }); }
});
module.exports = router;
