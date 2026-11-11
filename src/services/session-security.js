const { getPool } = require('./database');

const SESSION_FIELDS = new Set(['adminId', 'agentId', 'playerId']);

async function revokeAccountSessions(field, accountId) {
  if (!SESSION_FIELDS.has(field) || !/^\d+$/.test(String(accountId))) {
    throw new Error('Invalid session revocation target.');
  }
  const result = await getPool().query(
    `DELETE FROM user_sessions WHERE sess->>'${field}' = $1`,
    [String(accountId)]
  );
  return result.rowCount;
}

module.exports = { revokeAccountSessions };
