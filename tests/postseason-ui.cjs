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
 await new Promise(setImmediate);
 location.href='https://4thandsoul.com/?season=2026&week=19#picks';location.search='?season=2026&week=19';
 assert.equal(run('readWeekLink()'),true);assert.equal(run('week'),19);assert.equal(run('periodLabel()'),'Bowls & Playoff');
 state={...state,seasons:[2026],user:{...state.user,role:'admin'},games:[]};handler=async()=>response(200,state);await run('load()');
 assert.match(el('#app').innerHTML,/Bowls &amp; Playoff|Bowls & Playoff/);assert(!el('#app').innerHTML.includes('Week 19'));
 el('#weekPicker').click();assert.match(el('#modalBody').innerHTML,/data-week="19"/);assert.match(el('#modalBody').innerHTML,/Bowls & Playoff/);assert.match(el('#modalBody').innerHTML,/Week 18/);
 run("location.hash='#admin';render()");assert(!el('#app').innerHTML.includes('Week 19'));
 calls.length=0;await el('#sync').click({target:el('#sync')});assert.equal(JSON.parse(calls.find(call=>call.url==='/api/admin/sync').options.body).week,19);
 run("location.hash='#standings';render()");assert.match(el('#app').innerHTML,/Bowls &amp; Playoff standings/);assert(!el('#app').innerHTML.includes('Week 19'));
 assert.equal(run("calendarPeriod(new Date('2027-01-10T18:00:00Z')).season"),2026);assert.equal(run("calendarPeriod(new Date('2026-12-15T18:00:00Z')).week"),19);
 assert.equal(run("periodLabel(12)"),'Week 12');
 for(const [kind,value] of [['bowl',1.5],['cfp',2],['semifinal',2.5],['championship',3]]){
   context.testGame={...game,postseasonRound:kind,status:'final',homeScore:28,awayScore:21};
   assert.match(run("gradeLabel(testGame,'home')"),new RegExp('Covered · \\+'+value));
   assert.match(run("livePickLabel(testGame,'home')"),new RegExp('Covering now · \\+'+value));
   assert.match(run('gameCard(testGame)'),new RegExp(value+' pts'));
 }
 state={...state,championship:{game:{...game,id:'champ'},locked:false,prediction:null}};
 await run('load()');run("location.hash='#picks';render()");
 assert.match(el('#app').innerHTML,/National championship tiebreaker/);
 el('#championshipPrediction').click();
 assert.match(el('#modalBody').innerHTML,/Championship score prediction/);
 el('#championshipaway').value='21';el('#championshiphome').value='28';
 handler=async(url,options)=>{
   if(url==='/api/championship-prediction'){
     const data=JSON.parse(options.body);assert.deepEqual(data,{season:2026,week:19,gameId:'champ',awayScore:21,homeScore:28});
     state.championship.prediction={awayScore:21,homeScore:28};return response(200,{ok:true});
   }
   return response(200,state);
 };
 await el('#championshipForm').onsubmit({preventDefault(){}});
 assert.match(el('#app').innerHTML,/Your saved score: Away 21 – Home 28/);
 assert.equal(el('#modal').open,false);
 el('#championshipPrediction').click();handler=async()=>response(409,{error:'Championship predictions lock at kickoff.'});
 await el('#championshipForm').onsubmit({preventDefault(){}});
 assert.match(el('#championshipError').textContent,/lock at kickoff/);assert.equal(el('#saveChampionship').disabled,false);
 state.championship.locked=true;handler=async()=>response(200,state);await run('load()');
 assert.match(el('#app').innerHTML,/Prediction locked/);assert(!el('#app').innerHTML.includes('id="championshipPrediction"'));
 assert.match(run("tiebreakLabel({tiebreakError:0})"),/score error: 0/);
 assert.match(run("tiebreakLabel({tiebreakError:null})"),/No prediction/);
 console.log('Postseason selection, links, labels, sync request and calendar fallback passed');
})().catch(error=>{console.error(error);process.exitCode=1});
