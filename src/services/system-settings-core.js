const DEFAULTS = Object.freeze({
  maintenanceMode: false,
  maintenanceMessage: 'The game is temporarily under maintenance. Please check back soon.',
  gamePeriods: { 30: true, 60: true, 180: true, 300: true },
  minBetVC: 1,
  maxBetVC: 1000000,
  announcement: { enabled: false, title: '', message: '' }
});
function normalize(raw = {}) {
  const periods = raw.gamePeriods || {};
  const announcement = raw.announcement || {};
  return {
    maintenanceMode: raw.maintenanceMode === true,
    maintenanceMessage: typeof raw.maintenanceMessage === 'string' && raw.maintenanceMessage.trim() ? raw.maintenanceMessage.trim().slice(0, 500) : DEFAULTS.maintenanceMessage,
    gamePeriods: { 30: periods[30] !== false, 60: periods[60] !== false, 180: periods[180] !== false, 300: periods[300] !== false },
    minBetVC: Number.isSafeInteger(Number(raw.minBetVC)) && Number(raw.minBetVC) >= 1 ? Number(raw.minBetVC) : DEFAULTS.minBetVC,
    maxBetVC: Number.isSafeInteger(Number(raw.maxBetVC)) && Number(raw.maxBetVC) >= 1 ? Number(raw.maxBetVC) : DEFAULTS.maxBetVC,
    announcement: {
      enabled: announcement.enabled === true,
      title: typeof announcement.title === 'string' ? announcement.title.trim().slice(0, 120) : '',
      message: typeof announcement.message === 'string' ? announcement.message.trim().slice(0, 1000) : ''
    }
  };
}
module.exports = { DEFAULTS, normalize };
