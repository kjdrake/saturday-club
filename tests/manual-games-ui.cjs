const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const elements=new Map(),storage=new Map(),calls=[];const el=s=>{if(!elements.has(s))elements.set(s,{innerHTML:'',textContent:'',style:{},value:'',hidden:false,disabled:false,addEventListener(type,fn){this[type]=fn},setAttribute(){},removeAttribute(){},showModal(){this.open=true},close(){this.open=false},focus(){},querySelectorAll:()=>[]});return elements.get(s)};
let handler=async()=>({ok:false,status:401,json:async()=>({error:'Sign in required'})});
const location={href:'https://4thandsoul.com/?season=2027&week=3#picks',search:'?season=2027&week=3',hash:'#picks'};
const listeners={};
const context={document:{documentElement:{dataset:{serverBacked:'true'}},querySelector:el,querySelectorAll:()=>[]},location,window:{addEventListener:(type,fn)=>listeners[type]=fn,history:{replaceState(_s,_t,path){const u=new URL(path,location.href);Object.assign(location,{href:u.href,search:u.search,hash:u.hash})}}},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},localStorage:{getItem:()=>null},AbortController,setTimeout:()=>1,clearTimeout(){},setInterval(){},URL,Blob,console,fetch:async(url,options)=>{if(url==='/api/auth/providers')return response(200,{providers:[]});calls.push({url,options});return handler(url,options)}};
const response=(status,data)=>({ok:status>=200&&status<300,status,json:async()=>JSON.parse(JSON.stringify(data))});
vm.createContext(context);vm.runInContext(fs.readFileSync('dist/app.js','utf8'),context);const run=code=>vm.runInContext(code,context);
const game={id:'g',away:'Away',home:'Home',spread:-3.5,status:'scheduled',included:true,kickoff:new Date(Date.now()+3600000).toISOString()};
let state={user:{id:'me',name:'Me',role:'member',slateEmails:true},games:[game],picks:{},standings:[],members:[],seasons:[2027],slatePublication:{revision:'R'},notificationAdmin:null};
(async()=>{
 await new Promise(setImmediate);context.crypto=require('node:crypto').webcrypto;
 const manual={...game,id:'manual',included:false,canDeleteManual:true,canEditManual:true,source:'manual'};
 state={...state,user:{...state.user,role:'admin'},games:[manual,{...manual,id:'keep'}]};
 handler=async()=>response(200,state);await run('load()');run("location.hash='#admin';render()");
 assert.match(el('#app').innerHTML,/data-delete-game="manual"/);
 assert.match(el('#app').innerHTML,/id="line" type="text" inputmode="decimal"/);
 el('#line').value='22.5';el('#toggleManualSpreadSign').click();assert.equal(el('#line').value,'-22.5');
 el('#toggleManualSpreadSign').click();assert.equal(el('#line').value,'22.5');
 el('#line').value='';el('#toggleManualSpreadSign').click();assert.equal(el('#line').value,'-');
 run("slateDraft.items.keep.included=true;deleteManualGame(games[0])");
 assert.match(el('#modalBody').innerHTML,/Delete unpublished game/);assert.equal(calls.filter(c=>c.url==='/api/admin/game/delete').length,0);
 el('#cancelDeleteGame').onclick();assert.equal(el('#modal').open,false);
 run('deleteManualGame(games[0])');handler=async()=>response(409,{error:'This game is published.'});
 await el('#confirmDeleteGame').onclick();assert.equal(el('#deleteGameError').hidden,false);assert.equal(run('games.length'),2);
 state.games=state.games.filter(g=>g.id!=='manual');calls.length=0;handler=async url=>response(200,url==='/api/admin/game/delete'?{ok:true}:state);
 await el('#confirmDeleteGame').onclick();
 assert.deepEqual(JSON.parse(calls[0].options.body),{season:2027,week:3,id:'manual'});
 assert.equal(run('games.some(g=>g.id==="manual")'),false);assert.equal(run('slateDraft.items.keep.included'),true);
 assert.equal(el('#modal').open,false);
 assert.equal(run("canDeleteManualGame({included:true,canDeleteManual:true})"),false);
 assert.equal(run("canDeleteManualGame({included:false,hasPicks:true,canDeleteManual:true})"),false);
 // Add a game with a phone-entered negative line.
 el('#away').value='Auburn';el('#home').value='Thompson';el('#line').value='22.5';el('#toggleManualSpreadSign').click();el('#kickoff').value='2099-12-04T19:00';
 calls.length=0;await el('#addGame').click();const add=calls.find(c=>c.url==='/api/admin/game');assert(add);assert.equal(JSON.parse(add.options.body).game.spread,-22.5);

 run('editManualGame(games[0])');assert.match(el('#modalBody').innerHTML,/Edit game details/);
 el('#editManualKickoff').value=run('localKickoffValue(games[0].kickoff)');
 el('#editManualAwayConference').value='AHSAA 6A';el('#editManualHomeConference').value='AHSAA 6A';el('#editManualVenue').value='Protective Stadium';el('#editManualVenueLocation').value='Birmingham, AL';
 calls.length=0;handler=async(url,options)=>{
  if(url==='/api/admin/game/update'){
   const body=JSON.parse(options.body);state.games=state.games.map(g=>g.id===body.id?{...g,awayConference:body.awayConference,homeConference:body.homeConference,venue:body.venue,venueLocation:body.venueLocation}:g);return response(200,{ok:true});
  }
  return response(200,state);
 };
 await el('#manualDetailsForm').submit({preventDefault(){}});
 const update=calls.find(c=>c.url==='/api/admin/game/update');assert(update);const body=JSON.parse(update.options.body);
 assert.equal(body.id,'keep');assert.equal(body.awayConference,'AHSAA 6A');assert.equal(body.venue,'Protective Stadium');assert.equal(body.expected.venue,'');
 assert.equal(run('slateDraft.items.keep.included'),true);assert.equal(el('#modal').open,false);
 assert.match(run('gameCard(games[0])'),/AHSAA 6A/);assert.match(run('gameCard(games[0])'),/Protective Stadium/);
 run("games[0].included=true;editManualGame(games[0])");
 el('#editManualKickoff').value='2099-12-04T19:00:00';el('#confirmManualKickoff').checked=false;
 await el('#manualDetailsForm').submit({preventDefault(){}});assert.match(el('#manualDetailsError').textContent,/Confirm/);
 el('#confirmManualKickoff').checked=true;handler=async()=>response(409,{error:'Game details changed.'});
 await el('#manualDetailsForm').submit({preventDefault(){}});assert.match(el('#manualDetailsError').textContent,/Game details changed/);
 run("games[0].status='live';editManualGame(games[0])");assert.match(el('#modalBody').innerHTML,/disabled/);assert.match(el('#modalBody').innerHTML,/League\/conference labels and location can still be corrected/);
 assert.equal(run('canEditManualGame({})'),false);

 console.log('Manual game deletion confirmation/rejection/draft preservation and phone negative spreads passed');
})().catch(error=>{console.error(error);process.exitCode=1});
