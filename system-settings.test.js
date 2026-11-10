const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULTS, normalize } = require('./src/services/system-settings-core');

test('system settings default to all four game periods enabled and safe bet limits', () => {
  const settings = normalize();
  assert.deepEqual(settings.gamePeriods, { 30: true, 60: true, 180: true, 300: true });
  assert.equal(settings.maintenanceMode, false);
  assert.equal(settings.minBetVC, 1);
  assert.equal(settings.maxBetVC, 1000000);
});

test('system settings normalize disabled periods and announcement content safely', () => {
  const settings = normalize({
    maintenanceMode: true,
    maintenanceMessage: 'Scheduled maintenance',
    gamePeriods: { 30: true, 60: false, 180: true, 300: false },
    minBetVC: 5,
    maxBetVC: 5000,
    announcement: { enabled: true, title: 'Notice', message: 'A short update' }
  });
  assert.equal(settings.maintenanceMode, true);
  assert.deepEqual(settings.gamePeriods, { 30: true, 60: false, 180: true, 300: false });
  assert.equal(settings.minBetVC, 5);
  assert.equal(settings.maxBetVC, 5000);
  assert.equal(settings.announcement.enabled, true);
  assert.equal(settings.announcement.title, 'Notice');
});

test('invalid or missing configuration values fall back to safe defaults', () => {
  const settings = normalize({ gamePeriods: { 30: false }, minBetVC: -1, maxBetVC: 'bad', announcement: { enabled: 'yes' } });
  assert.equal(settings.gamePeriods[30], false);
  assert.equal(settings.gamePeriods[60], true);
  assert.equal(settings.minBetVC, DEFAULTS.minBetVC);
  assert.equal(settings.maxBetVC, DEFAULTS.maxBetVC);
  assert.equal(settings.announcement.enabled, false);
});
