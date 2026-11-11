const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const clean = (v, max=2000) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0,max);
const esc = v => clean(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function config(){
  return {
    key: String(process.env.BREVO_API_KEY || '').trim(),
    to: String(process.env.WITHDRAWAL_ADMIN_EMAIL || process.env.BP_ADMIN_EMAIL || '').trim(),
    from: String(process.env.BREVO_SENDER_EMAIL || '').trim(),
    name: String(process.env.BREVO_SENDER_NAME || 'Twin-Ring').trim()
  };
}
async function sendAdminMail({subject, heading, details}){
  const c=config();
  if(!c.key || !c.to || !c.from){
    console.warn('WITHDRAWAL_EMAIL_SKIPPED: configure BREVO_API_KEY, BREVO_SENDER_EMAIL and WITHDRAWAL_ADMIN_EMAIL (or BP_ADMIN_EMAIL).');
    return {sent:false, skipped:true};
  }
  const rows=Object.entries(details||{});
  const html=`<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto"><h2>${esc(heading||'Twin-Ring notification')}</h2><table style="border-collapse:collapse;width:100%">${rows.map(([k,v])=>`<tr><th style="text-align:left;padding:8px;border:1px solid #ddd">${esc(k)}</th><td style="padding:8px;border:1px solid #ddd">${esc(v)}</td></tr>`).join('')}</table></div>`;
  const text=[heading||'Twin-Ring notification','',...rows.map(([k,v])=>`${k}: ${clean(v,1000)}`)].join('\n');
  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(ENDPOINT,{method:'POST',headers:{accept:'application/json','api-key':c.key,'content-type':'application/json'},body:JSON.stringify({sender:{name:c.name,email:c.from},to:[{email:c.to}],subject:clean(subject,180),textContent:text,htmlContent:html}),signal:controller.signal});
    const body=await response.text();
    if(!response.ok) throw new Error(`Brevo HTTP ${response.status}: ${clean(body,300)}`);
    let parsed={}; try{parsed=JSON.parse(body)}catch{}
    return {sent:true,messageId:parsed.messageId||null};
  } finally { clearTimeout(timer); }
}
module.exports={sendAdminMail};
