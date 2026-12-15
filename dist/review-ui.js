'use strict';
(() => {
const fmt=value=>Number.isFinite(value)?value.toLocaleString('en-GB',{maximumFractionDigits:1}):'—';
const time=value=>Number.isFinite(value)?Math.floor(value/60)+':'+String(Math.floor(value%60)).padStart(2,'0'):'—';
const date=value=>value?new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Berlin',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'Unavailable';
let instance=0;
function node(tag,text,className) {const el=document.createElement(tag);if(text!=null)el.textContent=text;if(className)el.className=className;return el;}
function image(src,alt,className) {const img=node('img',null,className);img.alt=alt;img.loading='lazy';img.src=src;img.addEventListener('error',()=>img.remove());return img;}
function table(labels,rows,caption) {
  const wrap=node('div',null,'rv-table-scroll');wrap.tabIndex=0;wrap.setAttribute('aria-label',caption||'Scrollable match statistics');
  const el=node('table');if(caption)el.append(node('caption',caption,'rv-sr-only'));
  const head=node('thead'),header=node('tr');labels.forEach(label=>{const th=node('th',label);th.scope='col';header.append(th);});head.append(header);
  const body=node('tbody');rows.forEach(values=>{const tr=node('tr');values.forEach(value=>{const td=node('td');td.append(value instanceof Node?value:node('span',value));tr.append(td);});body.append(tr);});el.append(head,body);wrap.append(el);return wrap;
}
function block(title,intro) {const section=node('section',null,'rv-section');section.append(node('h3',title));if(intro)section.append(node('p',intro,'rv-muted'));return section;}
function metrics(values) {const grid=node('div',null,'rv-metrics');for(const [label,value] of values){const card=node('div');card.append(node('span',label),node('strong',value));grid.append(card);}return grid;}
function identity(player) {
  const row=node('div',null,'rv-identity');if(player.image)row.append(image(player.image,'','rv-portrait'));
  const label=node('div');label.append(node('strong',player.hero));if(player.isSelf)label.append(node('span','YOU','rv-you'));if(player.lane)label.append(node('small','Your assigned lane'));
  row.append(label);return row;
}
function itemChip(item,onSelect,compact=false) {
  const button=node('button',compact?item.name.slice(0,2):null,compact?'rv-item-icon':'rv-item-chip');button.type='button';
  button.title=item.name+' · '+time(item.time);button.setAttribute('aria-label',item.name+', purchased at '+time(item.time)+'. Show item details');
  if(item.image)button.append(image(item.image,'','rv-item-image'));
  if(!compact)button.append(node('span',item.name));
  button.addEventListener('click',()=>onSelect(item));return button;
}
function itemStatus(item) {return item.endState==='retained'?'Unremoved purchase at match end':item.endState==='removed'?'Removed / upgraded at '+time(item.sold):'End-build status unavailable';}
function contribution(item) {
  const impact=item.impact||{};
  return metrics([['Direct hero damage',fmt(impact.damage)],['Healing',fmt(impact.healing)],['Regeneration',fmt(impact.regeneration)],['Healing prevented',fmt(impact.healingPrevented)]]);
}
function itemCard(item,owner,review,recommendation=false) {
  const card=node('article',null,'rv-item-card');
  const heading=node('div',null,'rv-item-heading');if(item.image)heading.append(image(item.image,'','rv-large-item'));
  const name=node('div');name.append(node('h4',item.name),node('p',[item.active?'Active':'Passive',item.slot,Number.isFinite(item.cost)?fmt(item.cost)+' souls · catalog price':'Price unavailable'].filter(Boolean).join(' · '),'rv-muted'));heading.append(name);card.append(heading);
  if(!recommendation)card.append(node('p',owner.hero+' · bought '+time(item.time)+' · '+itemStatus(item),'rv-purchase-status'));
  if(item.description)card.append(node('p',item.description));
  if(item.properties?.length) {
    const properties=node('dl',null,'rv-properties');
    for(const property of item.properties){const pair=node('div');pair.append(node('dt',property.label),node('dd',property.value+(property.unit?' '+property.unit:'')));properties.append(pair);}
    card.append(properties);
  }
  if(!item.description&&!item.properties?.length)card.append(node('p','Detailed catalog mechanics are unavailable for this item.','rv-muted'));
  if(!recommendation) {
    card.append(node('h5','Recorded contribution'),contribution(item));
    card.append(node('p','A dash means no separate attribution was recorded. Passive stat boosts, reloads, mobility, and active usage are not measured by this table. Source totals cover the whole match; repeated purchases share those totals.','rv-small'));
    if(item.targets?.length)card.append(node('h5','Which heroes it affected'),table(['Hero','Direct damage','Healing','Regeneration','Healing prevented'],item.targets.map(target=>[target.hero+(target.isEnemy?' · Enemy':' · Your team'),fmt(target.damage),fmt(target.healing),fmt(target.regeneration),fmt(target.healingPrevented)]),'Breakdown of '+item.name+' source totals by affected hero'));
  }
  const assessment=item.assessment;
  if(assessment) {
    card.append(node('h5',assessment.role),node('p',assessment.use));
    if(assessment.evidence?.length){const list=node('ul',null,'rv-evidence');assessment.evidence.forEach(fact=>list.append(node('li',fact)));card.append(list);}
    if(assessment.timing)card.append(node('p',assessment.timing,'rv-timing'));
  } else {
    const threats=review.risks?.filter(risk=>risk.opposingItems?.some(other=>other.hero===owner.hero&&other.item===item.name))||[];
    threats.forEach(threat=>{card.append(node('h5','What this means for Warden'),node('p',threat.risk),node('p',threat.action));});
  }
  if(Number.isFinite(item.upgradeEstimate))card.append(node('p','Catalog upgrade estimate: '+fmt(item.upgradeEstimate)+' souls after the component removed at this purchase. Historical payment may differ.','rv-timing'));
  const link=node('a','Read item mechanics','rv-link');link.href='https://deadlock.wiki/'+encodeURIComponent(item.name.replaceAll(' ','_'));link.target='_blank';link.rel='noreferrer';card.append(link);
  return card;
}
function scoreboard(review) {
  const section=block('Full match scoreboard','Both teams, including end-of-match damage, healing, and items. Select an item to inspect its mechanics and recorded contribution.');
  const inspector=node('div',null,'rv-inspector');inspector.hidden=true;inspector.setAttribute('aria-live','polite');
  const select=(item,player)=>{inspector.hidden=false;inspector.replaceChildren(itemCard(item,player,review));inspector.scrollIntoView({block:'nearest'});};
  for(const team of review.teams||[]) {
    const teamHeader=node('div',null,'rv-team-header '+(team.isOwn?'rv-own-team':'rv-enemy-team'));
    teamHeader.append(node('h4',(team.isOwn?'YOUR TEAM':'ENEMY TEAM')+' · '+(team.won===true?'VICTORY':team.won===false?'DEFEAT':'RESULT UNKNOWN')),
      node('span',fmt(team.totals.kills)+' kills · '+fmt(team.totals.souls)+' souls · '+fmt(team.totals.heroDamage)+' hero damage'));
    section.append(teamHeader);
    const rows=team.players.map(player=>{
      const build=node('div',null,'rv-end-build');
      for(const item of player.endItems||[])build.append(itemChip(item,item=>select(item,player),true));
      if(!player.endItems?.length)build.append(node('span','End build unavailable','rv-small'));
      return [identity(player),fmt(player.level),[player.kills,player.deaths,player.assists].map(fmt).join(' / '),fmt(player.souls),fmt(player.heroDamage),fmt(player.damageTaken),fmt(player.selfHealing),fmt(player.allyHealing),fmt(player.healingPrevented),build];
    });
    const score=table(['Hero','Level','K / D / A','Souls','Hero damage','Taken','Self-heal','Ally healing','Heal prevented','End build'],rows,(team.isOwn?'Your':'Enemy')+' team scoreboard');score.classList.add('rv-scoreboard');section.append(score);
  }
  section.append(node('p','End builds show purchases without a recorded removal. “Ally healing” excludes self-healing. Regeneration is a separate source type and is shown in item details.','rv-small'),inspector);
  return section;
}
function incoming(review) {
  const section=block('Enemy pressure on you','Generic damage categories form the total. Named abilities and item sources below explain that damage; they are not added a second time.');
  section.append(table(['Enemy','Damage to you','Share','Bullet','Ability','Melee / other'],review.damage.map(row=>[
    row.hero,fmt(row.total),row.total!=null&&review.totalDamage>0?(row.total/review.totalDamage*100).toFixed(1)+'%':'—',
    row.total==null?'—':fmt(row.categories.Bullet||0),row.total==null?'—':fmt(row.categories.Ability||0),row.total==null?'—':fmt((row.categories.Melee||0)+(row.categories.Misc||0)+(row.categories.UnknownAbility||0))
  ]),'Enemy hero damage to Warden'));
  if(!review.matrixAvailable)section.append(node('p','The damage matrix is unavailable for this match. The scoreboard still shows available final statistics.','rv-notice'));
  return section;
}
function enemyBreakdown(review) {
  const section=block('Enemy heroes, damage, healing & items','Open each opponent for their full performance, named damage sources, and the items they purchased.');section.append(incoming(review));
  for(const enemy of review.enemyRows) {
    const details=node('details',null,'rv-enemy-card'),summary=node('summary');summary.append(identity(enemy),node('span',`${fmt(enemy.kills)} / ${fmt(enemy.deaths)} / ${fmt(enemy.assists)} · ${fmt(enemy.heroDamage)} damage · ${fmt(enemy.selfHealing)} self-heal`));details.append(summary);
    const body=node('div',null,'rv-enemy-body');
    body.append(metrics([['Hero damage',fmt(enemy.heroDamage)],['Damage taken',fmt(enemy.damageTaken)],['Self-healing',fmt(enemy.selfHealing)],['Ally healing',fmt(enemy.allyHealing)],['Healing prevented',fmt(enemy.healingPrevented)],['Healing lost to anti-heal',fmt(enemy.healingLost)],['Boss / objective damage',fmt(enemy.objectiveDamage)],['Last hits / denies',fmt(enemy.lastHits)+' / '+fmt(enemy.denies)],['Damage mitigated',fmt(enemy.damageMitigated)]]));
    const toYou=review.damage.find(row=>row.slot===enemy.slot);
    body.append(node('h4','Named damage sources against you'));
    body.append(toYou?.sources?.length?table(['Ability / weapon / item','Damage to Warden'],toYou.sources.map(source=>[source.name,fmt(source.total)]),'Named damage sources from '+enemy.hero):node('p','No named damage-source data recorded.','rv-muted'));
    body.append(node('h4','Their damage across your team'));
    body.append(enemy.damageSources?.length?table(['Source','Hero damage'],enemy.damageSources.map(source=>[source.name,fmt(source.total)]),enemy.hero+' outgoing hero damage by source'):node('p','Named outgoing damage is unavailable.','rv-muted'));
    body.append(node('h4','Purchases & item usefulness'));
    for(const item of enemy.purchases)body.append(itemDisclosure(item,enemy,review));
    details.append(body);section.append(details);
  }
  return section;
}
function itemDisclosure(item,owner,review,open=false) {
  const details=node('details',null,'rv-item-detail');details.open=open;
  const summary=node('summary');const label=node('span',item.name);if(item.image)label.prepend(image(item.image,'','rv-inline-item'));
  const impact=item.impact||{},numbers=[];if(impact.damage>0)numbers.push(fmt(impact.damage)+' damage');if(impact.healingPrevented>0)numbers.push(fmt(impact.healingPrevented)+' healing prevented');if(impact.healing>0)numbers.push(fmt(impact.healing)+' healing');
  summary.append(label,node('small',time(item.time)+' · '+(numbers.join(' · ')||'Inspect mechanics & context')));details.append(summary);
  let mounted=false;const mount=()=>{if(!mounted){details.append(itemCard(item,owner,review));mounted=true;}};
  details.addEventListener('toggle',()=>{if(details.open)mount();});if(open)mount();return details;
}
function ownItems(review) {
  const section=block('Your purchases: what each item did','Measured direct contributions, current item effects, and purchase timing. A passive item can be valuable without a separate damage entry.');
  for(const item of review.ownPurchases)section.append(itemDisclosure(item,review.self,review,['Healbane','Toxic Bullets','Boundless Spirit'].includes(item.name)));
  const boundless=review.ownPurchases.find(item=>item.name==='Boundless Spirit'&&item.upgradeEstimate>0);
  if(boundless) {
    const candidates=review.risks.flatMap(risk=>risk.options||[]),vest=candidates.find(item=>item.name==='Battle Vest'),spirit=candidates.find(item=>item.name==='Spirit Resilience');
    if(vest&&spirit&&Number.isFinite(vest.cost)&&Number.isFinite(spirit.cost)&&vest.cost+spirit.cost<=boundless.upgradeEstimate) {
      const notice=node('div',null,'rv-notice');notice.append(node('h4','A concrete budget comparison'),node('p',`At ${time(boundless.time)}, the catalog upgrade estimate for Boundless Spirit was ${fmt(boundless.upgradeEstimate)} souls. At the referenced prices, Battle Vest (${fmt(vest.cost)}) plus Spirit Resilience (${fmt(spirit.cost)}) fits that budget. This is a survival-versus-scaling comparison using current prices, not proof of what would have won the match.`));section.prepend(notice);
    }
  }
  return section;
}
function counters(review) {
  const section=block('Counterbuy decisions for this lineup','Recommendations tie enemy composition and purchases to your recorded damage and healing context. Compare role, application, price, and timing.');
  if(!review.risks.length)section.append(node('p','No specific counterbuy rule matched. Inspect the scoreboard and named damage sources.','rv-muted'));
  for(const threat of review.risks) {
    const card=node('article',null,'rv-threat');card.append(node('span',threat.priority,'rv-kicker'),node('h4',threat.title));
    if(threat.matchup.length)card.append(node('p','Relevant enemy heroes: '+threat.matchup.join(', '),'rv-evidence'));
    if(threat.opposingItems.length)card.append(node('p','Enemy purchases: '+threat.opposingItems.map(item=>item.hero+' · '+item.item+' at '+time(item.time)).join('; '),'rv-evidence'));
    if(threat.measured!=null)card.append(node('p','Recorded category damage: '+fmt(threat.measured),'rv-evidence'));
    card.append(node('p',threat.risk),node('p',threat.action));
    for(const option of threat.options) {
      const detail=node('details',null,'rv-item-detail'),summary=node('summary',option.name+' · '+fmt(option.cost)+' souls');detail.append(summary);
      const body=itemCard(option,review.self,review,true);
      const bought=option.bought||[];body.prepend(node('p',bought.length?'You bought this at '+bought.map(item=>time(item.time)).join(', ')+'.':'No purchase of this item recorded.','rv-timing'));detail.append(body);card.append(detail);
    }
    card.append(node('p',threat.tradeoff,'rv-small'));section.append(card);
  }
  return section;
}
function timelines(review) {
  const section=block('Purchase timelines & survival','Purchase times and removals are recorded events. Catalog prices may differ from historical payments and upgrade costs.');
  const label=node('label','Hero purchase timeline','rv-select-label'),select=node('select');select.setAttribute('aria-label','Hero purchase timeline');
  for(const player of review.players){const option=node('option',player.hero+(player.isSelf?' · You':player.team===review.self.team?' · Your team':' · Enemy'));option.value=String(player.slot);select.append(option);}select.value=String(review.self.slot);label.append(select);
  const timeline=node('div');const render=()=>{const player=review.players.find(row=>String(row.slot)===select.value);timeline.replaceChildren(table(['Bought','Item','Catalog price','Removal / upgrade'],player.purchases.map(item=>[time(item.time),item.name,fmt(item.cost),item.sold>0?time(item.sold):item.endState==='retained'?'Unremoved at end':'Unknown']),'Purchases by '+player.hero));};select.addEventListener('change',render);render();section.append(label,timeline);
  section.append(node('h4','Your deaths'),table(['Time','Killer','Time to kill','Time dead'],review.deaths.map(death=>[time(death.time),death.killer,death.timeToKill==null?'—':fmt(death.timeToKill)+'s',time(death.duration)]),'Warden deaths'));
  section.append(node('h4','Economy checkpoints'),table(['Sample time','Souls','K / D / A'],review.checkpoints.map(point=>[time(point.time),fmt(point.souls),[point.kills,point.deaths,point.assists].map(fmt).join(' / ')]),'Warden economy checkpoints'));return section;
}
function render(review,host) {
  if(review.version<3||!review.teams)throw Error('Detailed review needs the latest analysis version');
  host.replaceChildren();host.classList.add('rv-review');
  const top=node('div',null,'rv-overview');top.append(node('div',review.result==='Win'?'VICTORY':review.result==='Loss'?'DEFEAT':'MATCH REVIEW','rv-result '+(review.result==='Loss'?'rv-defeat':'')),node('h3','WARDEN · MATCH '+review.id),node('p',time(review.duration)+' · '+(review.start?date(review.start*1000)+' Berlin':'Start time unavailable'),'rv-muted'));
  const stats=review.self;top.append(metrics([['K / D / A',[stats.kills,stats.deaths,stats.assists].map(fmt).join(' / ')],['Hero damage',fmt(stats.heroDamage)],['Damage taken',fmt(stats.damageTaken)],['Self-healing',fmt(stats.selfHealing)],['Healing prevented',fmt(stats.healingPrevented)],['Time dead',time(review.timeDead)]]));host.append(top);
  const tabs=node('div',null,'rv-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Match review sections');
  const panels=node('div'),id='review-'+(++instance),definitions=[['score','Scoreboard',scoreboard],['enemies','Enemy breakdown',enemyBreakdown],['items','Your items',ownItems],['counters','Counterbuys',counters],['timeline','Timelines',timelines]];
  const buttons=[],sections=[];
  function activate(index,focus=false) {buttons.forEach((button,i)=>{button.setAttribute('aria-selected',String(index===i));button.tabIndex=index===i?0:-1;sections[i].hidden=index!==i;});if(!sections[index].dataset.mounted){sections[index].append(definitions[index][2](review));sections[index].dataset.mounted='true';}if(focus)buttons[index].focus();}
  definitions.forEach(([key,title],index)=>{
    const button=node('button',title);button.type='button';button.id=id+'-tab-'+key;button.setAttribute('role','tab');button.setAttribute('aria-controls',id+'-panel-'+key);button.addEventListener('click',()=>activate(index));
    button.addEventListener('keydown',event=>{let next=index;if(event.key==='ArrowRight')next=(index+1)%definitions.length;else if(event.key==='ArrowLeft')next=(index+definitions.length-1)%definitions.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=definitions.length-1;else return;event.preventDefault();activate(next,true);});
    const panel=node('div');panel.id=id+'-panel-'+key;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);panel.tabIndex=0;
    buttons.push(button);sections.push(panel);tabs.append(button);panels.append(panel);
  });host.append(tabs,panels);activate(0);
  const evidence=node('details',null,'rv-method');evidence.append(node('summary','Sources, catalog date & interpretation'),node('p',review.method),node('p','Analysis: '+date(review.analysedAt)+' Berlin · Catalog: '+date(review.referencesAt)+' Berlin','rv-small'));
  const source=node('a','Match metadata','rv-link');source.href=review.source;source.target='_blank';source.rel='noreferrer';const download=node('a','Download full review JSON','rv-link');download.href='/api/matches/'+review.id+'/review';download.download='warden-'+review.id+'-review.json';evidence.append(source,download);host.append(evidence);
}
async function load(id,host,button) {
  if(button){button.disabled=true;button.textContent='Loading match analysis…';}host.setAttribute('aria-busy','true');host.replaceChildren(node('p','Loading scoreboard, item contributions, and enemy statistics…','rv-loading'));
  try {const response=await fetch('/api/matches/'+id+'/review?version=3');if(!response.ok){const failure=await response.json().catch(()=>({}));throw Error(failure.error||'HTTP '+response.status);}render(await response.json(),host);if(button)button.textContent='Refresh match analysis';}
  catch(error) {host.replaceChildren(node('p','Detailed match data is unavailable ('+error.message+'). Retry to load the scoreboard and item analysis.','rv-notice'));if(button)button.textContent='Retry match analysis';}
  finally {host.removeAttribute('aria-busy');if(button)button.disabled=false;}
}
function open(id) {
  const previous=document.activeElement,dialog=node('dialog',null,'review-dialog'),header=node('div',null,'rv-modal-header');
  const heading=node('h2','Match '+id+' · Detailed review');heading.id='review-window-title';dialog.setAttribute('aria-labelledby',heading.id);
  const close=node('button','Close','button secondary');close.type='button';close.setAttribute('aria-label','Close match review');close.addEventListener('click',()=>dialog.close());header.append(heading,close);
  const host=node('div',null,'rv-modal-body'),button=node('button','Refresh match analysis','button secondary rv-refresh');button.addEventListener('click',()=>load(id,host,button));dialog.append(header,host,button);document.body.append(dialog);
  dialog.addEventListener('close',()=>{document.body.classList.remove('review-modal-open');dialog.remove();if(previous?.isConnected)previous.focus();});
  dialog.addEventListener('click',event=>{if(event.target===dialog){const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();}});
  dialog.showModal();document.body.classList.add('review-modal-open');close.focus();load(id,host,button);
}
async function showGuide() {
  const host=document.querySelector('#counter-guide');if(!host)return;
  try{const response=await fetch('/api/counter-guide');if(!response.ok)throw Error();const threats=await response.json();host.replaceChildren();for(const threat of threats){const card=node('article',null,'counter-card');card.append(node('h4',threat.title),node('p',threat.risk),node('p',threat.action),node('p','Consider: '+threat.items.join(' / ')),node('p',threat.tradeoff));host.append(card);}}
  catch{host.textContent='Counterbuy reference unavailable. Reload to retry.';}
}
window.WardenReview={open,load,render};window.loadDetails=load;showGuide();
})();
