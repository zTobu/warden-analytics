import {SourceError, fetchSource, readArchive, isMainHero, waitText, writeCondition} from './tracking.mjs';
import {normalizeCatalog, createReviewDetails} from './review-details.mjs';
import {aggregate, summarizeReview} from './aggregate.mjs';

const apiRoot = 'https://api.deadlock-api.com/v1';
const referencesKey = 'warden/item-references-v3.json';
const reviewPrefix = 'warden/reviews-v3/';
const summaryPrefix = 'warden/summaries-v1/';
const insightsKey = 'warden/insights-v1.json';
const reviewBackoffKey = 'warden/review-backoff-v1.json';
// A review built before the match's damage matrix was published is rebuilt after this long.
const incompleteRetryMs = 6 * 3600000;
const reviewVersion = 3;
export const threatGuide = [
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

async function reviewWait(bucket) {
  const stored = await bucket.get(reviewBackoffKey);
  if (!stored) return 0;
  return Math.max(0, Math.ceil((Date.parse((await stored.json()).until) - Date.now()) / 1000));
}

async function deferReviews(bucket, seconds) {
  // Parallel requests can receive different deadlines. Keep the longest one.
  const until = Date.now() + seconds * 1000;
  for (let attempt = 0; attempt < 4; attempt++) {
    const stored = await bucket.get(reviewBackoffKey);
    if (stored && Date.parse((await stored.json()).until) >= until) return;
    const value = JSON.stringify({until: new Date(until).toISOString()});
    if (await bucket.put(reviewBackoffKey, value, writeCondition(stored))) return;
  }
  throw Error('Could not save the review retry deadline');
}

async function apiJSON(bucket, path, apiKey, request) {
  const seconds = await reviewWait(bucket);
  if (seconds) {
    throw new SourceError('Deadlock API asked us to wait; next review in ' + waitText(seconds),
      {status: 429, retryAfter: seconds});
  }
  try {
    return await fetchSource(apiRoot+path, request, apiKey, 20000);
  } catch (error) {
    if (error instanceof SourceError && (error.status === 429 || error.retryAfter)) {
      // Some rate-limit responses omit Retry-After. Pause for a minute in that case.
      await deferReviews(bucket, error.retryAfter || 60);
    }
    throw error;
  }
}

export async function itemReferences(bucket, apiKey, request = fetch) {
  const cachedObject = await bucket.get(referencesKey);
  const cached = cachedObject ? await cachedObject.json() : null;
  if (cached && Date.now()-Date.parse(cached.fetchedAt)<86400000) return cached;
  try {
    const [items, heroes] = await Promise.all([
      apiJSON(bucket,'/assets/items',apiKey,request),apiJSON(bucket,'/assets/heroes',apiKey,request)
    ]);
    if (!Array.isArray(items) || !Array.isArray(heroes)) throw Error('Invalid item reference response');
    const data = normalizeCatalog(items,heroes);
    await bucket.put(referencesKey,JSON.stringify(data));
    return data;
  } catch (error) {
    if (cached) { console.error('Item catalog refresh failed; using the previous copy:',error.message); return cached; }
    throw error;
  }
}

export function buildReview(metadata, references) {
  return createReviewDetails(metadata,references,threatGuide);
}

function awaitingMatrix(record, now) {
  if (record.matrixAvailable !== false) return false;
  const analysed = Date.parse(record.analysedAt);
  return !Number.isFinite(analysed) || now - analysed > incompleteRetryMs;
}

// Rebuild reviews saved before souls timelines were stored, and incomplete ones once the retry window passes.
export function needsRebuild(review, now = Date.now()) {
  return !Array.isArray(review.self?.soulsTimeline) || awaitingMatrix(review, now);
}

// `background` work skips the API's Steam fallback (2 requests/hour per IP without a key) and
// leaves it for reviews the owner opens; a match the API has not stored yet is retried next sync.
export async function getReview(bucket, id, apiKey, references, request = fetch, {force = false, background = false} = {}) {
  const cacheKey = reviewPrefix+id+'.json';
  const cachedObject = force ? null : await bucket.get(cacheKey);
  const cached = cachedObject ? await cachedObject.json() : null;
  if (cached && !needsRebuild(cached)) return cached;
  try {
    const catalog = references || await itemReferences(bucket,apiKey,request);
    const metadata = await apiJSON(bucket,'/matches/'+id+'/metadata'+(background?'?disable_steam=true':''),apiKey,request);
    const review = buildReview(metadata,catalog);
    if (review.id!==id) throw Error('Metadata match ID mismatch');
    await bucket.put(cacheKey,JSON.stringify(review));
    await bucket.put(summaryPrefix+id+'.json',JSON.stringify(summarizeReview(review)));
    console.log('Detailed Warden review saved',id,review.matrixAvailable?'complete':'awaiting damage matrix');
    return review;
  } catch (error) {
    // An incomplete review is still better than none while the source is unavailable.
    if (cached) { console.error('Warden review refresh failed',id,error.message); return cached; }
    throw error;
  }
}

async function listKeys(bucket, prefix) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({prefix,limit:1000,cursor});
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

export async function heroNames(bucket) {
  const cached = await bucket.get(referencesKey);
  if (!cached) return new Map();
  const data = await cached.json();
  return new Map((data.heroes||[]).map(hero=>[hero.id,hero.name]));
}

async function signature(objects) {
  const text = objects.map(object=>object.key+':'+(object.etag||object.uploaded||'')).sort().join('|');
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

// Cross-match patterns from every review summary. Rebuilt only when a summary is added or replaced.
export async function getInsights(bucket) {
  const objects = await listKeys(bucket,summaryPrefix);
  const current = await signature(objects);
  const cached = await bucket.get(insightsKey);
  if (cached) {
    const data = await cached.json();
    if (data.signature===current) return data.insights;
  }
  const summaries = [];
  for (let offset=0;offset<objects.length;offset+=20) {
    const batch = await Promise.all(objects.slice(offset,offset+20).map(async object=>{
      const stored = await bucket.get(object.key);
      return stored ? stored.json() : null;
    }));
    summaries.push(...batch.filter(Boolean));
  }
  const insights = {...aggregate(summaries),builtAt:new Date().toISOString()};
  await bucket.put(insightsKey,JSON.stringify({signature:current,insights}));
  return insights;
}

// Background work after a sync, newest matches first and at most `limit` source requests:
// 1. reviews never fetched; 2. reviews without a summary (saved before summaries existed);
// 3. recent reviews still waiting for their damage matrix.
export async function enrichHistory(bucket, apiKey, recovered, limit = 12, request = fetch) {
  if (await reviewWait(bucket)) return 0;
  const {state} = await readArchive(bucket,recovered);
  const reviews = new Set((await listKeys(bucket,reviewPrefix)).map(object=>object.key));
  const summaries = new Set((await listKeys(bucket,summaryPrefix)).map(object=>object.key));
  const ids = state.matches.filter(isMainHero).sort((a,b)=>(b.start??0)-(a.start??0)).map(row=>row.id);
  const queue = ids.filter(id=>!reviews.has(reviewPrefix+id+'.json'))
    .concat(ids.filter(id=>reviews.has(reviewPrefix+id+'.json')&&!summaries.has(summaryPrefix+id+'.json')))
    .slice(0,limit);
  for (const id of ids.slice(0,30)) {
    if (queue.length>=limit) break;
    if (queue.includes(id)||!summaries.has(summaryPrefix+id+'.json')) continue;
    const stored = await bucket.get(summaryPrefix+id+'.json');
    if (stored&&awaitingMatrix(await stored.json(),Date.now())) queue.push(id);
  }
  if (!queue.length) return 0;
  const references = await itemReferences(bucket,apiKey,request);
  let saved = 0, rateLimited = false;
  for (let offset=0;offset<queue.length&&!rateLimited;offset+=3) {
    await Promise.all(queue.slice(offset,offset+3).map(async id=>{
      try {await getReview(bucket,id,apiKey,references,request,{force:true,background:true});saved++;}
      catch(error) {
        // Stop at the first rate limit instead of spending the rest of the queue on refusals.
        if (error instanceof SourceError && (error.status === 429 || error.retryAfter)) rateLimited=true;
        console.error('Warden review pending',id,error.message);
      }
    }));
  }
  if (rateLimited) console.error('Warden enrichment paused: Deadlock API rate limit reached');
  return saved;
}
