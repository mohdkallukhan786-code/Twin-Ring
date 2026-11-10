const { getPool } = require('./database');
function normalizeDateRange(fromValue, toValue) {
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
  const today = new Date().toISOString().slice(0, 10);
  const from = valid(fromValue) ? fromValue : new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const to = valid(toValue) ? toValue : today;
  if (from > to) throw new Error('Start date must be on or before end date.');
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
  if (span > 365) throw new Error('Choose a date range of 366 days or less.');
  return { from, to };
}
function emptySummary(){return {assignedPlayers:0,activePlayers:0,totalBets:0,pendingBets:0,settledBets:0,wins:0,losses:0,stakeVC:0,returnVC:0,netResultVC:0,depositRequests:0,approvedDeposits:0,pendingDeposits:0,rejectedDeposits:0,depositVC:0,withdrawalRequests:0,approvedWithdrawals:0,pendingWithdrawals:0,rejectedWithdrawals:0,withdrawalVC:0};}
async function getAgentReport(agentId, fromValue, toValue) {
  const db=getPool(),{from,to}=normalizeDateRange(fromValue,toValue);
  const assigned=await db.query(`SELECT p.id,p.phone_number,p.balance_vc,a.assigned_at FROM agent_player_assignments a JOIN players p ON p.id=a.player_id WHERE a.agent_id=$1 ORDER BY a.assigned_at DESC`,[agentId]);
  const ids=assigned.rows.map(p=>p.id);
  if(!ids.length)return {from,to,summary:emptySummary(),players:[]};
  const [bets,deposits,withdrawalTable,dailyBets,dailyDeposits]=await Promise.all([
    db.query(`SELECT player_id,COUNT(*)::int AS total_bets,COUNT(*) FILTER(WHERE status='accepted')::int AS pending_bets,COUNT(*) FILTER(WHERE status IN('won','lost'))::int AS settled_bets,COUNT(*) FILTER(WHERE status='won')::int AS wins,COUNT(*) FILTER(WHERE status='lost')::int AS losses,COALESCE(SUM(stake_vc),0)::text AS stake_vc,COALESCE(SUM(credited_return_vc),0)::text AS return_vc,COALESCE(SUM(CASE WHEN status IN('won','lost') THEN credited_return_vc-stake_vc ELSE 0 END),0)::text AS net_result_vc FROM bets WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY player_id`,[ids,from,to]),
    db.query(`SELECT player_id,COUNT(*)::int AS requests,COUNT(*) FILTER(WHERE status='approved')::int AS approved,COUNT(*) FILTER(WHERE status='pending')::int AS pending,COUNT(*) FILTER(WHERE status='rejected')::int AS rejected,COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::text AS approved_vc FROM deposit_requests WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY player_id`,[ids,from,to]),
    db.query("SELECT to_regclass('public.withdrawal_requests') AS table_name"),
    db.query(`SELECT created_at::date::text AS report_date,COUNT(*)::int AS total_bets,COUNT(*) FILTER(WHERE status='won')::int AS wins,COUNT(*) FILTER(WHERE status='lost')::int AS losses,COALESCE(SUM(stake_vc),0)::text AS stake_vc,COALESCE(SUM(credited_return_vc),0)::text AS return_vc,COALESCE(SUM(CASE WHEN status IN('won','lost') THEN credited_return_vc-stake_vc ELSE 0 END),0)::text AS net_result_vc FROM bets WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY created_at::date ORDER BY created_at::date`,[ids,from,to]),
    db.query(`SELECT created_at::date::text AS report_date,COUNT(*)::int AS requests,COUNT(*) FILTER(WHERE status='approved')::int AS approved,COUNT(*) FILTER(WHERE status='pending')::int AS pending,COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::text AS approved_vc FROM deposit_requests WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY created_at::date ORDER BY created_at::date`,[ids,from,to])
  ]);
  let withdrawals={rows:[]};
  if(withdrawalTable.rows[0]?.table_name)withdrawals=await db.query(`SELECT player_id,COUNT(*)::int AS requests,COUNT(*) FILTER(WHERE status='approved')::int AS approved,COUNT(*) FILTER(WHERE status='pending')::int AS pending,COUNT(*) FILTER(WHERE status='rejected')::int AS rejected,COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::text AS approved_vc FROM withdrawal_requests WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY player_id`,[ids,from,to]);
  let dailyWithdrawals={rows:[]};if(withdrawalTable.rows[0]?.table_name)dailyWithdrawals=await db.query(`SELECT created_at::date::text AS report_date,COUNT(*)::int AS requests,COUNT(*) FILTER(WHERE status='approved')::int AS approved,COUNT(*) FILTER(WHERE status='pending')::int AS pending,COALESCE(SUM(amount_vc) FILTER(WHERE status='approved'),0)::text AS approved_vc FROM withdrawal_requests WHERE player_id=ANY($1::bigint[]) AND created_at >= $2::date AND created_at < ($3::date+INTERVAL '1 day') GROUP BY created_at::date ORDER BY created_at::date`,[ids,from,to]);
  const byPlayer=r=>new Map(r.rows.map(x=>[String(x.player_id),x])),bm=byPlayer(bets),dm=byPlayer(deposits),wm=byPlayer(withdrawals),n=(r,k)=>Number(r?.[k]||0);
  const players=assigned.rows.map(p=>{const b=bm.get(String(p.id)),d=dm.get(String(p.id)),w=wm.get(String(p.id));return {playerId:String(p.id),phoneNumber:p.phone_number,balanceVC:n(p,'balance_vc'),assignedAt:p.assigned_at,totalBets:n(b,'total_bets'),pendingBets:n(b,'pending_bets'),settledBets:n(b,'settled_bets'),wins:n(b,'wins'),losses:n(b,'losses'),stakeVC:n(b,'stake_vc'),returnVC:n(b,'return_vc'),netResultVC:n(b,'net_result_vc'),depositRequests:n(d,'requests'),approvedDeposits:n(d,'approved'),pendingDeposits:n(d,'pending'),rejectedDeposits:n(d,'rejected'),depositVC:n(d,'approved_vc'),withdrawalRequests:n(w,'requests'),approvedWithdrawals:n(w,'approved'),pendingWithdrawals:n(w,'pending'),rejectedWithdrawals:n(w,'rejected'),withdrawalVC:n(w,'approved_vc')};});
  const sum=k=>players.reduce((t,p)=>t+p[k],0);
  const summary={assignedPlayers:players.length,activePlayers:players.filter(p=>p.totalBets||p.depositRequests||p.withdrawalRequests).length};
  for(const k of Object.keys(emptySummary()))if(!['assignedPlayers','activePlayers'].includes(k))summary[k]=sum(k);
  const dailyMap=new Map();const ensureDay=day=>{if(!dailyMap.has(day))dailyMap.set(day,{date:day,bets:0,wins:0,losses:0,stakeVC:0,returnVC:0,netResultVC:0,depositRequests:0,approvedDeposits:0,pendingDeposits:0,depositVC:0,withdrawalRequests:0,approvedWithdrawals:0,pendingWithdrawals:0,withdrawalVC:0});return dailyMap.get(day);};
  for(const r of dailyBets.rows){const d=ensureDay(r.report_date);d.bets=Number(r.total_bets);d.wins=Number(r.wins);d.losses=Number(r.losses);d.stakeVC=Number(r.stake_vc);d.returnVC=Number(r.return_vc);d.netResultVC=Number(r.net_result_vc);}
  for(const r of dailyDeposits.rows){const d=ensureDay(r.report_date);d.depositRequests=Number(r.requests);d.approvedDeposits=Number(r.approved);d.pendingDeposits=Number(r.pending);d.depositVC=Number(r.approved_vc);}
  for(const r of dailyWithdrawals.rows){const d=ensureDay(r.report_date);d.withdrawalRequests=Number(r.requests);d.approvedWithdrawals=Number(r.approved);d.pendingWithdrawals=Number(r.pending);d.withdrawalVC=Number(r.approved_vc);}
  const daily=[...dailyMap.values()].sort((a,b)=>a.date.localeCompare(b.date));
  return {from,to,summary,players,daily};
}
module.exports={getAgentReport,normalizeDateRange};
