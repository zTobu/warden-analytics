'use strict';
const textNode = (tag,text,className) => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};
function sectionNode(title) {
  const section = document.createElement('section');
  section.className = 'review-section';
  section.append(textNode('h3',title));
  return section;
}
function tableNode(labels, rows) {
  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const tr = document.createElement('tr');
  labels.forEach(label=>tr.append(textNode('th',label)));
  head.append(tr);
  const body = document.createElement('tbody');
  rows.forEach(row=>{
    const tr = document.createElement('tr');
    row.forEach(value=>tr.append(textNode('td',value)));
    body.append(tr);
  });
  table.append(head,body);
  wrap.append(table);
  return wrap;
}
function threatNode(threat) {
  const card = document.createElement('article');
  card.className = 'counter-card';
  card.append(textNode('h4',threat.title));
  if (threat.priority) card.append(textNode('p',threat.priority,'counter-priority'));
  if (threat.matchup?.length) card.append(textNode('p','Matchup risk · '+threat.matchup.join(', ')));
  if (threat.measured) card.append(textNode('p','Recorded damage in the relevant category · '+format(threat.measured)));
  if (threat.opposingItems?.length) {
    card.append(textNode('p','Enemy purchases · '+threat.opposingItems.map(item=>
      item.hero+' bought '+item.item+' at '+clock(item.time)+(item.sold>0?' · sold '+clock(item.sold):'')).join('; ')));
  }
  card.append(textNode('p',threat.risk),textNode('p',threat.action));
  const options = threat.options;
  if (options) {
    for (const option of options) {
      const row = document.createElement('div');
      row.className = 'counter-option';
      row.append(textNode('strong',option.name+' · '+format(option.cost)+' souls'));
      row.append(textNode('p',option.bought.length ? 'Your purchases · '+option.bought.map(item=>
        clock(item.time)+(item.sold>0?' (sold '+clock(item.sold)+')':'')).join(', ') : 'No purchase of this item recorded.'));
      if (option.bought.length && threat.deaths) {
        const firstBuy = option.bought[0].time;
        const earlier = threat.deaths.filter(death=>death.time<firstBuy).length;
        row.append(textNode('p',earlier+' recorded deaths before the first purchase of this item.'));
      }
      if (option.description) row.append(textNode('p',option.description));
      const link = document.createElement('a');
      link.href='https://deadlock.wiki/'+encodeURIComponent(option.name.replaceAll(' ','_'));
      link.target='_blank';link.rel='noreferrer';link.textContent='Item mechanics';
      row.append(link);
      card.append(row);
    }
    if (!options.length) card.append(textNode('p','Check the current catalog for an item that addresses this threat.'));
  } else card.append(textNode('p','Consider · '+threat.items.join(' / ')));
  card.append(textNode('p',threat.tradeoff,'counter-tradeoff'));
  return card;
}
function renderReview(review,host) {
  host.replaceChildren();
  const sources = document.createElement('p');
  sources.textContent='Analysis saved '+dates.format(new Date(review.analysedAt))+' Berlin · Item catalog '+dates.format(new Date(review.referencesAt))+' Berlin';
  host.append(sources);
  const stats = review.selfStats;
  const combat = sectionNode('Combat and survival');
  combat.append(tableNode(['Hero damage','Damage taken','Self-healing','Souls lost to deaths','Time dead'],
    [[format(stats.player_damage),format(stats.player_damage_taken),format(stats.self_healing),format(stats.gold_death_loss),clock(Math.round(review.timeDead))]]));
  combat.append(textNode('p','Generic incoming damage · '+format(review.bullet)+' bullet / '+format(review.ability)+' ability. Ability damage requires its own context when choosing spirit resistance.'));
  host.append(combat);
  const threats = sectionNode('Counterbuy priorities for this lineup');
  if (!review.risks.length) threats.append(textNode('p','No specific rules matched this lineup. Inspect the damage and purchases before choosing protection or utility.'));
  review.risks.forEach(threat=>threats.append(threatNode({...threat,deaths:review.deaths})));
  host.append(threats);
  const roster = sectionNode('Enemy lineup and lane assignment');
  roster.append(tableNode(['Enemy','Assigned to your lane','K / D / A','Self-healing'],
    review.enemyRows.map(enemy=>[enemy.hero,enemy.lane?'Yes':'No / unrecorded',[enemy.kills,enemy.deaths,enemy.assists].map(format).join(' / '),format(enemy.healing)])));
  roster.append(textNode('p','Lane assignment describes the metadata assignment. Check the replay for actual rotations.'));
  host.append(roster);
  const damage = sectionNode('Who dealt damage to you');
  damage.append(tableNode(['Enemy','Generic damage total','Categories'],review.damage.map(row=>
    [row.hero,format(row.total),Object.entries(row.categories).map(([name,value])=>name+' '+format(value)).join(' / ')])));
  damage.append(textNode('p','Totals use the final cumulative sample for generic damage categories only. Item and ability subcategories are excluded to avoid counting the same damage twice.'));
  host.append(damage);
  const buys = sectionNode('Your item timeline');
  buys.append(tableNode(['Time','Item','Catalog price','Sold'],review.ownPurchases.map(item=>
    [clock(item.time),item.name,format(item.cost),item.sold>0?clock(item.sold):'—'])));
  buys.append(textNode('p','Prices come from the referenced catalog. Upgrade costs and historical prices may differ from the souls paid.'));
  host.append(buys);
  const deaths = sectionNode('Deaths to review');
  deaths.append(tableNode(['Time','Killer','Time to kill','Respawn time'],review.deaths.map(death=>
    [clock(death.time),death.killer,death.timeToKill==null?'—':death.timeToKill.toFixed(1)+' s',clock(Math.round(death.duration))])));
  host.append(deaths);
  const economy = sectionNode('Economy checkpoints');
  economy.append(tableNode(['Actual sample time','Net worth','K / D / A'],review.checkpoints.map(point=>
    [clock(point.time),format(point.souls),[point.kills,point.deaths,point.assists].map(format).join(' / ')])));
  host.append(economy);
  const enemyItems = sectionNode('Enemy purchase timelines');
  for (const enemy of review.enemyRows) {
    const details = document.createElement('details');
    details.append(textNode('summary',enemy.hero));
    details.append(tableNode(['Time','Item','Sold'],enemy.purchases.map(item=>[clock(item.time),item.name,item.sold>0?clock(item.sold):'—'])));
    enemyItems.append(details);
  }
  host.append(enemyItems);
  const method = sectionNode('Evidence and interpretation');
  method.append(textNode('p',review.method));
  const link = document.createElement('a');
  link.href=review.source;link.rel='noreferrer';link.target='_blank';link.textContent='Source match metadata';
  method.append(link);
  const download=document.createElement('a');
  download.href='/api/matches/'+review.id+'/review';download.download='warden-'+review.id+'-review.json';download.className='button secondary';download.textContent='Download detailed review';
  method.append(download);
  host.append(method);
}
async function loadDetails(id,host,button) {
  button.disabled=true;
  host.textContent='Loading match metadata and counterbuy review…';
  try {
    const response=await fetch('/api/matches/'+id+'/review?version=2');
    if (!response.ok) throw Error();
    renderReview(await response.json(),host);
    button.textContent='Refresh detailed review';
  } catch {
    host.textContent='Match metadata is temporarily unavailable. Retry to check for the detailed review.';
    button.textContent='Retry detailed review';
  } finally {button.disabled=false;}
}
async function showGuide() {
  const host=document.querySelector('#counter-guide');
  try {
    const response=await fetch('/api/counter-guide?review=2');
    if (!response.ok) throw Error();
    const threats=await response.json();
    host.replaceChildren();
    threats.forEach(threat=>host.append(threatNode(threat)));
  } catch {host.textContent='Counterbuy reference unavailable. Reload to retry.';}
}
showGuide();
