/* Twin-Ring interaction layout: DOM-only presentation enhancements; existing game handlers remain intact. */
(()=>{
 const $=id=>document.getElementById(id);
 const move=(nodes,parent)=>nodes.forEach(n=>n&&parent.appendChild(n));
 const game=document.querySelector('.betting-panel');
 if(game&&!$('betWorkspace')){
  const head=document.createElement('div');head.className='bet-workspace-head';head.innerHTML='<div><span class="workspace-kicker">BUILD YOUR PLAY</span><h2>Choose your prediction</h2><p>Pick a market, set your stake, review the total, then confirm.</p></div><span class="workspace-step">01 <i>/</i> 03</span>';
  const workspace=document.createElement('div');workspace.id='betWorkspace';workspace.className='bet-workspace';
  const markets=document.createElement('div');markets.className='bet-market-column';
  const ticket=document.createElement('aside');ticket.className='bet-ticket-column';
  const marketNodes=['.section-heading:not(.amount-heading)','.colour-grid','.number-heading','.number-grid','.big-small-grid'];
  marketNodes.forEach(sel=>{const el=game.querySelector(sel);if(el)markets.appendChild(el)});
  const stakeNodes=['.amount-heading','.multiplier-row','.amount-row','.quantity-row','.agree-row','.bet-summary','.bet-actions','.demo-warning'];
  stakeNodes.forEach(sel=>{const el=game.querySelector(sel);if(el)ticket.appendChild(el)});
  const selected=document.createElement('div');selected.className='selection-preview';selected.innerHTML='<span>YOUR SELECTION</span><strong id="selectionPreviewValue">Nothing selected</strong><small id="selectionPreviewHint">Choose a colour, number or size</small>';
  const total=document.createElement('div');total.className='ticket-total';total.innerHTML='<span>Estimated stake</span><strong><b id="ticketTotal">1</b> VC</strong>';
  ticket.insertBefore(selected,ticket.firstChild);ticket.insertBefore(total,ticket.querySelector('.agree-row'));
  workspace.append(markets,ticket);game.replaceChildren(head,workspace);
  const update=()=>{const s=window.WinGoState||{},choice=s.activeSelection;const v=$('selectionPreviewValue'),hint=$('selectionPreviewHint'),t=$('ticketTotal');if(v)v.textContent=choice?`${choice.selection} · ${choice.type}`:'Nothing selected';if(hint)hint.textContent=choice?'Ready for review':'Choose a colour, number or size';if(t)t.textContent=String((s.unitAmount||1)*(s.multiplier||1)*(s.quantity||1)).replace(/\B(?=(\d{3})+(?!\d))/g,',');};
  game.addEventListener('click',e=>{if(e.target.closest('[data-bet-type],[data-amount],[data-multiplier],#quantityPlus,#quantityMinus,#cancelButton'))setTimeout(update,0)});update();
 }
 // Lightweight in-page game navigation makes long content easier to reach on mobile.
 const main=document.querySelector('main.app-shell');
 if(main&&!$('gameSectionNav')){
  const nav=document.createElement('nav');nav.id='gameSectionNav';nav.className='game-section-nav';nav.setAttribute('aria-label','Game sections');
  const links=[['round-card','Live round'],['betting-panel','Place bet'],['results-panel','History'],['how-panel','How to play']];
  nav.innerHTML=links.map(([c,l])=>`<a href="#${main.querySelector('.'+c)?.id||c}" data-target-class="${c}">${l}</a>`).join('');
  const mode=main.querySelector('.mode-strip');if(mode)mode.insertAdjacentElement('afterend',nav);
  nav.addEventListener('click',e=>{const a=e.target.closest('a[data-target-class]');if(!a)return;e.preventDefault();const target=main.querySelector('.'+a.dataset.targetClass);target?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});nav.querySelectorAll('a').forEach(x=>x.classList.toggle('active',x===a));});
 }
})();
