const apiRoot = 'https://api.deadlock-api.com/v1';
const reviewVersion = 2;
const threatGuide = [
  {id:'bullet', title:'Sustained bullet pressure', heroes:['Haze','Wraith','Vindicta'], items:['Battle Vest','Bullet Resilience','Metal Skin'],
    risk:'Long exposure to gunfire can end Last Stand before its healing stabilizes you.',
    action:'Buy persistent bullet protection when gun damage dominates. Consider Metal Skin for a timed bullet-damage window, and use cover during its downtime.',
    tradeoff:'Metal Skin requires deliberate activation and does not address ability damage.'},
  {id:'spirit', title:'Spirit burst and damage over time', heroes:['Yamato','Lady Geist','Infernus','Pocket','Bebop','Grey Talon'], items:['Spirit Resilience'],
    risk:'Spirit burst and repeated ability damage punish a close-range commitment.',
    action:'Consider spirit resistance before another expensive damage upgrade when ability damage is ending your fights.',
    tradeoff:'Resistance does not remove a stun, silence, or displacement.'},
  {id:'control', title:'Stuns, silence, and forced displacement', heroes:['Dynamo','Mo & Krill','Wraith','Paradox','Bebop','Abrams'], items:['Debuff Reducer','Debuff Remover','Unstoppable'],
    risk:'Interruptions and displacement can prevent an effective Last Stand or pull you away from its targets.',
    action:'Check whether the specific debuff can be removed. Use Unstoppable proactively for a crucial commitment when its current effects cover the threat.',
    tradeoff:'A cleanse and immunity have different activation windows. Verify exceptions in the current item description.'},
  {id:'healing', title:'Enemy healing and lifesteal', heroes:['Abrams','Infernus','Lady Geist','Shiv'], items:['Healbane','Toxic Bullets'],
    risk:'Sustained healing can erase the damage you deal during a long fight.',
    action:'Consider one reliable anti-heal source early enough to affect the fights. Choose its application method to suit your build before adding a second source.',
    tradeoff:'A second anti-heal purchase competes with survival and mobility spending.'},
  {id:'range', title:'Range, flight, and kiting', heroes:['Vindicta','Grey Talon'], items:['Warp Stone','Knockdown'],
    risk:'Warden needs enemies in reach. A distant or airborne target can waste a close-range ultimate.',
    action:'Use Warp Stone for access or an escape route. Consider Knockdown when the target is otherwise difficult for your team to catch.',
    tradeoff:'Access requires a safe landing and follow-up. It does not replace durable protection.'},
  {id:'escape', title:'Escape tools and mobile targets', heroes:['Pocket','Yamato'], items:['Slowing Hex','Knockdown'],
    risk:'A mobile target can escape Binding Word or leave Last Stand range.',
    action:'Consider an applicable mobility restriction or catch tool and coordinate its timing with Binding Word.',
    tradeoff:'Check which movement abilities the current item affects and whether the target has a cleanse or immunity.'},
  {id:'antiheal', title:'Anti-heal bought against Warden', enemyItems:['Healbane','Toxic Bullets','Decay'], items:['Debuff Remover','Spirit Resilience','Bullet Resilience'],
    risk:'Healing reduction lowers the sustain you expect from Last Stand.',
    action:'Check cleanse eligibility for the actual debuff. Add resistance against the damage you are taking and use cover instead of relying on the usual healing.',
    tradeoff:'Repeated anti-heal application can outlast a single cleanse. Choose resistance by observed damage type.'},
  {id:'castdenial', title:'Enemy tools that deny your cast', enemyItems:['Silence Wave','Silencer','Curse','Knockdown'], items:['Debuff Remover','Unstoppable'],
    risk:'Silence and disable items can deny your commitment even when the enemy hero has little innate control.',
    action:'Track the enemy active and initiate after it is spent, or prepare a suitable defensive active before committing.',
    tradeoff:'An active item may be unusable after the disable lands. Read its current restrictions.'},
  {id:'rootescape', title:'Enemy answers to Binding Word', enemyItems:['Debuff Remover','Unstoppable','Ethereal Shift'], items:['Knockdown'],
    risk:'A cleanse or immunity can undermine a Binding Word catch.',
    action:'Bait or track the defensive cooldown and coordinate a second catch. Reassess the target before spending another damage item.',
    tradeoff:'Another catch item is a budget choice, and does not guarantee a root against available immunity.'},
  {id:'bulletimmune', title:'Enemy bullet immunity', enemyItems:['Metal Skin'], items:['Slowing Hex'],
    risk:'A bullet-immunity window reduces the value of committing gun damage into that target.',
    action:'Track the active, use appropriate abilities or switch targets, and re-engage after the window ends.',
    tradeoff:'A timing or target adjustment may solve this without a purchase. Buy utility only when it also serves your build.'}
];

