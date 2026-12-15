'use strict';
const statusLine = document.querySelector('#status');
const syncButton = document.querySelector('#sync');
const format = value => value == null ? '—' : value.toLocaleString('en-GB');
const clock = seconds => seconds == null ? '—' : Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
const dates = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',dateStyle:'medium',timeStyle:'short'});

function show(report) {
  statusLine.textContent = report.checkedAt ? 'Last successful check · ' + dates.format(new Date(report.checkedAt)) + ' Berlin' : 'Showing recovered match history. Waiting for the first live API check.';
  const summary = [['Recorded games',report.total],['Wins',report.wins],['Losses',report.losses],['Win rate',report.winRate == null ? '—' : report.winRate+'%']];
  document.querySelector('#stats').innerHTML = summary.map(([label,value]) => '<div class="stat"><div class="stat-label">'+label+'</div><div class="number">'+value+'</div></div>').join('');
  const games = document.querySelector('#games');
  games.replaceChildren();
  if (!report.matches.length) games.textContent = 'No Warden games have been recorded yet.';
  for (const match of report.matches) {
    const details = document.createElement('details');
    details.className = 'panel';
    const title = document.createElement('summary');
    title.textContent = [match.start ? dates.format(match.start*1000) : 'Date unavailable', match.result,
      [match.kills,match.deaths,match.assists].map(format).join(' / ')+' K/D/A', clock(match.seconds)].join(' · ');
    const metrics = document.createElement('p');
    metrics.textContent = 'Match '+match.id+' · '+format(match.souls)+' souls · '+format(match.soulsPerMinute)+' souls/min · '+
      format(match.lastHits)+' last hits · '+format(match.lastHitsPerMinute)+' last hits/min · '+format(match.denies)+' denies · '+format(match.kdaRatio)+' KDA ratio';
    const comparison = document.createElement('p');
    comparison.textContent = match.economyDifference == null ? 'An economy comparison requires timed games with net worth recorded.' :
      'Economy was '+format(Math.abs(match.economyDifference))+' souls/min '+(match.economyDifference < 0 ? 'below' : 'above or level with')+
      ' the '+format(match.priorSoulsPerMinute)+' souls/min from '+match.previousGames+' preceding Warden game'+(match.previousGames===1?'':'s')+'.';
    const reviewHost = document.createElement('div');
    const reviewButton = document.createElement('button');
    reviewButton.className = 'button secondary detail-load';
    reviewButton.textContent = 'Load detailed counterbuy review';
    reviewButton.addEventListener('click',()=>loadDetails(match.id,reviewHost,reviewButton));
    let requested = false;
    details.addEventListener('toggle',()=>{
      if (details.open && !requested) {
        requested = true;
        loadDetails(match.id,reviewHost,reviewButton);
      }
    });
    details.dataset.matchId=String(match.id);
    details.append(title, metrics, comparison,reviewButton,reviewHost);
    games.append(details);
    if (games.children.length===1) details.open=true;
  }
}
async function load() {
  const response = await fetch('/api/matches',{cache:'no-store'});
  if (!response.ok) throw Error();
  const report = await response.json();
  show(report);
  return report;
}
async function refresh() {
  syncButton.disabled = true;
  statusLine.textContent = 'Checking Deadlock match history…';
  try {
    const receipt = await fetch('/api/matches/sync',{method:'POST'});
    if (!receipt.ok) throw Error();
    await load();
  } catch {
    statusLine.textContent = 'Live history check failed. Showing the saved games below.';
  } finally {syncButton.disabled = false;}
}
syncButton.addEventListener('click',refresh);
load().then(report => {
  if (!report.checkedAt || Date.now()-Date.parse(report.checkedAt)>3600000) refresh();
}).catch(() => {statusLine.textContent = 'Could not load the match log. Use Check for matches to retry.';});

document.querySelector('#match-search').addEventListener('input',event=>{
  const value=event.target.value.trim();
  document.querySelectorAll('#games>details').forEach(game=>{game.hidden=!game.dataset.matchId.includes(value);});
});
