import {accountId, heroId} from './config.mjs';

const reviewGroups = new Set(['Bullet','Ability','Melee','Misc','UnknownAbility']);
const reviewNumber = value => Number.isFinite(value) ? value : null;
const reviewSum = values => values.some(Number.isFinite) ? values.filter(Number.isFinite).reduce((a,b)=>a+b,0) : null;
const reviewText = value => typeof value === 'string' ? value.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim() : '';
const reviewTime = seconds => Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
const reviewCount = value => value == null ? 'unavailable' : Math.round(value).toLocaleString('en-GB');
function reviewImage(value) {
  try {const url=new URL(value);return url.protocol==='https:'&&url.hostname==='assets-bucket.deadlock-api.com'?url.href:null;} catch {return null;}
}

export function normalizeCatalog(items,heroes,fetchedAt=new Date().toISOString()) {
  return {fetchedAt,items:items.map(item=>{
    const keys=new Set();
    for (const section of item.tooltip_sections||[]) for (const group of section.section_attributes||[]) {
      for (const type of ['properties','elevated_properties','important_properties']) for (const key of group[type]||[]) keys.add(key);
    }
    const properties=[];
    for (const key of keys) {
      const property=item.properties?.[key], value=property?.value;
      if (!property?.label||value==null||value===''||String(value)==='0')continue;
      const row={key,label:reviewText(property.label),value:String(value),unit:reviewText(property.postfix||'')};
      if (!properties.some(p=>p.label===row.label&&p.value===row.value&&p.unit===row.unit))properties.push(row);
    }
    const descriptions=(typeof item.description==='string'?[item.description]:Object.values(item.description||{})).filter(v=>typeof v==='string').map(reviewText).filter(Boolean);
    for (const section of item.tooltip_sections||[]) for (const group of section.section_attributes||[]) {
      const text=reviewText(group.loc_string);if(text&&!descriptions.includes(text))descriptions.push(text);
    }
    return {id:item.id,className:item.class_name,name:item.name,type:item.type,cost:reviewNumber(item.cost),
      description:descriptions.join(' '),properties,slot:item.item_slot_type||null,tier:item.item_tier||null,
      active:item.is_active_item===true,available:item.shopable!==false,
      components:Array.isArray(item.component_items)?item.component_items:[],
      image:reviewImage(item.shop_image_webp||item.shop_image||item.image_webp||item.image)};
  }),heroes:heroes.map(hero=>({id:hero.id,name:hero.name,image:reviewImage(hero.images?.icon_image_small_webp||hero.images?.icon_image_small)}))};
}

