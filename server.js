'use strict';
const express=require('express');
const crypto=require('node:crypto');
const path=require('node:path');
const {SYMBOLS,createRound,verifyRound,listBetCatalog,validateBet,settleBets}=require('./src/game-engine');
const app=express(); const PORT=Number(process.env.PORT||3000);
app.disable('x-powered-by'); app.use(express.json({limit:'32kb'})); app.use(express.static(path.join(__dirname,'public')));
let nonce=0, serverSeed=crypto.randomBytes(32).toString('hex');
let commitment=crypto.createHash('sha256').update(serverSeed).digest('hex');
const history=[];
app.get('/api/health',(_q,r)=>r.json({ok:true,mode:'virtual-coins-only',engine:'twin-ring-v1'}));
app.get('/api/config',(_q,r)=>r.json({title:'Twin-Ring',mode:'virtual-coins-only',symbols:SYMBOLS,betCatalog:listBetCatalog(),fairness:{algorithm:'HMAC-SHA256 + rejection sampling',commitment,outcomeCount:64}}));
app.get('/api/history',(_q,r)=>r.json({rounds:history.slice(-10).reverse()}));
app.post('/api/round',(req,res)=>{
  const clientSeed=String(req.body?.clientSeed||'').trim(), raw=req.body?.bets;
  if(!clientSeed||clientSeed.length>128) return res.status(400).json({error:'Enter a client seed of 1–128 characters.'});
  if(!Array.isArray(raw)||raw.length<1||raw.length>4) return res.status(400).json({error:'Choose between 1 and 4 bets.'});
  const bets=[];
  for(const item of raw){const v=validateBet(item);if(!v.ok)return res.status(400).json({error:v.error});bets.push(v.bet);}
  const r=createRound({serverSeed,clientSeed,nonce:++nonce});
  const settlement=settleBets(bets,r.innerSymbol,r.outerSymbol);
  const record={roundId:r.nonce,clientSeed,serverSeedCommitment:commitment,revealedServerSeed:serverSeed,
    innerSymbol:r.innerSymbol,outerSymbol:r.outerSymbol,outcomeIndex:r.outcomeIndex,bets,settlement,createdAt:new Date().toISOString()};
  history.push(record); if(history.length>100)history.shift();
  const valid=verifyRound(record);
  serverSeed=crypto.randomBytes(32).toString('hex'); commitment=crypto.createHash('sha256').update(serverSeed).digest('hex');
  res.json({round:record,verification:{valid},nextCommitment:commitment});
});
app.get('/api/verify/:id',(req,res)=>{
  const r=history.find(x=>String(x.roundId)===String(req.params.id));
  if(!r)return res.status(404).json({error:'Round not found in this server session.'});
  res.json({round:r,valid:verifyRound(r)});
});
app.get('/{*splat}',(req,res,next)=>req.path.startsWith('/api/')?next():res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT,()=>console.log(`Twin-Ring running at http://localhost:${PORT}`));
