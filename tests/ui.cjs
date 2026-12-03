// Exercise actual render and action handlers without requiring a browser.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const elements=new Map();const el=s=>{if(!elements.has(s))elements.set(s,{innerHTML:'',textContent:'',style:{},value:'2026 season',addEventListener(type,fn){this[type]=fn},showModal(){this.open=true},close(){this.open=false}});return elements.get(s)};
const store=new Map();const context={document:{querySelector:el,querySelectorAll:()=>[],createElement:()=>({click(){}})},localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},location:{hash:''},window:{},setTimeout:()=>1,clearTimeout(){},setInterval(){},fetch:async()=>{throw Error('Static demo')},URL,Blob,crypto:require('node:crypto').webcrypto,console};
vm.createContext(context);vm.runInContext(fs.readFileSync('dist/teams.js','utf8'),context);vm.runInContext(fs.readFileSync('dist/app.js','utf8'),context);
const run=s=>vm.runInContext(s,context);
assert(el('#app').innerHTML.includes('Every pick. Every Saturday.'));
run("picks['1']='away';render()");assert(el('#app').innerHTML.includes('Unsaved selection'));assert(el('#app').innerHTML.includes('data-pick="1:away"'));
el('#savePicks').click();assert.equal(JSON.parse(store.get('sc-picks'))['1'],'away');
for(const [hash,text] of [['scores','Saturday, in motion.'],['standings','The bragging rights board.'],['history','Seasons end. Stories don’t.'],['admin','Behind the Saturday magic.']]){context.location.hash="#"+hash;run('render()');assert(el('#app').innerHTML.includes(text))}

const originalGames=run('games');
run(`games=[
 {...games[0],id:'late',kickoff:'2099-12-05T20:00:00Z'},
 {...games[0],id:'early',kickoff:'2099-12-04T17:00:00Z'},
 {...games[0],id:'middle',kickoff:'2099-12-05T12:00:00-06:00'},
 {...games[0],id:'hidden',included:false,kickoff:'2099-12-01T17:00:00Z'}
];location.hash='#picks';tab='all';render()`);
const renderedIds=()=>[...el('#app').innerHTML.matchAll(/data-game-id="([^"]+)"/g)].map(match=>match[1]);
assert.deepEqual(renderedIds(),['early','middle','late']);
assert.deepEqual(JSON.parse(run('JSON.stringify(games.map(g=>g.id))')),['late','early','middle','hidden'],'Rendering must not reorder source games');
run("picks.early='home';tab='open';render()");assert.deepEqual(renderedIds(),['middle','late']);
run("games.push({...games[0],id:'unknown',kickoff:null});games.unshift({...games[0],id:'invalid',kickoff:'unknown'})");
assert.deepEqual(JSON.parse(run('JSON.stringify(weeklyPickGames().map(g=>g.id))')),['early','middle','late','invalid','unknown']);
context.originalGames=originalGames;run("games=originalGames;delete picks.early;tab='all'");
console.log('Weekly picks render by kickoff across dates and time zones; filters preserve order and unknown times come last.');

run('demo=false;user=null;render()');assert(el('#app').innerHTML.includes('Sign in / Join the league'));
console.log('UI render, pick save, navigation, and sign-in checks passed.');

assert(run("teamBadge({awayId:251,away:'Texas'},'away')").includes('assets/team-logos/251.png'));
assert(run("teamBadge({away:'Texas A&M'},'away')").includes('assets/team-logos/245.png'));
assert(run("teamBadge({away:'Unknown College'},'away')").includes('logo-missing'));
assert(!run("teamBadge({away:'Unknown College'},'away')").includes('undefined.png'));
console.log('Team logos resolve feed IDs, manual school names, and missing-team fallbacks.');