function reviewEndStats(player) {
  return [...(player.stats||[])].sort((a,b)=>(a.time_stamp_s??0)-(b.time_stamp_s??0)).at(-1)||{};
}
// Every recorded [game time, net worth] sample, oldest first, so souls can be compared at any point of the match.
function reviewTimeline(player) {
  return (player.stats||[]).filter(stat=>Number.isFinite(stat?.time_stamp_s)&&Number.isFinite(stat.net_worth))
    .map(stat=>[stat.time_stamp_s,stat.net_worth]).sort((a,b)=>a[0]-b[0]);
}
function reviewPurchases(player,catalog,duration) {
  return (player.items||[]).filter(event=>{
    const item=catalog.get(event.item_id);return item&&(item.type==='upgrade'||item.cost>0)&&Number.isFinite(event.game_time_s);
  }).map(event=>{
    const item=catalog.get(event.item_id), removed=reviewNumber(event.sold_time_s);
    return {...item,time:event.game_time_s,sold:removed,
      endState:removed===0&&event.game_time_s<=duration?'retained':removed>0?'removed':'unknown'};
  }).sort((a,b)=>a.time-b.time);
}
function reviewSourceName(name,byClass) {
  if(byClass.has(name))return byClass.get(name).name;
  if(name?.startsWith('citadel_weapon_'))return name.endsWith('_crit')?'Weapon critical hits':'Weapon hits';
  return reviewText(String(name||'Unknown source').replace(/^(citadel_ability_|ability_|upgrade_)/,'').replaceAll('_',' '));
}
function reviewMatrix(info,playerRows,references) {
  const matrix=info.damage_matrix, details=matrix?.source_details;
  const rows=new Map(playerRows.map(row=>[row.slot,row]));
  const byClass=new Map(references.items.map(item=>[item.className,item]));
  const events=[];
  for(const dealer of matrix?.damage_dealers||[]) {
    if(!rows.has(dealer.dealer_player_slot))continue; // Slot zero is NPCs, never a hero.
    for(const source of dealer.damage_sources||[]) {
      const index=source.source_details_index,type=details?.stat_type?.[index], name=details?.source_name?.[index];
      for(const target of source.damage_to_players||[]) {
        if(!rows.has(target.target_player_slot))continue;
        const value=target.damage?.at(-1);
        if(!Number.isFinite(value))continue;
        events.push({dealer:dealer.dealer_player_slot,target:target.target_player_slot,type,name,value});
      }
    }
  }
  const available=!!matrix&&Array.isArray(details?.stat_type);
  for(const row of playerRows) {
    const outgoing=events.filter(e=>e.dealer===row.slot);
    const opponents=new Set(playerRows.filter(other=>other.team!==row.team).map(other=>other.slot));
    const named=outgoing.filter(e=>e.type===0&&!reviewGroups.has(e.name)&&opponents.has(e.target));
    const sources=new Map();
    for(const event of named) {
      const key=event.name;
      if(!sources.has(key))sources.set(key,{name:reviewSourceName(key,byClass),source:key,total:0,item:byClass.get(key)?.type==='upgrade'});
      sources.get(key).total+=event.value;
    }
    row.damageSources=[...sources.values()].sort((a,b)=>b.total-a.total);
    row.damageByCategory={};
    for(const event of outgoing.filter(e=>e.type===0&&reviewGroups.has(e.name)&&opponents.has(e.target))) {
      row.damageByCategory[event.name]=(row.damageByCategory[event.name]||0)+event.value;
    }
    for(const item of row.purchases) {
      const source=outgoing.filter(e=>e.name===item.className);
      const total=(type,targetTest)=>reviewSum(source.filter(e=>e.type===type&&targetTest(e.target)).map(e=>e.value));
      item.impact={damage:total(0,slot=>opponents.has(slot)),healing:total(1,slot=>!opponents.has(slot)),
        regeneration:total(5,slot=>!opponents.has(slot)),healingPrevented:total(2,slot=>opponents.has(slot))};
      const affected=new Map(),types={0:'damage',1:'healing',2:'healingPrevented',5:'regeneration'};
      for(const event of source) {
        const key=types[event.type];if(!key)continue;
        if((event.type===0||event.type===2)!==opponents.has(event.target))continue;
        if(!affected.has(event.target))affected.set(event.target,{slot:event.target,hero:rows.get(event.target).hero,isEnemy:opponents.has(event.target),damage:null,healing:null,regeneration:null,healingPrevented:null});
        const target=affected.get(event.target);target[key]=(target[key]??0)+event.value;
      }
      item.targets=[...affected.values()];
      item.impactScope='Totals attributed to this item source across the whole match; repeated purchases share a source.';
    }
    row.incomingControl=events.filter(e=>e.type===6&&e.target===row.slot&&opponents.has(e.dealer))
      .map(e=>({hero:rows.get(e.dealer).hero,effect:e.name.replace('Citadel_Graph_CrowdControl_',''),seconds:Math.round(e.value/100)/10}));
  }
  return {events,available,dealerSlots:new Set((matrix?.damage_dealers||[]).map(dealer=>dealer.dealer_player_slot))};
}

