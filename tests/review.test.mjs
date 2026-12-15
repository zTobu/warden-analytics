import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCatalog,createReviewDetails} from '../worker/review-details.mjs';

function fixture() {
  const items=[
    {id:100,type:'upgrade',name:'Old component',class_name:'upgrade_old',cost:800,shopable:true},
    {id:101,type:'upgrade',name:'Toxic Bullets',class_name:'upgrade_toxic',cost:1600,shopable:true,component_items:['upgrade_old'],description:{desc:'<b>Bleed</b> and healing reduction.'}},
    {id:102,type:'upgrade',name:'Healbane',class_name:'upgrade_heal',cost:1600,shopable:true},
    {id:103,type:'ability',name:'Example spell',class_name:'ability_test',cost:0}
  ];
  const heroes=Array.from({length:12},(_,i)=>({id:i===0?25:100+i,name:i===0?'Warden':'Hero '+i}));
  const players=heroes.map((hero,i)=>({account_id:i===0?111324945:100+i,hero_id:hero.id,player_slot:i+1,team:i<6?0:1,
    kills:2,deaths:1,assists:3,level:10,last_hits:50,denies:2,assigned_lane:1,
    stats:[{time_stamp_s:600,net_worth:5000,player_damage:200,player_damage_taken:140,self_healing:20,teammate_healing:10,heal_prevented:3,boss_damage:30},
      {time_stamp_s:100,player_damage:1}],items:[],death_details:[]}));
  players[0].items=[{item_id:100,game_time_s:100,sold_time_s:400},{item_id:101,game_time_s:400,sold_time_s:0},{item_id:102,game_time_s:200,sold_time_s:0},{item_id:103,game_time_s:50,sold_time_s:0}];
  players[0].death_details=[{game_time_s:550,death_duration_s:100,killer_player_slot:7,time_to_kill_s:4}];
  const source=(index,targets)=>({source_details_index:index,damage_to_players:targets.map(([slot,damage])=>({target_player_slot:slot,damage}))});
  const matrix={sample_time_s:[300,600],source_details:{stat_type:[0,0,0,0,2,1,5,3,4,6],source_name:['Bullet','ability_test','Ability','upgrade_toxic','upgrade_toxic','upgrade_heal','upgrade_heal','Bullet','upgrade_toxic','Citadel_Graph_CrowdControl_Stun']},damage_dealers:[
    {dealer_player_slot:7,damage_sources:[source(0,[[1,[10,100]]]),source(1,[[1,[40]]]),source(2,[[1,[40]]]),source(7,[[1,[999]]]),source(9,[[1,[1500]]])]},
    {dealer_player_slot:1,damage_sources:[source(3,[[7,[10]],[0,[900]]]),source(4,[[7,[3]]]),source(5,[[1,[5]],[2,[8]]]),source(6,[[1,[6]]]),source(8,[[7,[400]]])]},
    {dealer_player_slot:0,damage_sources:[source(0,[[1,[500]]])]}
  ]};
  const metadata={match_info:{match_id:154230711,duration_s:600,start_time:1797254855,winning_team:1,players,damage_matrix:matrix}};
  return {metadata,references:normalizeCatalog(items,heroes,'2026-12-15T12:00:00Z')};
}
test('scoreboard contains both teams, final chronological stats, and correct winner',()=>{
  const {metadata,references}=fixture(),review=createReviewDetails(metadata,references);
  assert.equal(review.version,3);assert.equal(review.players.length,12);assert.deepEqual(review.teams.map(team=>team.players.length),[6,6]);
  assert.deepEqual(review.teams.map(team=>team.won),[false,true]);assert.equal(review.result,'Loss');
  assert.equal(review.self.heroDamage,200);assert.equal(review.teams[0].totals.heroDamage,1200);
  assert.equal(review.self.allyHealing,10);assert.equal(review.self.selfHealing,20);
});
test('damage totals use last cumulative generic samples and exclude named duplicates, mitigation, lethal damage and NPCs',()=>{
  const {metadata,references}=fixture(),review=createReviewDetails(metadata,references);
  assert.equal(review.totalDamage,140);assert.equal(review.bullet,100);assert.equal(review.ability,40);
  const enemy=review.damage.find(row=>row.slot===7);assert.equal(enemy.sources[0].name,'Example spell');assert.equal(enemy.sources[0].total,40);
});
test('item contribution separates direct damage, healing, regeneration and healing prevention',()=>{
  const {metadata,references}=fixture(),review=createReviewDetails(metadata,references);
  const toxic=review.ownPurchases.find(item=>item.id===101),heal=review.ownPurchases.find(item=>item.id===102);
  assert.equal(toxic.impact.damage,10);assert.equal(toxic.impact.healingPrevented,3);assert.equal(toxic.impact.healing,null);
  assert.equal(toxic.targets.length,1);assert.equal(toxic.targets[0].slot,7);assert.equal(toxic.targets[0].healingPrevented,3);
  assert.equal(heal.impact.healing,13);assert.equal(heal.impact.regeneration,6);assert.equal(heal.impact.damage,null);
  assert.equal(review.self.incomingControl[0].seconds,1.5);
});
test('removed components are excluded from end builds and catalog upgrade estimates use consumed components',()=>{
  const {metadata,references}=fixture(),review=createReviewDetails(metadata,references);
  assert.deepEqual(review.self.endItems.map(item=>item.id),[102,101]);
  assert.equal(review.ownPurchases.find(item=>item.id===101).upgradeEstimate,800);
  assert.equal(review.ownPurchases.length,3);assert.equal(review.timeDead,50);
});
test('missing matrix, stats, removal data and winner remain unknown',()=>{
  const {metadata,references}=fixture();delete metadata.match_info.damage_matrix;delete metadata.match_info.winning_team;
  metadata.match_info.players[0].stats=[];delete metadata.match_info.players[0].items[0].sold_time_s;
  const review=createReviewDetails(metadata,references);
  assert.equal(review.matrixAvailable,false);assert.equal(review.totalDamage,null);assert.equal(review.bullet,null);
  assert.equal(review.self.heroDamage,null);assert.equal(review.ownPurchases[0].endState,'unknown');assert.equal(review.result,'Unknown');assert.equal(review.teams[0].won,null);
});
test('catalog mechanics are plain text and retain meaningful tooltip values, not unrelated hidden defaults',()=>{
  const result=normalizeCatalog([{id:1,type:'upgrade',name:'Test',class_name:'upgrade_test',description:'<b>Safe</b> text',shop_image:'javascript:alert(1)',
    properties:{A:{label:'Healing reduction',value:'-35',postfix:'%'},Hidden:{label:'Unused',value:'999'}},
    tooltip_sections:[{section_attributes:[{important_properties:['A'],loc_string:'<p>Trigger</p>'}]}]}],[]);
  assert.equal(result.items[0].image,null);assert.equal(result.items[0].description,'Safe text Trigger');
  assert.deepEqual(result.items[0].properties,[{key:'A',label:'Healing reduction',value:'-35',unit:'%'}]);
});
test('metadata must contain the expected Warden account',()=>{
  const {metadata,references}=fixture();metadata.match_info.players[0].account_id=9;
  assert.throws(()=>createReviewDetails(metadata,references),/Warden player missing/);
});
