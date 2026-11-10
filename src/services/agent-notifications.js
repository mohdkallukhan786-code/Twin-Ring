const {getPool}=require('./database');
const {ensureAgentSchema}=require('./agent-management');
async function ensureAgentNotificationsSchema(){await ensureAgentSchema();await getPool().query(`
CREATE TABLE IF NOT EXISTS agent_notifications(
 id BIGSERIAL PRIMARY KEY, agent_id BIGINT REFERENCES agent_accounts(id) ON DELETE CASCADE,
 title VARCHAR(120) NOT NULL, body VARCHAR(2000) NOT NULL,
 category VARCHAR(30) NOT NULL DEFAULT 'announcement', created_by_admin_id BIGINT REFERENCES administrators(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS agent_notifications_agent_created_idx ON agent_notifications(agent_id,created_at DESC);
CREATE TABLE IF NOT EXISTS agent_notification_reads(
 notification_id BIGINT NOT NULL REFERENCES agent_notifications(id) ON DELETE CASCADE,
 agent_id BIGINT NOT NULL REFERENCES agent_accounts(id) ON DELETE CASCADE,
 read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(notification_id,agent_id)
);`);}
async function notifyAgent(agentId,title,body,category='account',adminId=null){if(!agentId)return;try{await ensureAgentNotificationsSchema();await getPool().query('INSERT INTO agent_notifications(agent_id,title,body,category,created_by_admin_id) VALUES($1,$2,$3,$4,$5)',[agentId,String(title).slice(0,120),String(body).slice(0,2000),category,adminId]);}catch(e){console.error('Agent notification insert failed:',e.message);}}
module.exports={ensureAgentNotificationsSchema,notifyAgent};
