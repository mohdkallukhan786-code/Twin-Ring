'use strict';
const crypto = require('node:crypto');

const SYMBOLS = {
  inner: [
    {name:'Sun',count:3,emoji:'☀️'}, {name:'Moon',count:2,emoji:'🌙'},
    {name:'Star',count:1,emoji:'⭐'}, {name:'Gem',count:1,emoji:'💎'},
    {name:'Flame',count:1,emoji:'🔥'}
  ],
  outer: [
    {name:'Sun',count:3,emoji:'☀️'}, {name:'Moon',count:2,emoji:'🌙'},
    {name:'Star',count:1,emoji:'⭐'}, {name:'Lightning',count:1,emoji:'⚡'},
    {name:'Wave',count:1,emoji:'🌊'}
  ]
};
const INNER = SYMBOLS.inner.flatMap(s => Array(s.count).fill(s.name));
const OUTER = SYMBOLS.outer.flatMap(s => Array(s.count).fill(s.name));
const OUTCOME_COUNT = 64;
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');

function uniformInt(serverSeed, clientSeed, nonce, upper, label) {
  const limit = Math.floor(0x100000000 / upper) * upper;
  for (let counter = 0; ; counter++) {
    const digest = crypto.createHmac('sha256', serverSeed)
      .update(`${clientSeed}|${nonce}|${label}|${counter}`).digest();
    for (let offset = 0; offset < digest.length; offset += 4) {
      if (offset + 4 > digest.length) break;
      const n = digest.readUInt32BE(offset);
      if (n < limit) return n % upper;
    }
  }
}
function createRound({serverSeed, clientSeed, nonce}) {
  if (!serverSeed || !clientSeed || !Number.isSafeInteger(nonce) || nonce < 1) throw new Error('Invalid round inputs');
  const i = uniformInt(serverSeed, clientSeed, nonce, 8, 'inner');
  const o = uniformInt(serverSeed, clientSeed, nonce, 8, 'outer');
  return {nonce, outcomeIndex:i*8+o, innerSymbol:INNER[i], outerSymbol:OUTER[o], serverSeedCommitment:sha256(serverSeed)};
}
function verifyRound(r) {
  if (!r || !r.revealedServerSeed || !r.clientSeed) return false;
  const nonce = Number(r.roundId ?? r.nonce);
  if (!Number.isSafeInteger(nonce) || sha256(r.revealedServerSeed) !== r.serverSeedCommitment) return false;
  const result = createRound({serverSeed:r.revealedServerSeed, clientSeed:r.clientSeed, nonce});
  return result.outcomeIndex === Number(r.outcomeIndex) &&
    result.innerSymbol === r.innerSymbol && result.outerSymbol === r.outerSymbol;
}
function allOutcomes() {
  return Array.from({length:64}, (_,index) => ({
    index, innerIndex:Math.floor(index/8), outerIndex:index%8,
    innerSymbol:INNER[Math.floor(index/8)], outerSymbol:OUTER[index%8]
  }));
}
function matches(b,o) {
  switch(b.type) {
    case 'INNER_SYMBOL': return o.innerSymbol===b.symbol;
    case 'OUTER_SYMBOL': return o.outerSymbol===b.symbol;
    case 'EITHER_SYMBOL': return o.innerSymbol===b.symbol || o.outerSymbol===b.symbol;
    case 'SAME_SYMBOL': return o.innerSymbol===o.outerSymbol;
    case 'DIFFERENT_SYMBOLS': return o.innerSymbol!==o.outerSymbol;
    case 'SHARED_SET': return ['Sun','Moon','Star'].includes(o.innerSymbol) && ['Sun','Moon','Star'].includes(o.outerSymbol);
    case 'EXACT_PAIR': return o.innerSymbol===b.innerSymbol && o.outerSymbol===b.outerSymbol;
    default: return false;
  }
}
function eventCount(b) { return allOutcomes().filter(o=>matches(b,o)).length; }
function gcd(a,b) { while(b) [a,b]=[b,a%b]; return a; }
function stepFor(n) { return n/gcd(n,64); }
function makeCatalog() {
  const list=[];
  for (const s of SYMBOLS.inner) {
    const b={id:`inner:${s.name}`,type:'INNER_SYMBOL',label:`Inner Ring: ${s.name}`,symbol:s.name};
    const n=eventCount(b); list.push({...b,outcomes:n,probability:n/64,returnMultiplier:64/n,stakeStep:stepFor(n)});
  }
  for (const s of SYMBOLS.outer) {
    const b={id:`outer:${s.name}`,type:'OUTER_SYMBOL',label:`Outer Ring: ${s.name}`,symbol:s.name};
    const n=eventCount(b); list.push({...b,outcomes:n,probability:n/64,returnMultiplier:64/n,stakeStep:stepFor(n)});
  }
  for (const symbol of ['Sun','Moon','Star']) {
    const b={id:`either:${symbol}`,type:'EITHER_SYMBOL',label:`Either Ring: ${symbol}`,symbol};
    const n=eventCount(b); list.push({...b,outcomes:n,probability:n/64,returnMultiplier:64/n,stakeStep:stepFor(n)});
  }
  for (const b of [
    {id:'combo:same',type:'SAME_SYMBOL',label:'Combination: Same symbol'},
    {id:'combo:different',type:'DIFFERENT_SYMBOLS',label:'Combination: Different symbols'},
    {id:'combo:shared',type:'SHARED_SET',label:'Combination: Both from Sun / Moon / Star'}
  ]) {
    const n=eventCount(b); list.push({...b,outcomes:n,probability:n/64,returnMultiplier:64/n,stakeStep:stepFor(n)});
  }
  const pairs=[
    ['Sun','Sun'],['Sun','Moon'],['Moon','Sun'],['Moon','Moon'],
    ['Sun','Star'],['Star','Sun'],['Moon','Star'],['Star','Moon'],
    ['Star','Star'],['Sun','Wave'],['Flame','Sun'],['Gem','Wave']
  ];
  for(const [innerSymbol,outerSymbol] of pairs) {
    const b={id:`pair:${innerSymbol}:${outerSymbol}`,type:'EXACT_PAIR',label:`Exact pair: ${innerSymbol} + ${outerSymbol}`,innerSymbol,outerSymbol};
    const n=eventCount(b);
    list.push({...b,rarity:n>=6?'Common':n>=3?'Uncommon':n===2?'Rare':'Very Rare',
      outcomes:n,probability:n/64,returnMultiplier:64/n,stakeStep:stepFor(n)});
  }
  return list;
}
const CATALOG=makeCatalog();
function listBetCatalog() { return CATALOG.map(x=>({...x})); }
function validateBet(input) {
  if(!input || typeof input!=='object') return {ok:false,error:'Each bet must be an object.'};
  const c=CATALOG.find(x=>x.id===input.id);
  if(!c) return {ok:false,error:'Unknown bet selection.'};
  const stake=Number(input.stake);
  if(!Number.isSafeInteger(stake) || stake<c.stakeStep || stake%c.stakeStep!==0)
    return {ok:false,error:`Stake for ${c.label} must be a whole-number multiple of ${c.stakeStep}.`};
  return {ok:true,bet:{...c,stake}};
}
function settleBets(bets,innerSymbol,outerSymbol) {
  const results=bets.map(b=>{
    const won=matches(b,{innerSymbol,outerSymbol});
    const returned=won?b.stake*b.returnMultiplier:0;
    if(!Number.isSafeInteger(returned)) throw new Error('Payout exceeds safe whole-coin range.');
    return {id:b.id,label:b.label,stake:b.stake,won,returned};
  });
  const totalStake=results.reduce((s,b)=>s+b.stake,0);
  const totalReturned=results.reduce((s,b)=>s+b.returned,0);
  return {bets:results,totalStake,totalReturned,net:totalReturned-totalStake};
}
module.exports={SYMBOLS,INNER,OUTER,OUTCOME_COUNT,createRound,verifyRound,allOutcomes,matches,eventCount,stepFor,listBetCatalog,validateBet,settleBets};
