const { getPool, ensurePhase3Schema } = require('./database');
let schemaPromise;
async function ensureAgentSchema(){
  if(!schemaPromise){schemaPromise=(async()=>{
    await ensurePhase3Schema();
    await getPool().query(`
      CREATE TABLE IF NOT EXISTS agent_accounts (
        id BIGSERIAL PRIMARY KEY,
        agent_code VARCHAR(20) UNIQUE NOT NULL,
        username VARCHAR(40) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login_at TIMESTAMPTZ
      );
      CREATE TABLE IF NOT EXISTS agent_player_assignments (
        id BIGSERIAL PRIMARY KEY,
        agent_id BIGINT NOT NULL REFERENCES agent_accounts(id),
        player_id BIGINT NOT NULL REFERENCES players(id),
        assigned_by_admin_id BIGINT REFERENCES administrators(id),
        assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(player_id)
      );
      CREATE INDEX IF NOT EXISTS agent_assignments_agent_idx ON agent_player_assignments(agent_id,assigned_at DESC);
      CREATE INDEX IF NOT EXISTS agent_assignments_player_idx ON agent_player_assignments(player_id);
    `);
  })().catch(e=>{schemaPromise=null;throw e;});}
  await schemaPromise;
}
module.exports={ensureAgentSchema};
