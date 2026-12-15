'use strict';
const statusLine = document.querySelector('#status');
const syncButton = document.querySelector('#sync');
const format = value => value == null ? '—' : value.toLocaleString('en-GB');
const clock = seconds => seconds == null ? '—' : Math.floor(seconds/60) + ':' + String(Math.floor(seconds%60)).padStart(2,'0');
const dates = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',dateStyle:'medium',timeStyle:'short'});
const shortDate = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',day:'numeric',month:'short'});
const shortTime = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit'});
let reportData = null, resultFilter = 'all', matchQuery = '', sortMode = 'recent', period = 'all', visibleLimit = 12;
const isMatchPage = location.pathname === '/matches.html';
document.body.classList.toggle('focus-matches',isMatchPage);
document.querySelector('#section-title').textContent = isMatchPage ? 'WARDEN MATCH HISTORY' : 'PERFORMANCE OVERVIEW';
document.querySelectorAll('[data-tab]').forEach(link=>{
  const active = link.dataset.tab === (isMatchPage ? 'matches' : 'overview');
  link.classList.toggle('active',active);
  if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
});
if (isMatchPage) document.title = 'Warden match history · Scrims161';
if (['overview','matches','items','builds','sources'].includes(location.hash.slice(1))) location.replace('/research.html'+location.hash);
const mean = (rows,key) => {
  const valid = rows.filter(row=>Number.isFinite(row[key]));
  return valid.length ? valid.reduce((sum,row)=>sum+row[key],0)/valid.length : null;
};
const decimal = (n,digits=1) => n == null ? '—' : n.toLocaleString('en-GB',{minimumFractionDigits:digits,maximumFractionDigits:digits});
function scopedMatches(){
  if(!reportData)return [];
  const rows=reportData.matches;
  if(period==='20')return rows.slice(0,20);
  if(period.endsWith('d')){
    const after=Date.now()/1000-Number(period.slice(0,-1))*86400;
    return rows.filter(row=>row.start != null && row.start>=after);
  }
  return rows;
}
function renderStats(rows){
  const wins=rows.filter(row=>row.result==='Win').length, losses=rows.filter(row=>row.result==='Loss').length;
  const complete=rows.filter(row=>[row.kills,row.deaths,row.assists].every(Number.isFinite));
  const kda=complete.length ? complete.reduce((s,m)=>s+m.kills+m.assists,0)/Math.max(1,complete.reduce((s,m)=>s+m.deaths,0)) : null;
  const timed=rows.filter(row=>row.seconds>0&&row.souls!=null), minutes=timed.reduce((s,m)=>s+m.seconds,0)/60;
  const spm=minutes ? timed.reduce((s,m)=>s+m.souls,0)/minutes : null;
  const lhTimed=rows.filter(row=>row.seconds>0&&row.lastHits!=null), lhMinutes=lhTimed.reduce((s,m)=>s+m.seconds,0)/60;
  const lh=lhMinutes ? lhTimed.reduce((s,m)=>s+m.lastHits,0)/lhMinutes : null;
  const stats=[['Matches played',format(rows.length),'Recorded Warden games'],['Win rate',wins+losses?decimal(wins/(wins+losses)*100)+'%':'—',`${wins} wins · ${losses} losses`,'positive'],['KDA ratio',decimal(kda,2),'(Kills + assists) / deaths'],['Souls / min',decimal(spm,0),'Across timed games'],['Last hits / min',decimal(lh),'Across timed games'],['Avg. duration',clock(Math.round(mean(rows,'seconds'))||null),'Minutes per match']];
  document.querySelector('#stats').innerHTML=stats.map(([label,value,note,color=''])=>`<div class="stat"><div class="stat-label">${label}</div><div class="number ${color}">${value}</div><small>${note}</small></div>`).join('');
  document.querySelector('#match-count').textContent=format(reportData.total);renderTrend(rows);renderInsights(rows);
}
function renderTrend(rows){
  const selected=rows.filter(row=>Number.isFinite(row.soulsPerMinute)).slice(0,20).reverse(), host=document.querySelector('#economy-chart');
  if(!selected.length){host.innerHTML='<div class="empty-state">No economy data in this period.</div>';return;}
  const max=Math.max(...selected.map(row=>row.soulsPerMinute),1)*1.12, width=800,height=140,step=width/selected.length,bar=Math.min(24,step*.6);
  const bars=selected.map((row,i)=>{
    const h=row.soulsPerMinute/max*height;
    return `<rect x="${i*step+(step-bar)/2}" y="${height-h}" width="${bar}" height="${h}" rx="2" fill="${row.result==='Win'?'#73e5ad':row.result==='Loss'?'#c9787a':'#929b9f'}"><title>Match ${row.id}: ${decimal(row.soulsPerMinute)} souls/min · ${row.result}</title></rect>`;
  }).join('');
  host.innerHTML=`<svg class="performance-chart" role="img" aria-label="Souls per minute for the last ${selected.length} games, oldest to newest. Green bars indicate wins and red bars losses." viewBox="0 0 ${width} ${height}" preserveAspectRatio="none"><path d="M0 35H800M0 70H800M0 105H800M0 140H800" stroke="#2b322e" stroke-width="1" stroke-dasharray="3 5"/>${bars}</svg><div class="chart-footer"><span>${selected[0].start?shortDate.format(selected[0].start*1000):'Oldest'}</span><span>Hover a bar for match details</span><span>${selected.at(-1).start?shortDate.format(selected.at(-1).start*1000):'Newest'}</span></div>`;
}
function renderInsights(rows){
  const recent=rows.filter(row=>['Win','Loss'].includes(row.result)).slice(0,10), wins=recent.filter(row=>row.result==='Win').length;
  document.querySelector('#recent-form').innerHTML=recent.length?`<div class="side-caption">Oldest to newest</div><div class="form-strip">${[...recent].reverse().map(row=>`<span class="form-mark ${row.result==='Loss'?'loss':''}" title="Match ${row.id}: ${row.result}">${row.result==='Win'?'W':'L'}</span>`).join('')}</div><div class="form-totals"><span><span class="positive">${wins}W</span> <span class="negative">${recent.length-wins}L</span></span><strong>${decimal(wins/recent.length*100,0)}% win rate</strong></div>`:'<p class="side-caption">No scored matches in this period.</p>';
  const total=mean(rows,'kills')+mean(rows,'deaths')+mean(rows,'assists');
  const metrics=[['Kills',mean(rows,'kills'),total],['Deaths',mean(rows,'deaths'),total],['Assists',mean(rows,'assists'),total],['Last hits',mean(rows,'lastHits'),null],['Denies',mean(rows,'denies'),null]];
  document.querySelector('#averages').innerHTML=metrics.map(([label,value,max])=>`<div class="performance-row"><div class="performance-label"><span>${label}</span><strong>${decimal(value)}</strong></div>${max>0?`<div class="meter"><span style="width:${Math.min(100,value/max*100)}%;${label==='Deaths'?'background:#c9787a':''}"></span></div>`:''}</div>`).join('');
}
function filteredMatches(){
  let rows=scopedMatches().filter(row=>(resultFilter==='all'||row.result===resultFilter)&&String(row.id).includes(matchQuery));
  return [...rows].sort((a,b)=>sortMode==='oldest'?(a.start??0)-(b.start??0):sortMode==='kda'?(b.kdaRatio??-1)-(a.kdaRatio??-1):sortMode==='souls'?(b.soulsPerMinute??-1)-(a.soulsPerMinute??-1):(b.start??0)-(a.start??0)||b.id-a.id);
}
function renderMatches(){
  const rows=filteredMatches(), shown=rows.slice(0,visibleLimit), host=document.querySelector('#games');
  document.querySelector('#history-caption').textContent=`${format(rows.length)} ${rows.length===1?'game':'games'}`;
  document.querySelector('#result-count').textContent=`Showing ${shown.length} of ${rows.length} matches${matchQuery?' · ID contains '+matchQuery:''}`;
  document.querySelector('#load-more').hidden=shown.length>=rows.length;
  if(!rows.length){host.innerHTML='<div class="empty-state"><h3>No matching games</h3><p>Try another match ID, result filter, or time period.</p><button class="button" id="clear-filters" style="margin-top:16px">Reset filters</button></div>';return;}
  host.innerHTML=`<table><caption class="skip-link">Recorded Warden games. Open a match for its full statistics and counterbuy review.</caption><thead><tr><th>Result / match</th><th>Hero</th><th>K / D / A</th><th>KDA</th><th>Souls / min</th><th>Duration</th><th>Played</th><th>Review</th></tr></thead><tbody>${shown.map(match=>`<tr class="match-row ${match.result==='Loss'?'loss':''}"><td><span class="result-pill">${match.result==='Win'?'VICTORY':match.result==='Loss'?'DEFEAT':match.result==='Unscored'?'UNSCORED':'UNKNOWN'}</span><span class="match-id">#${match.id}</span></td><td><div class="hero-cell"><span class="tiny-hero" aria-hidden="true">W</span>Warden</div></td><td class="kda">${format(match.kills)} <span class="death">/ ${format(match.deaths)}</span> / ${format(match.assists)}</td><td>${decimal(match.kdaRatio,2)}</td><td>${decimal(match.soulsPerMinute,0)}<small>${match.souls==null?'—':decimal(match.souls/1000)+'k'} souls</small></td><td>${clock(match.seconds)}</td><td>${match.start?shortDate.format(match.start*1000):'Unknown'}<small>${match.start?shortTime.format(match.start*1000):'Date unavailable'}</small></td><td><button class="row-open" data-match="${match.id}" aria-label="Open review for match ${match.id}" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5ZM8 8h8M8 12h8M8 16h4"/></svg></button></td></tr>`).join('')}</tbody></table>`;
}
function show(report){
  reportData=report;
  statusLine.textContent=report.checkedAt?'Last successful update · '+dates.format(new Date(report.checkedAt))+' Berlin · '+format(report.total)+' recorded games':'Showing recovered match history · Refresh matches to check the latest available games.';
  renderStats(scopedMatches());renderMatches();renderHeroes(report.heroes);
}
async function load(){
  const response=await fetch('/api/matches',{cache:'no-store'});
  if(!response.ok)throw Error('Match history unavailable');
  const data=await response.json();if(!Array.isArray(data.matches))throw Error('Invalid match history');
  show(data);return data;
}
async function refresh(){
  syncButton.disabled=true;syncButton.setAttribute('aria-busy','true');statusLine.textContent='Checking Deadlock match history…';
  try{
    const response=await fetch('/api/matches/sync',{method:'POST'});
    const receipt=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(receipt.error||'Sync failed (HTTP '+response.status+')');
    await load();
    if(receipt.skipped==='sync in progress'){
      statusLine.textContent+=' · Another refresh is in progress.';
    }else if(receipt.skipped){
      const minutes=Math.max(1,Math.ceil((Date.parse(receipt.nextSyncAt)-Date.now())/60000));
      statusLine.textContent+=` · Checked recently, so no new request was made. Next live check in ${Number.isFinite(minutes)?minutes:'a few'} min.`;
    }
    loadInsights();
  }
  catch(error){statusLine.textContent=(reportData?'Refresh failed: ':'Could not load match history: ')+error.message+(reportData?'. Your recorded matches remain available below.':'. Use Refresh matches to retry.');}
  finally{syncButton.disabled=false;syncButton.removeAttribute('aria-busy');}
}
syncButton.addEventListener('click',refresh);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const signedSouls=value=>value==null?'—':(value>0?'+':'')+format(value);
const range=row=>row.interval?`${decimal(row.interval.low,0)}–${decimal(row.interval.high,0)}%`:'—';
function insightTable(caption,labels,rows){
  if(!rows.length)return `<p class="side-caption">${esc(caption)}: not enough reviewed games yet.</p>`;
  return `<div class="table-scroll"><table class="insight-table"><caption>${esc(caption)}</caption><thead><tr>${labels.map(l=>`<th scope="col">${esc(l)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(v=>`<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function renderInsightsPanel(data){
  const host=document.querySelector('#insights');if(!host)return;
  document.querySelector('#insights-caption').textContent=`${format(data.scored)} reviewed ${data.scored===1?'game':'games'} · ${data.wins}W ${data.losses}L`;
  if(!data.scored){host.innerHTML='<div class="empty-state">No match reviews yet. Each refresh fetches up to 12 reviews; open a match to review it now.</div>';return;}
  const lane=data.laneSoulsAt10, dmg=data.damageTaken;
  const tiles=[['Lane souls diff @10:00',signedSouls(lane.all.average),`Wins ${signedSouls(lane.wins.average)} · Losses ${signedSouls(lane.losses.average)} · ${lane.all.n} games`],
    ['Damage taken',dmg.games?`${decimal(dmg.bulletShare,0)}% bullet`:'—',dmg.games?`${decimal(dmg.abilityShare,0)}% ability · ${decimal(dmg.otherShare,0)}% other · ${dmg.games} games`:'No damage matrix yet'],
    ['Most deaths to',esc(data.killers[0]?.hero||'—'),data.killers.slice(0,3).map(k=>`${esc(k.hero)} ${k.deaths}`).join(' · ')||'No recorded deaths']];
  const matchup=rows=>rows.slice(0,8).map(r=>[esc(r.name),r.games,`${r.wins}–${r.losses}`,`${decimal(r.winRate,0)}%`,range(r)]);
  host.innerHTML=`<div class="insight-tiles">${tiles.map(([l,v,n])=>`<div class="stat"><div class="stat-label">${l}</div><div class="number">${v}</div><small>${n}</small></div>`).join('')}</div>
<div class="insight-grid">
${insightTable('Souls at checkpoint',['Time','Wins','Losses','Gap'],data.checkpoints.filter(c=>c.all.n).map(c=>[clock(c.time),format(c.wins.average),format(c.losses.average),c.wins.average!=null&&c.losses.average!=null?signedSouls(c.wins.average-c.losses.average):'—']))}
${insightTable('Lane opponents',['Hero','Games','W–L','Win rate','95% range'],matchup(data.laneOpponents))}
${insightTable('Enemy heroes',['Hero','Games','W–L','Win rate','95% range'],matchup(data.enemies))}
${insightTable('Your items (first buy per game)',['Item','Games','W–L','Win rate','Median buy'],data.items.slice(0,8).map(r=>[esc(r.name),r.games,`${r.wins}–${r.losses}`,`${decimal(r.winRate,0)}%`,clock(r.medianTime)]))}
</div><p class="side-caption insight-method">${esc(data.method)}</p>`;
}
async function loadInsights(){
  const host=document.querySelector('#insights');if(!host)return;
  try{const response=await fetch('/api/insights',{cache:'no-store'});if(!response.ok)throw Error();renderInsightsPanel(await response.json());}
  catch{host.innerHTML='<div class="empty-state">Patterns are unavailable right now.</div>';}
}
function renderHeroes(heroes){
  const host=document.querySelector('#other-heroes');if(!host)return;
  const others=(heroes||[]).filter(h=>!h.isMain);
  host.innerHTML=others.length?others.slice(0,6).map(h=>`<div class="performance-row"><div class="performance-label"><span>${esc(h.name)}</span><strong>${h.games} ${h.games===1?'game':'games'} · ${h.winRate==null?'—':decimal(h.winRate,0)+'%'}</strong></div></div>`).join(''):'<p class="side-caption">No games on other heroes recorded yet.</p>';
}
document.querySelector('#period').addEventListener('change',event=>{period=event.target.value;visibleLimit=12;if(reportData){renderStats(scopedMatches());renderMatches();}});
document.querySelector('#match-sort').addEventListener('change',event=>{sortMode=event.target.value;visibleLimit=12;if(reportData)renderMatches();});
document.querySelector('#match-search').addEventListener('input',event=>{matchQuery=event.target.value.trim();visibleLimit=12;if(reportData)renderMatches();});
document.querySelector('#match-search').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();document.querySelector('#match-history').scrollIntoView({block:'start',behavior:'smooth'});}});
document.querySelectorAll('[data-result]').forEach(button=>button.addEventListener('click',()=>{
  resultFilter=button.dataset.result;visibleLimit=12;document.querySelectorAll('[data-result]').forEach(el=>{el.classList.toggle('active',el===button);el.setAttribute('aria-pressed',String(el===button));});if(reportData)renderMatches();
}));
document.querySelector('#load-more').addEventListener('click',()=>{visibleLimit+=12;renderMatches();});
document.querySelector('#games').addEventListener('click',event=>{
  const opener=event.target.closest('[data-match]');
  if(opener)window.WardenReview.open(Number(opener.dataset.match));
  if(event.target.closest('#clear-filters')){
    resultFilter='all';matchQuery='';period='all';visibleLimit=12;document.querySelector('#period').value='all';document.querySelector('#match-search').value='';
    document.querySelectorAll('[data-result]').forEach(el=>{const active=el.dataset.result==='all';el.classList.toggle('active',active);el.setAttribute('aria-pressed',String(active));});renderStats(scopedMatches());renderMatches();
  }
});
loadInsights();
load().catch(()=>{statusLine.textContent='Could not load the match log. Use Refresh matches to retry.';document.querySelector('#games').innerHTML='<div class="empty-state"><h3>Match history unavailable</h3><p>Your saved research is still available in the archive.</p><a class="button" href="/research.html" style="margin-top:16px">Open research archive</a></div>';document.querySelector('#recent-form').textContent='Recent results unavailable.';document.querySelector('#averages').textContent='Averages unavailable.';});
