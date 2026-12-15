const apiRoot = 'https://api.deadlock-api.com/v1';
const reviewVersion = 3;
const threatGuide = [
  {id:'bullet', title:'Sustained bullet pressure', heroes:['Haze','Wraith','Vindicta'], items:['Battle Vest','Bullet Resilience','Metal Skin'],
    risk:'Long exposure to gunfire can end Last Stand before its healing stabilizes you.',
    action:'Buy persistent bullet protection when gun damage dominates. Consider Metal Skin for a timed bullet-damage window, and use cover during its downtime.',
    tradeoff:'Metal Skin requires deliberate activation and does not address ability damage.'},
  {id:'spirit', title:'Spirit burst and damage over time', heroes:['Yamato','Lady Geist','Infernus','Pocket','Bebop','Grey Talon'], items:['Spirit Resilience'],
    risk:'Spirit burst and repeated ability damage punish a close-range commitment.',
    action:'Consider spirit resistance before another expensive damage upgrade when ability damage is ending your fights.',
    tradeoff:'Resistance does not remove a stun, silence, or displacement.'},
  {id:'control', title:'Stuns, silence, and forced displacement', heroes:['Dynamo','Mo & Krill','Wraith','Paradox','Bebop','Abrams'], items:['Debuff Reducer','Dispel Magic','Unstoppable'],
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
  {id:'antiheal', title:'Anti-heal bought against Warden', enemyItems:['Healbane','Toxic Bullets','Decay'], items:['Dispel Magic','Spirit Resilience','Bullet Resilience'],
    risk:'Healing reduction lowers the sustain you expect from Last Stand.',
    action:'Check cleanse eligibility for the actual debuff. Add resistance against the damage you are taking and use cover instead of relying on the usual healing.',
    tradeoff:'Repeated anti-heal application can outlast a single cleanse. Choose resistance by observed damage type.'},
  {id:'castdenial', title:'Enemy tools that deny your cast', enemyItems:['Silence Wave','Silencer','Curse','Knockdown'], items:['Dispel Magic','Unstoppable'],
    risk:'Silence and disable items can deny your commitment even when the enemy hero has little innate control.',
    action:'Track the enemy active and initiate after it is spent, or prepare a suitable defensive active before committing.',
    tradeoff:'An active item may be unusable after the disable lands. Read its current restrictions.'},
  {id:'rootescape', title:'Enemy answers to Binding Word', enemyItems:['Dispel Magic','Unstoppable','Ethereal Shift'], items:['Knockdown'],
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

export async function itemReferences(bucket, apiKey) {
  const cached = await bucket.get('warden/item-references-v3.json');
  if (cached) {
    const data = await cached.json();
    if (Date.now()-Date.parse(data.fetchedAt)<86400000) return data;
  }
  const [items, heroes] = await Promise.all([
    apiJSON('/assets/items',apiKey),apiJSON('/assets/heroes',apiKey)
  ]);
  if (!Array.isArray(items) || !Array.isArray(heroes)) throw Error('Invalid item reference response');
  const data = normalizeCatalog(items,heroes);
  await bucket.put('warden/item-references-v3.json',JSON.stringify(data));
  return data;
}

export function buildReview(metadata, references) {
  return createReviewDetails(metadata,references,threatGuide);
}

export async function getReview(bucket, id, apiKey, references) {
  const cacheKey = 'warden/reviews-v3/'+id+'.json';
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
    const page = await bucket.list({prefix:'warden/reviews-v3/',limit:1000,cursor});
    page.objects.forEach(object=>cachedKeys.add(object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const missing = [...state.matches].sort((a,b)=>b.start-a.start)
    .filter(row=>!cachedKeys.has('warden/reviews-v3/'+row.id+'.json')).slice(0,12).map(row=>row.id);
  if (!missing.length) return;
  const references = await itemReferences(bucket,apiKey);
  for (let offset=0;offset<missing.length;offset+=3) {
    await Promise.all(missing.slice(offset,offset+3).map(async id=>{
      try {await getReview(bucket,id,apiKey,references);}
      catch(error) {console.error('Warden review pending',id,error.message);}
    }));
  }
}