async function apiJSON(path, apiKey, request = fetch) {
  const headers = {Accept:'application/json','User-Agent':'WardenAnalytics/1.0 (personal match tracker)'};
  if (apiKey) headers['X-API-Key'] = apiKey;
  const response = await request(apiRoot+path, {headers, signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw Error('Match detail source returned HTTP '+response.status);
  return response.json();
}

const plain = text => typeof text === 'string' ? text.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim() : '';
function description(value) {
  if (typeof value === 'string') return plain(value);
  return Object.values(value || {}).filter(v => typeof v === 'string').map(plain).join(' ');
}

export async function itemReferences(bucket, apiKey) {
  const cached = await bucket.get('warden/item-references-v2.json');
  if (cached) {
    const data = await cached.json();
    if (Date.now()-Date.parse(data.fetchedAt)<86400000) return data;
  }
  const [items, heroes] = await Promise.all([
    apiJSON('/assets/items',apiKey),apiJSON('/assets/heroes',apiKey)
  ]);
  if (!Array.isArray(items) || !Array.isArray(heroes)) throw Error('Invalid item reference response');
  const data = {fetchedAt:new Date().toISOString(),
    items:items.map(item => ({id:item.id,name:item.name,cost:item.cost ?? null,
      description:description(item.description),type:item.type})),
    heroes:heroes.map(hero => ({id:hero.id,name:hero.name}))};
  await bucket.put('warden/item-references-v2.json',JSON.stringify(data));
  return data;
}

function endStats(player) {
  return [...(player.stats || [])].sort((a,b)=>a.time_stamp_s-b.time_stamp_s).at(-1) || {};
}

function purchases(player, items) {
  const catalog = new Map(items.map(item=>[item.id,item]));
  return (player.items || []).filter(event => {
    const item = catalog.get(event.item_id);
    return item && (item.type === 'upgrade' || item.cost > 0) && Number.isFinite(event.game_time_s);
  }).map(event => ({time:event.game_time_s,id:event.item_id,name:catalog.get(event.item_id).name,
    cost:catalog.get(event.item_id).cost,sold:Number.isFinite(event.sold_time_s) ? event.sold_time_s : null}))
    .sort((a,b)=>a.time-b.time);
}

export function buildReview(metadata, references) {
  const info = metadata.match_info;
  const self = info?.players?.find(player=>player.account_id===111324945 && player.hero_id===25);
  if (!self || !Number.isSafeInteger(info.match_id)) throw Error('Warden player missing from match metadata');
  const heroes = new Map(references.heroes.map(hero=>[hero.id,hero.name]));
  const enemies = info.players.filter(player=>player.team!==self.team);
  const ownPurchases = purchases(self,references.items);
  const enemyRows = enemies.map(player=>({slot:player.player_slot,hero:heroes.get(player.hero_id)||'Hero '+player.hero_id,
    kills:player.kills ?? null,deaths:player.deaths ?? null,assists:player.assists ?? null,
    lane:self.assigned_lane>0 && player.assigned_lane===self.assigned_lane,
    healing:endStats(player).self_healing ?? null,purchases:purchases(player,references.items)}));
  const matrix = info.damage_matrix;
  const types = matrix?.source_details;
  const generic = new Set(['Bullet','Ability','Melee','Misc','UnknownAbility']);
  const damage = [];
  for (const dealer of matrix?.damage_dealers || []) {
    if (!enemyRows.some(enemy=>enemy.slot===dealer.dealer_player_slot)) continue;
    const categories = {};
    for (const source of dealer.damage_sources || []) {
      const index = source.source_details_index;
      if (types?.stat_type?.[index] !== 0 || !generic.has(types.source_name?.[index])) continue;
      const target = source.damage_to_players?.find(target=>target.target_player_slot===self.player_slot);
      const total = target?.damage?.at(-1);
      if (Number.isFinite(total)) categories[types.source_name[index]] = (categories[types.source_name[index]]||0)+total;
    }
    const total = Object.values(categories).reduce((a,b)=>a+b,0);
    if (total) damage.push({hero:enemyRows.find(enemy=>enemy.slot===dealer.dealer_player_slot).hero,total,categories});
  }
  damage.sort((a,b)=>b.total-a.total);
  const totalDamage = damage.reduce((sum,row)=>sum+row.total,0);
  const bullet = damage.reduce((sum,row)=>sum+(row.categories.Bullet||0),0);
  const ability = damage.reduce((sum,row)=>sum+(row.categories.Ability||0),0);
  const risks = [];
  for (const threat of threatGuide) {
    const matchup = enemyRows.filter(enemy=>threat.heroes?.includes(enemy.hero)).map(enemy=>enemy.hero);
    const opposingItems = enemyRows.flatMap(enemy=>enemy.purchases.filter(item=>threat.enemyItems?.includes(item.name))
      .map(item=>({hero:enemy.hero,item:item.name,time:item.time,sold:item.sold})));
    const measured = threat.id==='bullet' && totalDamage && bullet/totalDamage>=0.4 ? bullet :
      threat.id==='spirit' && totalDamage && ability/totalDamage>=0.4 ? ability : null;
    if (!matchup.length && !opposingItems.length && !measured) continue;
    const options = threat.items.map(name=>{
      const item = references.items.find(item=>item.name===name);
      if (!item) return null;
      const bought = ownPurchases.filter(buy=>buy.name===name);
      return {...item,bought};
    }).filter(Boolean);
    risks.push({...threat,matchup,opposingItems,measured,options,
      priority:opposingItems.length || measured ? 'Review first' : 'Matchup consideration'});
  }
  risks.sort((a,b)=>Number(b.priority==='Review first')-Number(a.priority==='Review first'));
  const deaths = (self.death_details||[]).map(death=>({
    time:death.game_time_s,killer:enemyRows.find(enemy=>enemy.slot===death.killer_player_slot)?.hero||'Other / unknown',
    timeToKill:death.time_to_kill_s ?? null,
    duration:Math.min(death.death_duration_s||0,Math.max(0,info.duration_s-death.game_time_s))
  }));
  const checkpoints = [300,600,900,1200,1800].map(time=>{
    const point = [...(self.stats||[])].filter(stat=>stat.time_stamp_s<=time).sort((a,b)=>b.time_stamp_s-a.time_stamp_s)[0];
    return time<=info.duration_s && point ? {time:point.time_stamp_s,souls:point.net_worth ?? null,
      kills:point.kills ?? null,deaths:point.deaths ?? null,assists:point.assists ?? null} : null;
  }).filter(Boolean);
  return {version:reviewVersion,id:info.match_id,analysedAt:new Date().toISOString(),
    referencesAt:references.fetchedAt,source:apiRoot+'/matches/'+info.match_id+'/metadata',
    selfStats:endStats(self),enemyRows,damage,totalDamage,bullet,ability,ownPurchases,risks,deaths,checkpoints,
    timeDead:deaths.reduce((sum,death)=>sum+death.duration,0),
    method:'Counterbuy priorities are rule-based review prompts using enemy composition, purchases, and generic damage totals. Hero presence indicates a possible matchup threat. Recorded purchases do not prove an active was used. Ability damage is a category, not an exact spirit-damage measurement. Item references use the catalog fetched at analysis time.'};
}

export async function getReview(bucket, id, apiKey, references) {
  const cacheKey = 'warden/reviews-v2/'+id+'.json';
  const cached = await bucket.get(cacheKey);
  if (cached) return cached.json();
  const catalog = references || await itemReferences(bucket,apiKey);
  const metadata = await apiJSON('/matches/'+id+'/metadata',apiKey);
  const review = buildReview(metadata,catalog);
  if (review.id!==id) throw Error('Metadata match ID mismatch');
  await bucket.put(cacheKey,JSON.stringify(review));
  console.log('Detailed Warden review saved',id,review.enemyRows.length,review.ownPurchases.length,review.risks.length);
  return review;
}

export async function enrichHistory(bucket, apiKey, recovered) {
  const {state} = await readArchive(bucket,recovered);
  const cachedKeys = new Set();
  let cursor;
  do {
    const page = await bucket.list({prefix:'warden/reviews-v2/',limit:1000,cursor});
    page.objects.forEach(object=>cachedKeys.add(object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const missing = [...state.matches].sort((a,b)=>b.start-a.start)
    .filter(row=>!cachedKeys.has('warden/reviews-v2/'+row.id+'.json')).slice(0,12).map(row=>row.id);
  if (!missing.length) return;
  const references = await itemReferences(bucket,apiKey);
  for (let offset=0;offset<missing.length;offset+=3) {
    await Promise.all(missing.slice(offset,offset+3).map(async id=>{
      try {await getReview(bucket,id,apiKey,references);}
      catch(error) {console.error('Warden review pending',id,error.message);}
    }));
  }
}
