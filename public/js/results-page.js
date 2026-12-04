(()=>{
 const $=id=>document.getElementById(id);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const numberOf=r=>Number(r.resultNumber);
 const sizeOf=n=>n>=5?'Big':'Small';
 const colourOf=n=>[0,2,4,6,8].includes(n)?'Red':'Green';
 const isViolet=n=>n===0||n===5;
 const chipClass=n=>isViolet(n)?'violet-result':colourOf(n).toLowerCase();
 const colourLabel=n=>`${colourOf(n)}${isViolet(n)?' + Violet':''}`;
 const modeLabel=s=>({30:'30 sec',60:'1 min',180:'3 min',300:'5 min'}[s]||`${s} sec`);
 const formatPeriod=s=>String(s??'—');
 function renderLastTen(rows){
  const latest=rows.slice(0,10);
  $('lastTen').innerHTML=latest.length?`<div class="recent-results-list" aria-label="Latest ten results">${latest.map((r,i)=>{const n=numberOf(r),c=colourOf(n);return `<div class="recent-result ${chipClass(n)}" title="${esc(formatPeriod(r.periodId))}"><span>${esc(n)}</span><small>${sizeOf(n)}</small></div>`}).join('')}</div><div class="results-strip-foot"><span>Newest first</span><span>${latest.length} of 10 results</span></div>`:'<div class="page-empty">No settled rounds yet.</div>';
 }
 function renderChart(rows){
  const chronological=rows.slice(0,20).reverse();
  if(!chronological.length){$('resultsChart').innerHTML='<div class="page-empty">The chart will appear after the first round is settled.</div>';return;}
  const w=640,h=218,left=26,right=14,top=20,bottom=34,plotW=w-left-right,plotH=h-top-bottom;
  const x=i=>left+(chronological.length===1?plotW/2:i*plotW/(chronological.length-1));
  const y=n=>top+(9-n)*plotH/9;
  const points=chronological.map((r,i)=>`${x(i).toFixed(1)},${y(numberOf(r)).toFixed(1)}`).join(' ');
  const grid=[0,3,6,9].map(n=>`<g><line class="chart-grid" x1="${left}" y1="${y(n)}" x2="${w-right}" y2="${y(n)}"/><text class="chart-axis-label" x="${left-9}" y="${y(n)+3}" text-anchor="end">${n}</text></g>`).join('');
  const dots=chronological.map((r,i)=>{const n=numberOf(r),c=isViolet(n)?'violet':colourOf(n).toLowerCase();return `<circle class="chart-point ${c}" cx="${x(i)}" cy="${y(n)}" r="5"><title>${esc(r.periodId)} · ${n} · ${sizeOf(n)} · ${colourLabel(n)}</title></circle>`}).join('');
  const first=esc(String(chronological[0].periodId||'').slice(-8)),last=esc(String(chronological.at(-1).periodId||'').slice(-8));
  $('resultsChart').innerHTML=`<div class="chart-summary"><strong>${chronological.length} latest rounds</strong><span>Number trend · oldest → newest</span></div><div class="results-chart-wrap"><svg class="results-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Winning number trend over the latest ${chronological.length} rounds">${grid}<polyline class="chart-line" points="${points}"/>${dots}<text class="chart-axis-label" x="${left}" y="${h-8}">${first}</text><text class="chart-axis-label" x="${w-right}" y="${h-8}" text-anchor="end">${last}</text></svg></div><div class="chart-legend"><span><i class="legend-dot red"></i> Red numbers (2, 4, 6, 8)</span><span><i class="legend-dot green"></i> Green numbers</span><span><i class="legend-dot violet"></i> Violet (0 / 5)</span></div>`;
 }
 function renderTable(rows){
  $('resultsTable').innerHTML=rows.length?`<div class="history-count">Showing ${rows.length} most recent settled rounds</div><table class="page-table results-data-table"><thead><tr><th>Period</th><th>Number</th><th>Size</th><th>Colour</th></tr></thead><tbody>${rows.map(r=>{const n=numberOf(r),c=colourOf(n);return `<tr><td class="period-cell">${esc(formatPeriod(r.periodId))}</td><td><span class="result-number-chip ${chipClass(n)}">${esc(n)}</span></td><td><span class="size-pill ${n>=5?'big':'small'}">${sizeOf(n)}</span></td><td><span class="colour-label ${isViolet(n)?'violet':c.toLowerCase()}">${colourLabel(n)}</span></td></tr>`}).join('')}</tbody></table>`:'<div class="page-empty">No settled rounds yet.</div>';
 }
 async function load(){
  const mode=Number($('resultsMode').value),button=$('refreshResults');
  button.disabled=true;button.textContent='Loading…';
  $('lastTen').innerHTML='<div class="page-empty">Loading recent results…</div>';
  $('resultsChart').innerHTML='<div class="page-empty">Loading chart…</div>';
  $('resultsTable').innerHTML='<div class="page-empty">Loading rounds…</div>';
  try{const d=await window.WinGoApi.history(mode),rows=Array.isArray(d.rounds)?d.rounds:[];renderLastTen(rows);renderChart(rows);renderTable(rows);$('resultsModeLabel').textContent=`WinGo ${modeLabel(mode)}`;}
  catch(e){const message=e?.status===401?'Please sign in to view game results.':'Could not load results. Check your connection and try again.';const login=e?.status===401?`<br><a href="/account.html?return=${encodeURIComponent(location.pathname+location.search)}">Log in or create account</a>`:'';['lastTen','resultsChart','resultsTable'].forEach(id=>$(id).innerHTML=`<div class="page-empty">${message}${login}</div>`)}
  finally{button.disabled=false;button.textContent='Refresh'}
 }
 $('refreshResults').addEventListener('click',load);$('resultsMode').addEventListener('change',load);load();
})();