const reviewRoles={
  'Healbane':['Anti-heal through spirit damage','Apply spirit damage reliably to keep healing reduction on the target. Its heal-on-kill helps only after a takedown.'],
  'Toxic Bullets':['Gun-applied anti-heal and bleed','Build up its bleed with repeated bullets. It needs gun contact; buying it alone does not ensure uptime.'],
  'Battle Vest':['Early bullet protection','Its bonus weapon damage and fire rate depend on staying above the catalog’s health threshold. It is not a full answer to spirit burst.'],
  'Bullet Resilience':['Sustained bullet protection','Resistance helps across gunfire exchanges, with extra protection below the catalog’s health threshold. It does not stop a disable.'],
  'Spirit Resilience':['Spirit protection','Helps against spirit damage, with additional resistance below the catalog’s health threshold. Ability-category damage is not a pure spirit measurement.'],
  'Metal Skin':['Timed bullet immunity','Activate for the dangerous gunfire window. It does not cover every damage type and needs deliberate timing.'],
  'Extra Health':['Early survival buffer','A larger health pool helps absorb mixed early pressure. It does not replace resistance or a safe entry.'],
  'Arcane Surge':['Empower one ability after a dash-jump','Dash-jump, then use Last Stand within the catalog’s cast window when it is your intended empowered spell. Casting another ability first consumes that opportunity.'],
  'Boundless Spirit':['Spirit scaling','Raises spirit output, but the upgrade competes with resistance and utility. Revisit the timing when deaths accumulate before the purchase.'],
  'Improved Spirit':['Spirit scaling','Supports spirit-scaling abilities. Its additional damage cannot be isolated as a separate item-damage source.'],
  'Quicksilver Reload':['Reload and imbued-ability pressure','Use the imbued ability at a useful reload moment. Direct item damage captures only part of its reload and fire-rate value.'],
  'Mercurial Magnum':['Gun and spirit follow-up','Use the current catalog’s trigger and debuff to support your damage sequence. Direct item damage does not capture all weapon or resistance effects.'],
  'Warp Stone':['Access and escape','Reposition into Last Stand range or out of focus fire. A blink needs a safe destination and is not durable protection.'],
  'Dispel Magic':['Reactive debuff removal','Check the catalog’s removable effects and activation restrictions. Repeated application can outlast one cleanse.'],
  'Debuff Reducer':['Shorter negative effects','Reduces covered debuff durations. It does not guarantee a completed cast against chained control.'],
  'Debuff Remover':['Reactive debuff removal','Use only against effects the item can actually remove. Verify its current catalog availability.'],
  'Unstoppable':['Proactive commitment protection','Prepare the active before the disabling window; the current catalog says it cannot be activated while stunned or slept.'],
  'Knockdown':['Catch and interruption','Use a catch window your team can follow up on. Check the target’s immunity and cleanse purchases.'],
  'Slowing Hex':['Keep mobile targets in reach','Coordinate its applicable movement restrictions with Binding Word. It is not a universal answer to every escape.'],
  'Kinetic Dash':['Movement and gun tempo','Convert the movement trigger into useful firing time or positioning; raw damage attribution will not measure all of that value.'],
  'Fleetfoot':['Movement and access','Use the movement window to stay in reach or disengage. Avoid spending mobility to enter a fight you cannot survive.'],
  'High-Velocity Rounds':['Early gun pressure','Helps the gun-focused lane plan; its passive scaling is not isolated as direct item damage.'],
  'Opening Rounds':['Opening gun pressure','Use its current trigger during initial contact. Its value depends on how the fight starts and cannot be inferred from purchases alone.']
};

function reviewItemAssessment(item,owner,opponents,context,deaths) {
  const role=reviewRoles[item.name]||[item.slot==='vitality'?'Survival or utility':item.slot==='weapon'?'Gun pressure':'Spirit or utility',
    item.description||'Inspect the current mechanics and match evidence before judging this purchase.'];
  const facts=[];
  if(['Healbane','Toxic Bullets'].includes(item.name)) {
    const healers=[...opponents].filter(p=>p.selfHealing>0||p.allyHealing>0).sort((a,b)=>(b.selfHealing||0)+(b.allyHealing||0)-(a.selfHealing||0)-(a.allyHealing||0)).slice(0,3);
    if(healers.length)facts.push('Healing to answer: '+healers.map(p=>p.hero+' ('+reviewCount(p.selfHealing)+' self-heal, '+reviewCount(p.allyHealing)+' ally healing)').join('; ')+'.');
    const other=owner.purchases.filter(p=>p.name!==item.name&&['Healbane','Toxic Bullets'].includes(p.name));
    if(other.length)facts.push('You also bought '+[...new Set(other.map(p=>p.name))].join(', ')+'. Compare application, purchase timing, and survival needs before doubling down on anti-heal.');
  }
  if(['Battle Vest','Bullet Resilience','Metal Skin'].includes(item.name)&&context.bullet!=null)facts.push('Recorded incoming bullet damage: '+reviewCount(context.bullet)+' of '+reviewCount(context.totalDamage)+' hero damage. '+(context.topBullet?context.topBullet.hero+' supplied the most bullet damage to you.':''));
  if(item.name==='Spirit Resilience'&&context.ability!=null)facts.push('Recorded incoming ability-category damage: '+reviewCount(context.ability)+'. '+(context.topAbility?context.topAbility.hero+' supplied the most of this category. ':'')+'Inspect its named sources before treating all of it as spirit damage.');
  if(['Unstoppable','Dispel Magic','Debuff Remover','Debuff Reducer'].includes(item.name)&&owner.incomingControl.length)facts.push('Recorded control: '+[...owner.incomingControl].sort((a,b)=>b.seconds-a.seconds).slice(0,3).map(e=>e.hero+' '+e.effect.toLowerCase()+' '+e.seconds+'s').join('; ')+'. Effect durations may overlap.');
  if(['Boundless Spirit','Extra Health'].includes(item.name))facts.push('Survival context: '+reviewCount(owner.damageTaken)+' hero damage taken, '+reviewCount(owner.deaths)+' deaths. A larger damage item is valuable only if you can stay in the fight.');
  const before=deaths.filter(death=>Number.isFinite(item.time)&&death.time<item.time).length;
  return {role:role[0],use:role[1],evidence:facts,timing:Number.isFinite(item.time)?'Bought at '+reviewTime(item.time)+' · '+before+' recorded deaths before purchase.':null,
    confidence:Object.values(item.impact||{}).some(value=>value>0)?'Direct contribution recorded':'Passive / utility value is not isolated',
    limitation:'The purchase log does not prove active use, uptime, or a different match outcome.'};
}

