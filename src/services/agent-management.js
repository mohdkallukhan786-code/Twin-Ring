const {getPool,ensurePhase3Schema}=require('./database');
let schemaPromise;
async function ensureAgentSchema(){
 if(!schemaPromise){schemaPromise=(async()=>{
  await ensurePhase3Schema();
  const db=getPool();
  await db.query(`
   CREATE TABLE IF NOT EXISTS agent_accounts(
    id BIGSERIAL PRIMARY KEY,agent_code VARCHAR(20) UNIQUE NOT NULL,username VARCHAR(40) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,is_active BOOLEAN NOT NULL DEFAULT TRUE,
    can_view_dashboard BOOLEAN NOT NULL DEFAULT TRUE,can_view_players BOOLEAN NOT NULL DEFAULT TRUE,
    can_view_reports BOOLEAN NOT NULL DEFAULT TRUE,can_view_commissions BOOLEAN NOT NULL DEFAULT TRUE,
    max_assigned_players INTEGER CHECK(max_assigned_players IS NULL OR max_assigned_players>=0),
    max_daily_assignments INTEGER CHECK(max_daily_assignments IS NULL OR max_daily_assignments>=0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),last_login_at TIMESTAMPTZ
   );
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS can_view_dashboard BOOLEAN NOT NULL DEFAULT TRUE;
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS can_view_players BOOLEAN NOT NULL DEFAULT TRUE;
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS can_view_reports BOOLEAN NOT NULL DEFAULT TRUE;
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS can_view_commissions BOOLEAN NOT NULL DEFAULT TRUE;
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS max_assigned_players INTEGER;
   ALTER TABLE agent_accounts ADD COLUMN IF NOT EXISTS max_daily_assignments INTEGER;
   CREATE TABLE IF NOT EXISTS agent_player_assignments(
    id BIGSERIAL PRIMARY KEY,agent_id BIGINT NOT NULL REFERENCES agent_accounts(id),player_id BIGINT NOT NULL REFERENCES players(id),
    assigned_by_admin_id BIGINT REFERENCES administrators(id),assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),UNIQUE(player_id)
   );
   CREATE INDEX IF NOT EXISTS agent_assignments_agent_idx ON agent_player_assignments(agent_id,assigned_at DESC);
   CREATE INDEX IF NOT EXISTS agent_assignments_player_idx ON agent_player_assignments(player_id);
   CREATE TABLE IF NOT EXISTS agent_commissions(
    id BIGSERIAL PRIMARY KEY,agent_id BIGINT NOT NULL REFERENCES agent_accounts(id),amount_vc BIGINT NOT NULL CHECK(amount_vc>0),
    period_from DATE,period_to DATE,note VARCHAR(250),status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','paid')),
    created_by_admin_id BIGINT REFERENCES administrators(id),reviewed_by_admin_id BIGINT REFERENCES administrators(id),paid_by_admin_id BIGINT REFERENCES administrators(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),reviewed_at TIMESTAMPTZ,paid_at TIMESTAMPTZ,
    CHECK(period_from IS NULL OR period_to IS NULL OR period_from<=period_to)
   );
   CREATE INDEX IF NOT EXISTS agent_commissions_agent_created_idx ON agent_commissions(agent_id,created_at DESC);
   CREATE INDEX IF NOT EXISTS agent_commissions_status_created_idx ON agent_commissions(status,created_at DESC);
   CREATE TABLE IF NOT EXISTS agent_activity_log(
    id BIGSERIAL PRIMARY KEY,agent_id BIGINT REFERENCES agent_accounts(id) ON DELETE SET NULL,
    action VARCHAR(50) NOT NULL,details JSONB NOT NULL DEFAULT '{}'::jsonb,ip_address VARCHAR(80),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );
   CREATE INDEX IF NOT EXISTS agent_activity_agent_created_idx ON agent_activity_log(agent_id,created_at DESC);
  `);
 })().catch(e=>{schemaPromise=null;throw e;});}
 await schemaPromise;
}
async function recordAgentActivity(agentId,action,details={},ipAddress=null){
 try{await ensureAgentSchema();await getPool().query('INSERT INTO agent_activity_log(agent_id,action,details,ip_address) VALUES($1,$2,$3::jsonb,$4)',[agentId||null,action,JSON.stringify(details||{}),ipAddress||null]);}
 catch(e){console.error('Agent activity log failed:',e.message);}
}
module.exports={ensureAgentSchema,recordAgentActivity};