export function createReviewDetails(metadata,references,threatGuide=[]) {
  const info=metadata.match_info,self=info?.players?.find(player=>player.account_id===accountId&&player.hero_id===heroId);
  if(!self||!Number.isSafeInteger(info.match_id))throw Error('Warden player missing from match metadata');
  const heroes=new Map(references.heroes.map(hero=>[hero.id,hero])), catalog=new Map(references.items.map(item=>[item.id,item]));
  const players=info.players.map(player=>{
    const stats=reviewEndStats(player),hero=heroes.get(player.hero_id),value=(key,fallback)=>reviewNumber(stats[key]??player[fallback||key]);
    return {slot:player.player_slot,team:player.team,heroId:player.hero_id,hero:hero?.name||'Hero '+player.hero_id,image:hero?.image||null,
      isSelf:player.player_slot===self.player_slot,lane:player.player_slot!==self.player_slot&&self.assigned_lane>0&&player.assigned_lane===self.assigned_lane,
      level:value('level'),kills:reviewNumber(player.kills??stats.kills),deaths:reviewNumber(player.deaths??stats.deaths),assists:reviewNumber(player.assists??stats.assists),
      souls:value('net_worth'),lastHits:reviewNumber(player.last_hits??stats.creep_kills),denies:value('denies'),
      heroDamage:value('player_damage'),damageTaken:value('player_damage_taken'),objectiveDamage:value('boss_damage'),
      selfHealing:value('self_healing'),allyHealing:value('teammate_healing'),healingPrevented:value('heal_prevented'),healingLost:value('heal_lost'),
      damageMitigated:value('damage_mitigated'),barrier:value('player_barriering'),stats,soulsTimeline:reviewTimeline(player),
      purchases:reviewPurchases(player,catalog,info.duration_s)};
  }).sort((a,b)=>a.slot-b.slot);
  const own=players.find(player=>player.isSelf), enemies=players.filter(player=>player.team!==self.team);
  const matrix=reviewMatrix(info,players,references);
  const damage=enemies.map(enemy=>{
    const categories={};
    for(const event of matrix.events.filter(e=>e.dealer===enemy.slot&&e.target===self.player_slot&&e.type===0&&reviewGroups.has(e.name)))categories[event.name]=(categories[event.name]||0)+event.value;
    const total=Object.values(categories).reduce((a,b)=>a+b,0);
    const sources=matrix.events.filter(e=>e.dealer===enemy.slot&&e.target===self.player_slot&&e.type===0&&!reviewGroups.has(e.name))
      .map(e=>({name:reviewSourceName(e.name,new Map(references.items.map(i=>[i.className,i]))),source:e.name,total:e.value})).sort((a,b)=>b.total-a.total);
    return {slot:enemy.slot,hero:enemy.hero,categories,total:matrix.available&&matrix.dealerSlots.has(enemy.slot)?total:null,sources};
  }).sort((a,b)=>(b.total??-1)-(a.total??-1));
  const totalDamage=reviewSum(damage.map(row=>row.total)),bullet=totalDamage!=null?damage.reduce((sum,row)=>sum+(row.categories.Bullet||0),0):null,
    ability=totalDamage!=null?damage.reduce((sum,row)=>sum+(row.categories.Ability||0),0):null;
  const context={totalDamage,bullet,ability,topBullet:[...damage].sort((a,b)=>(b.categories.Bullet||0)-(a.categories.Bullet||0))[0],topAbility:[...damage].sort((a,b)=>(b.categories.Ability||0)-(a.categories.Ability||0))[0]};
  const deaths=(self.death_details||[]).map(death=>({time:death.game_time_s,killer:enemies.find(enemy=>enemy.slot===death.killer_player_slot)?.hero||'Other / unknown',
    timeToKill:reviewNumber(death.time_to_kill_s),duration:Number.isFinite(death.death_duration_s)&&Number.isFinite(info.duration_s)?Math.min(death.death_duration_s,Math.max(0,info.duration_s-death.game_time_s)):null}));
  for(const player of players) {
    player.endItems=player.purchases.filter(item=>item.endState==='retained');
    const opposition=players.filter(other=>other.team!==player.team);
    for(const item of player.purchases) {
      if(player.isSelf)item.assessment=reviewItemAssessment(item,player,opposition,context,deaths);
      const componentItems=item.components?.map(name=>player.purchases.find(buy=>buy.className===name&&buy.time<=item.time&&buy.sold===item.time)).filter(Boolean)||[];
      item.upgradeEstimate=componentItems.length&&Number.isFinite(item.cost)&&componentItems.every(buy=>Number.isFinite(buy.cost))?
        Math.max(0,item.cost-componentItems.reduce((sum,buy)=>sum+buy.cost,0)):null;
    }
  }
  const risks=[];
  for(const threat of threatGuide) {
    const matchup=enemies.filter(enemy=>threat.heroes?.includes(enemy.hero)).map(enemy=>enemy.hero);
    const opposingItems=enemies.flatMap(enemy=>enemy.purchases.filter(item=>threat.enemyItems?.includes(item.name)).map(item=>({hero:enemy.hero,item:item.name,time:item.time,sold:item.sold})));
    const measured=threat.id==='bullet'&&totalDamage>0&&bullet/totalDamage>=.4?bullet:threat.id==='spirit'&&totalDamage>0&&ability/totalDamage>=.4?ability:null;
    if(!matchup.length&&!opposingItems.length&&!measured)continue;
    const options=threat.items.map(name=>references.items.find(item=>item.name===name&&item.available!==false)).filter(Boolean).map(item=>{
      const bought=own.purchases.filter(buy=>buy.id===item.id);
      return {...item,bought,assessment:reviewItemAssessment(item,own,enemies,context,[])};
    });
    risks.push({...threat,matchup,opposingItems,measured,options,priority:opposingItems.length||measured?'Review first':'Matchup consideration'});
  }
  risks.sort((a,b)=>Number(b.priority==='Review first')-Number(a.priority==='Review first'));
  const checkpoints=[300,600,900,1200,1800].map(time=>{
    const point=[...(self.stats||[])].filter(stat=>stat.time_stamp_s<=time).sort((a,b)=>b.time_stamp_s-a.time_stamp_s)[0];
    return time<=info.duration_s&&point?{time:point.time_stamp_s,souls:point.net_worth??null,kills:point.kills??null,deaths:point.deaths??null,assists:point.assists??null}:null;
  }).filter(Boolean);
  const winner=players.some(player=>player.team===info.winning_team)?info.winning_team:null;
  const teams=[...new Set(players.map(player=>player.team))].map(id=>{
    const members=players.filter(player=>player.team===id),total=key=>reviewSum(members.map(player=>player[key]));
    return {id,isOwn:id===self.team,won:winner==null?null:winner===id,players:members,totals:{kills:total('kills'),deaths:total('deaths'),assists:total('assists'),souls:total('souls'),heroDamage:total('heroDamage'),selfHealing:total('selfHealing'),allyHealing:total('allyHealing'),healingPrevented:total('healingPrevented')}};
  }).sort((a,b)=>Number(b.isOwn)-Number(a.isOwn));
  return {version:3,id:info.match_id,start:info.start_time??null,duration:info.duration_s??null,result:winner==null?'Unknown':winner===self.team?'Win':'Loss',
    analysedAt:new Date().toISOString(),referencesAt:references.fetchedAt,source:'https://api.deadlock-api.com/v1/matches/'+info.match_id+'/metadata',
    selfStats:own.stats,self:own,teams,players,enemyRows:enemies.map(enemy=>({...enemy,healing:enemy.selfHealing})),damage,totalDamage,bullet,ability,
    ownPurchases:own.purchases,risks,deaths,checkpoints,timeDead:reviewSum(deaths.map(death=>death.duration)),matrixAvailable:matrix.available,
    method:'Scoreboard totals use each hero’s last recorded stats. Damage totals use generic damage categories only; named ability and item sources are a separate breakdown, never added again. Direct item damage, healing, regeneration, and healing prevention use their distinct source types and exclude non-hero targets. Missing attribution is shown as unavailable, not zero usefulness. Purchases do not prove active use or uptime. Current catalog mechanics and prices may differ from the match patch; catalog upgrade estimates are not historical spend. Recommendations use observed outcomes and include hindsight.'};
}
