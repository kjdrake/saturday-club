const $=s=>document.querySelector(s), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
document.addEventListener?.('error',event=>{if(event.target?.matches?.('.team-logo')){event.target.parentElement.classList.add('logo-missing');event.target.remove()}},true);
const seedGames=[
{id:'1',away:'Texas',home:'Georgia',awayAbbr:'TEX',homeAbbr:'UGA',awayId:251,homeId:61,awayRank:3,homeRank:5,awayRecord:'8–1',homeRecord:'8–1',spread:-3.5,kickoff:'2026-11-14T20:30:00Z',status:'scheduled',network:'ABC',included:true},
{id:'2',away:'Alabama',home:'Oklahoma',awayAbbr:'ALA',homeAbbr:'OU',awayId:333,homeId:201,awayRank:8,homeRank:12,awayRecord:'7–2',homeRecord:'7–2',spread:6.5,kickoff:'2026-11-14T20:30:00Z',status:'scheduled',network:'ESPN',included:true},
{id:'3',away:'Oregon',home:'Wisconsin',awayAbbr:'ORE',homeAbbr:'WIS',awayId:2483,homeId:275,awayRank:1,homeRank:null,awayRecord:'9–0',homeRecord:'5–4',spread:14.5,kickoff:'2026-11-15T00:30:00Z',status:'scheduled',network:'NBC',included:true},
{id:'4',away:'Tennessee',home:'Arkansas',awayAbbr:'TENN',homeAbbr:'ARK',awayId:2633,homeId:8,awayRank:7,homeRank:null,awayRecord:'7–2',homeRecord:'5–4',spread:7.5,kickoff:'2026-11-14T17:00:00Z',status:'scheduled',network:'ESPN',included:true},
{id:'5',away:'Michigan',home:'Ohio State',awayAbbr:'MICH',homeAbbr:'OSU',awayId:130,homeId:194,awayRank:18,homeRank:2,awayRecord:'6–3',homeRecord:'8–1',spread:-10.5,kickoff:'2026-11-14T17:00:00Z',status:'live',period:'Q3 · 08:42',awayScore:14,homeScore:21,network:'FOX',included:true},
{id:'6',away:'LSU',home:'Florida',awayAbbr:'LSU',homeAbbr:'FLA',awayId:99,homeId:57,awayRank:16,homeRank:null,awayRecord:'6–3',homeRecord:'5–4',spread:4.5,kickoff:'2026-11-14T17:00:00Z',status:'final',awayScore:24,homeScore:27,network:'ABC',included:true}];
const names=[['jd','Jamie Davis','JD'],['mc','Matt Carter','MC'],['sw','Sarah Wilson','SW'],['aj','Alex Johnson','AJ'],['er','Emma Reed','ER'],['cb','Chris Brooks','CB']];
const serverBacked=document.documentElement?.dataset?.serverBacked==='true';
let demo=!serverBacked, user=serverBacked?null:{id:'jd',name:'Jamie Davis',role:'admin'},games=serverBacked?[]:JSON.parse(localStorage.getItem('sc-games')||'null')||seedGames,picks=serverBacked?{}:JSON.parse(localStorage.getItem('sc-picks')||'{}'),saved={...picks},members=serverBacked?[]:JSON.parse(localStorage.getItem('sc-members')||'null')||names.map(([id,name,initials])=>({id,name,initials,active:true,role:id==='jd'?'admin':'member'})),tab='all',season=2026,week=12,view='picks',standings=[],lastSync=null,allSeasons=[2026,2025,2024];
let pendingInviteCode='',passwordResetToken='',lockedPicks={},slatePublication=null,notificationAdmin=null,notifyOnPublish=true,sendingSlateEmails=false,savingPicks=false,lastPicksSaved=null,pickSaveError='';
let pickSubmissions=null,submissionFilter='all';
const openLeaguePickIds=new Set();
document.addEventListener?.('toggle',event=>{const panel=event.target;if(panel.matches?.('details.league-picks')){if(panel.open)openLeaguePickIds.add(panel.dataset.leaguePicks);else openLeaguePickIds.delete(panel.dataset.leaguePicks)}},true);
let championship=null;
let weeklyStandings=[],weeklyLiveBoard={rows:[]};
let liveBoard={rows:[],activeGames:0,updatedAt:null,stale:false};
let leaderboardMode='live',changedStandingIds=new Set(),changedScoreIds=new Set(),changedPlayIds=new Set();
const scoringEvents=new Map(),SCORING_NOTICE_MS=30000;let scoringNoticeTimer;
let stateRequestId=0,stateInFlight=false,pendingMutations=0,loadedPeriod=null,refreshFailed=false;
function mergeDraftPicks(local,baseline,server,receivedGames){
  const byId=new Map(receivedGames.map(game=>[game.id,game])),merged={};
  for(const id of new Set([...Object.keys(local),...Object.keys(server)])){
    const game=byId.get(id);
    const side=!game||!game.included||locked(game)||local[id]===baseline[id]?server[id]:local[id];
    if(side)merged[id]=side;
  }
  return merged;
}
function clearScoringEvents(){scoringEvents.clear();clearTimeout(scoringNoticeTimer);const announcements=$('#scoreAnnouncements');if(announcements)announcements.textContent=''}
function activeScoringEvent(id){const event=scoringEvents.get(id);return event&&event.expiresAt>Date.now()?event:null}
function expireScoringEvents(){
  for(const[id,event]of scoringEvents)if(event.expiresAt<=Date.now())scoringEvents.delete(id);
  document.querySelectorAll('[data-score-event]').forEach(element=>{
    if(!activeScoringEvent(element.dataset.scoreEvent)){
      const card=element.closest('.game');element.remove();card?.classList.remove('has-score-event','scoring-flash');
      card?.querySelectorAll('.team-just-scored').forEach(team=>team.classList.remove('team-just-scored'));
    }
  });
  scheduleScoringExpiry();
}
function scheduleScoringExpiry(){
  clearTimeout(scoringNoticeTimer);if(!scoringEvents.size)return;
  const next=Math.min(...[...scoringEvents.values()].map(event=>event.expiresAt));
  scoringNoticeTimer=setTimeout(expireScoringEvents,Math.max(0,next-Date.now())+25);
}
function markScoringEvents(previousGames,nextGames){
  const announcements=[],now=Date.now();
  for(const[id,event]of scoringEvents)if(event.expiresAt<=now||!nextGames.some(game=>game.id===id))scoringEvents.delete(id);
  for(const game of nextGames){
    const old=previousGames.get(game.id);
    if(!old||!['live','scheduled'].includes(old.status)||!['live','final'].includes(game.status))continue;
    if(game.status==='final'&&old.status!=='live')continue;
    const known=['away','home'].every(side=>Number.isInteger(old[side+'Score'])&&Number.isInteger(game[side+'Score']));
    const deltas=Object.fromEntries(['away','home'].map(side=>[side,known?game[side+'Score']-old[side+'Score']:0]));
    const changed=known&&Object.values(deltas).some(delta=>delta!==0);
    const newPlay=game.lastPlayScoring===true&&game.lastPlay&&((game.lastPlayId&&game.lastPlayId!==old.lastPlayId)||game.lastPlay!==old.lastPlay);
    if(!changed&&!newPlay)continue;
    const correction=changed&&Object.values(deltas).some(delta=>delta<0);
    const kind=correction?'correction':changed?'score':'play';
    const summary=changed?['away','home'].filter(side=>deltas[side]!==0).map(side=>`${game[side]} ${signed(deltas[side])}`).join(' · '):game.lastPlay;
    const label=correction?'Score correction':changed?'Score update':'Scoring play';
    scoringEvents.set(game.id,{kind,deltas,summary,label,receivedAt:now,expiresAt:now+SCORING_NOTICE_MS});
    announcements.push(`${game.away} at ${game.home}. ${label}: ${summary}. Score ${game.awayScore??'unavailable'} to ${game.homeScore??'unavailable'}.`);
  }
  if(announcements.length){const region=$('#scoreAnnouncements');if(region)region.textContent=announcements.join(' ')}
  scheduleScoringExpiry();
}
function scoringNotice(game){
  const event=activeScoringEvent(game.id);if(!event)return '';
  return `<div class="scoring-notice ${event.kind==='correction'?'score-correction':''}" data-score-event="${esc(game.id)}"><span class="scoring-notice-icon" aria-hidden="true">${event.kind==='correction'?'↺':'↑'}</span><div><strong>${esc(event.label)}</strong><span>${esc(event.summary)}</span></div><small>Received ${esc(new Date(event.receivedAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'}))}</small></div>`;
}
function markLiveChanges(nextBoard,nextGames){
  const previous=new Map(liveBoard.rows.map(row=>[row.id,row]));
  changedStandingIds=new Set(nextBoard.rows.filter(row=>previous.has(row.id)&&(previous.get(row.id).projectedPoints!==row.projectedPoints||previous.get(row.id).rank!==row.rank)).map(row=>row.id));
  const previousGames=new Map(games.map(game=>[game.id,game]));
  markScoringEvents(previousGames,nextGames);
  changedPlayIds=new Set(nextGames.filter(game=>{const old=previousGames.get(game.id);return old&&['possessionId','downDistance','fieldPosition','lastPlayId','lastPlay'].some(key=>old[key]!==game[key])}).map(game=>game.id));
  changedScoreIds=new Set(nextGames.filter(game=>{const old=previousGames.get(game.id);return old&&(old.homeScore!==game.homeScore||old.awayScore!==game.awayScore||old.status!==game.status)}).map(game=>game.id));
}
function liveStatus(){
  if(demo)return 'Sample league · Scores and projections are examples';
  const time=liveBoard.updatedAt?new Date(liveBoard.updatedAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'}):null;
  if(refreshFailed)return 'Connection interrupted · Showing the last received scores';
  if(liveBoard.activeGames&&liveBoard.manualGames===liveBoard.activeGames&&!liveBoard.incompleteGames)return `${liveBoard.activeGames} game${liveBoard.activeGames===1?'':'s'} live · Manual updates${time?' · Last update '+time:''}`;
  if(!liveBoard.activeGames)return 'No games in progress · Final season points';
  if(liveBoard.incompleteGames)return 'Some live scores unavailable · Projections incomplete';
  if(liveBoard.stale)return `Feed delayed${time?' · Last successful check '+time:' · Waiting for a score update'}`;
  return `${liveBoard.activeGames} game${liveBoard.activeGames===1?'':'s'} live${liveBoard.manualGames?' · '+liveBoard.manualGames+' manually updated':''}${time?' · Feed checked '+time:''}`;
}
function movementLabel(row){
  if(leaderboardMode!=='live'||!row.movement)return '<span class="rank-steady" aria-label="No change from final rank">—</span>';
  return `<span class="rank-movement ${row.movement>0?'up':'down'}" aria-label="${row.movement>0?'Up':'Down'} ${Math.abs(row.movement)} from final rank">${row.movement>0?'↑':'↓'}${Math.abs(row.movement)}</span>`;
}
function leaderboardRailContent(){return `<div class="rail-title"><h2>${leaderboardMode==='live'?'Live leaderboard':'Final leaderboard'}</h2><a href="#standings">View all ↗</a></div><div class="live-feed-status ${liveBoard.stale||refreshFailed?'delayed':''}" data-live-status>${esc(liveStatus())}</div>${leaders()}<div class="rail-foot">${leaderboardMode==='live'?'Final points + how locked picks are doing now. Projections can change until the final whistle.':'Only completed games count toward final points.'}</div>`}
function winPercentage(row){
  const decided=(row.wins||0)+(row.losses||0);
  return decided?(100*(row.wins||0)/decided).toFixed(1)+'%':'—';
}
function weeklyRankRows(){
  if(demo)return members.filter(member=>member.active).map(member=>{
    const row={...member,wins:0,losses:0,pushes:0,points:0};
    if(member.id===user?.id)for(const game of activeGames()){
      const side=saved[game.id];if(!side||game.status!=='final'||game.spread==null||game.homeScore==null||game.awayScore==null)continue;
      const margin=game.homeScore+game.spread-game.awayScore,score=margin===0?0.5:((side==='home'?margin:-margin)>0?1:0);
      row.points+=score;row[score===1?'wins':score===0.5?'pushes':'losses']++;
    }
    return row;
  }).sort((a,b)=>b.points-a.points);
  return leaderboardMode==='live'&&weeklyLiveBoard.rows.length?weeklyLiveBoard.rows.map(row=>({...row,finalPoints:row.points,points:row.projectedPoints})):weeklyStandings;
}
function standingsMobileCards(rows,label){
  const live=leaderboardMode==='live';
  return `<ol class="standings-mobile-list" aria-label="${esc(label)}">${rows.map(row=>{
    const rank=row.rank||rows.findIndex(other=>other.points===row.points)+1;
    return `<li class="standings-mobile-row ${row.id===user?.id?'me ':''}${changedStandingIds.has(row.id)?'standing-changed':''}" data-standing-id="${esc(row.id)}"><div class="standings-mobile-rank"><span class="sr-only">Rank </span>${rank}${movementLabel(row)}</div><div class="standings-mobile-person"><div class="standings-mobile-name">${esc(row.name)}${tiebreakLabel(row)}${row.id===user?.id?'<span class="you-tag">YOU</span>':''}</div><div class="standings-mobile-stats"><span><span class="standings-stat-label">W–L–P</span><b>${row.wins||0}–${row.losses||0}–${row.pushes||0}</b></span><span><span class="standings-stat-label">Win %</span><b>${winPercentage(row)}</b></span></div>${live&&row.livePicks?`<div class="standings-mobile-activity">${row.livePicks} live · ${row.liveWins||0} covering</div>`:''}</div><div class="standings-mobile-points"><span class="standings-stat-label">${live?'Projected':'Points'}</span><strong>${row.points}</strong>${live?`<small>${row.finalPoints??row.points} final · ${row.livePoints?'+':''}${row.livePoints||0} live</small>`:''}</div></li>`;
  }).join('')||'<li class="standings-mobile-empty">No league members yet.</li>'}</ol>`;
}
function standingsTable(rows,label){
  const live=leaderboardMode==='live';
  return `<section class="standings-period"><div class="standings-period-heading"><h2>${esc(label)}</h2><span>${live?'Live projections':'Final results'}</span></div>${standingsMobileCards(rows,label)}<div class="leaderboard-table-wrap"><table class="live-standings-table"><caption class="sr-only">${esc(label)} · ${live?'Live projections':'Final results'}</caption><thead><tr><th>Rank</th><th>Member</th><th>W–L–P</th><th>Win %</th>${live?'<th>Final pts</th><th>Live pts</th><th>Projected</th>':'<th>Points</th>'}</tr></thead><tbody>${rows.map(row=>`<tr data-standing-id="${esc(row.id)}" class="${row.id===user?.id?'me ':''}${changedStandingIds.has(row.id)?'standing-changed':''}"><td><strong>${row.rank||rows.findIndex(other=>other.points===row.points)+1}</strong>${movementLabel(row)}</td><td><div class="standing-member"><span class="avatar">${esc(initials(row.name))}</span><span>${esc(row.name)}${tiebreakLabel(row)}${row.id===user?.id?' <span class="you-tag">YOU</span>':''}${live?`<small>${row.livePicks||0} live picks · ${row.liveWins||0} covering</small>`:''}</span></div></td><td>${row.wins||0}–${row.losses||0}–${row.pushes||0}</td><td>${winPercentage(row)}</td>${live?`<td>${row.finalPoints??row.points}</td><td class="live-points">${row.livePoints?'+':''}${row.livePoints||0}</td><td class="projected-points"><b>${row.points}</b></td>`:`<td><b>${row.points}</b></td>`}</tr>`).join('')||`<tr><td colspan="${live?7:5}">No league members yet.</td></tr>`}</tbody></table></div></section>`;
}
function standingsPanel(){
  const live=leaderboardMode==='live';
  return `<div class="sectionbar standings-controls"><h2>${season} standings</h2><div class="tabs" aria-label="Standings view"><button id="showLiveStandings" data-leader-mode="live" class="${live?'active':''}">Live projections</button><button id="showFinalStandings" data-leader-mode="final" class="${!live?'active':''}">Final results</button></div></div><section class="live-board-note"><div class="live-feed-status ${liveBoard.stale||refreshFailed?'delayed':''}" data-live-status>${esc(liveStatus())}</div><p>${live?'If every in-progress game ended at its current score, these would be the standings. Only saved picks on started games affect projections.':'These standings include completed games only. Switch to live projections to follow the race during play.'}</p></section>${championshipPanel()}${standingsTable(weeklyRankRows(),`${periodLabel(week)} standings`)}${standingsTable(rankRows(),`${season} overall season standings`)}<p class="demo-note">W–L–P and Win % use final results only. Win % = wins ÷ (wins + losses); pushes, skipped, void and unfinished games are excluded. A dash means no decided picks. Rankings use points. After the championship finishes, tied postseason and overall points use the lowest championship score error (both teams’ absolute errors added together); equal errors share a rank. Missing predictions lose to saved predictions among tied points. Pushes earn 0.5 points. Live points remain projections until games finish. Scores are checked about every 15 seconds; standings refresh every 5 seconds.</p>`;
}
function standingsCsv(){
  const live=leaderboardMode==='live';
  const header=live?'Scope,Season,Week,Rank,Name,Wins,Losses,Pushes,Win %,Final points,Live points,Projected points,Championship score error':'Scope,Season,Week,Rank,Name,Wins,Losses,Pushes,Win %,Final points,Championship score error';
  return [header,...[[week===19?'Bowls & Playoff':'Week',weeklyRankRows()],['Overall',rankRows()]].flatMap(([scope,rows])=>rows.map(row=>{
    const safeName=/^[=+@\-\t\r\n]/.test(row.name.trimStart())?"'"+row.name:row.name;
    const name='"'+safeName.replace(/"/g,'""')+'"',rank=row.rank||rows.findIndex(other=>other.points===row.points)+1;
    const base=`${scope},${season},${scope!=='Overall'?week:''},${rank},${name},${row.wins||0},${row.losses||0},${row.pushes||0},${winPercentage(row)==='—'?'':winPercentage(row)}`;
    return live?`${base},${row.finalPoints??row.points},${row.livePoints||0},${row.points},${row.tiebreakError??''}`:`${base},${row.points},${row.tiebreakError??''}`;
  }))].join('\n');
}
function liveGamesPanel(){const liveGames=activeGames().filter(game=>game.status==='live');return liveGames.length?`<section class="standings-live-games"><div class="sectionbar"><h2>Games moving the board</h2><a href="#scores">Full scoreboard ↗</a></div><p class="sub">Live games in ${periodLabel(week)} of your published slate.</p><div class="watch-game-grid">${liveGames.map(game=>gameCard(game,true)).join('')}</div></section>`:''}
function refreshLiveRegions(){
  document.querySelectorAll('[data-manual-live]').forEach(button=>{button.disabled=!canUpdateManualGame(games.find(game=>game.id===button.dataset.manualLive))});
  refreshSlateEmailStatus();
  const submissions=$('#weeklyPickStatus');if(submissions)submissions.innerHTML=weeklyPickStatusContent();
  const rail=document.querySelector('#liveLeaderboardRail');if(rail)rail.innerHTML=leaderboardRailContent();
  document.querySelectorAll('[data-live-status]').forEach(element=>element.textContent=liveStatus());
}
async function refreshLive(){
  if(demo||(!user&&!refreshFailed)||stateInFlight||pendingMutations||document.visibilityState==='hidden')return;
  await load({background:true});
}
function toast(t){$('#toast').textContent=t;$('#toast').style.display='block';clearTimeout(window.tt);window.tt=setTimeout(()=>$('#toast').style.display='none',3500)}
function modal(html){$('#modalBody').innerHTML=html;$('#modal').showModal()}$('#closeModal').onclick=()=>$('#modal').close();
async function api(path,body,{timeoutMs=45000}={}){
  if(body){pendingMutations++;stateRequestId++}
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),timeoutMs);
  try{
    let r;
    try{r=await fetch('/api/'+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:controller.signal})}
    catch(e){if(e.name==='AbortError')throw Error('The request timed out. Please try again.');throw Error('Could not reach the server. Check your connection and try again.')}
    let d;
    try{d=await r.json()}catch(e){if(e.name==='AbortError')throw Error('The request timed out. Please try again.');throw Error('The server returned an unexpected response. Please try again.')}
    if(!r.ok){const e=Error(d.error||'Request failed. Please try again.');e.status=r.status;throw e}
    return d;
  }finally{clearTimeout(timeout);if(body){pendingMutations--;stateRequestId++;stateInFlight=false}}
}
async function load({requireUser=false,background=false}={}){
  if(background&&(stateInFlight||pendingMutations))return;
  const requestId=++stateRequestId,period=`${season}:${week}`;let lockedDraftChanges=0;stateInFlight=true;
  try{
    const d=await api(`state?season=${season}&week=${week}`,undefined,{timeoutMs:requireUser?15000:20000});
    if(requestId!==stateRequestId||period!==`${season}:${week}`)return;
    if(requireUser&&!d.user)throw Error('Your sign-in could not be confirmed. Please allow cookies for this site and try again.');
    const nextBoard=d.liveStandings||{rows:[],activeGames:0,updatedAt:null,stale:false};
    const sameLeagueState=loadedPeriod===period&&user?.id===d.user?.id;
    if(sameLeagueState)markLiveChanges(nextBoard,d.games);else{clearScoringEvents();openLeaguePickIds.clear();changedStandingIds=new Set();changedScoreIds=new Set();changedPlayIds=new Set()}
    if(loadedPeriod===period&&user?.id===d.user?.id)lockedDraftChanges=d.games.filter(game=>locked(game)&&picks[game.id]!==saved[game.id]&&picks[game.id]!==d.picks[game.id]).length;
    const nextPicks=loadedPeriod===period&&user?.id===d.user?.id?mergeDraftPicks(picks,saved,d.picks,d.games):d.picks;
    demo=false;user=d.user;championship=d.championship||null;games=d.games;lockedPicks=d.lockedPicks||{};slatePublication=d.slatePublication||null;notificationAdmin=d.notificationAdmin||null;pickSubmissions=d.pickSubmissions||null;picks=nextPicks;saved={...d.picks};members=d.members||[];standings=d.standings;weeklyStandings=d.weeklyStandings||[];weeklyLiveBoard=d.weeklyLiveStandings||{rows:[]};liveBoard=nextBoard;lastSync=d.lastSync;loadedPeriod=period;refreshFailed=false;rememberWeekLink();
    allSeasons=[...new Set([season,new Date().getFullYear(),...(d.seasons||[])])].sort((a,b)=>b-a);$('#season').innerHTML=allSeasons.map(y=>`<option ${y===season?'selected':''}>${y} season</option>`).join('');
    $('#connection').textContent=liveBoard.activeGames?(liveBoard.incompleteGames?'● SCORES PENDING':liveBoard.stale?'● FEED DELAYED':'● LIVE UPDATES'):'● CONNECTED';$('#connection').style.color='var(--status-connected, #50815b)';
    $('#profileName').innerHTML=user?`${esc(user.name)}<small>${user.role==='admin'?'League commissioner':'League member'}</small>`:'Sign in<small>Join your friends</small>';document.querySelector('.profile .avatar').textContent=user?initials(user.name):'→';
  }catch(error){
    if(requestId!==stateRequestId)return;
    if(requireUser){if(error.status===401)throw Error('Your sign-in could not be confirmed. Please allow cookies for this site and try again.');throw error}
    if(error.status===401){clearScoringEvents();openLeaguePickIds.clear();lockedPicks={};slatePublication=null;notificationAdmin=null;pickSubmissions=null;demo=false;user=null;championship=null;games=[];picks={};saved={};members=[];standings=[];weeklyStandings=[];weeklyLiveBoard={rows:[]};liveBoard={rows:[],activeGames:0,updatedAt:null,stale:false};loadedPeriod=null;refreshFailed=false;$('#connection').textContent='● SIGN IN TO PLAY';$('#profileName').innerHTML='Sign in<small>Join your friends</small>'}
    else if(!demo){refreshFailed=true;changedStandingIds=new Set();changedScoreIds=new Set();changedPlayIds=new Set();$('#connection').textContent='● RECONNECTING';if(!background)toast('Could not refresh. Showing last received data.')}
  }finally{if(requestId===stateRequestId)stateInFlight=false}
  if(background&&view==='admin'){refreshLiveRegions();return}
  render();
  if(lockedDraftChanges)toast('A game locked before your unsaved change could be submitted. Its saved pick is shown.');
}

function initials(n){return n.split(' ').map(x=>x[0]).slice(0,2).join('')}
function activeGames(){return games.filter(g=>g.included)}
function weeklyPickGames(){
  const kickoffTime=game=>{const value=Date.parse(game.kickoff);return Number.isFinite(value)?value:Infinity};
  return activeGames().sort((a,b)=>{const first=kickoffTime(a),second=kickoffTime(b);return first===second?0:first-second});
}
function count(){return activeGames().filter(g=>picks[g.id]).length}
function locked(g){return g.status!=='scheduled'||(!demo&&Date.now()>=new Date(g.kickoff).getTime())||(!demo&&new Date(g.kickoff).getFullYear()<new Date().getFullYear())}
function signed(n){return n>0?'+'+n:String(n)}
function heading(title,desc,action=''){return `<div class="heading"><div><div class="eyebrow">COLLEGE FOOTBALL · ${season} SEASON</div><h1>${title}</h1><p class="sub">${desc}</p></div>${action}</div>`}
function rankRows(){if(!demo){if(leaderboardMode==='live'&&liveBoard.rows.length)return liveBoard.rows.map(row=>({...row,finalPoints:row.points,points:row.projectedPoints}));return standings;}return members.filter(m=>m.active).map((m,i)=>({...m,wins:[48,52,50,46,44,42][i]||0,losses:[24,20,22,26,28,30][i]||0,pushes:0,points:[48,52,50,46,44,42][i]||0})).sort((a,b)=>b.points-a.points)}
function leaders(){return rankRows().slice(0,5).map((row,index)=>`<div class="leader ${changedStandingIds.has(row.id)?'standing-changed':''}" data-standing-id="${esc(row.id)}"><span class="rank">${row.rank||rankRows().findIndex(other=>other.points===row.points)+1}${movementLabel(row)}</span><span class="avatar" style="background:${['#eae7da','#e2e9df','#eadfd5','#e5e6eb','#e8e3dc'][index]}">${esc(initials(row.name))}</span><span class="person">${esc(row.name)}${row.id===user?.id?'<span class="you-tag">YOU</span>':''}<small>${leaderboardMode==='live'&&row.livePicks?`${row.liveWins} covering · ${row.livePushes} pushing`:`${row.wins}–${row.losses}–${row.pushes} final record`}</small></span><strong>${row.points}${leaderboardMode==='live'&&row.livePoints?`<small>+${row.livePoints} live</small>`:''}</strong></div>`).join('')||'<p class="sub">No graded picks yet.</p>'}

function rail(){return `<div class="rail"><section class="rail-card" id="liveLeaderboardRail">${leaderboardRailContent()}</section><section class="rail-card"><div class="rail-title"><h2>How we play</h2><span>⚑</span></div><div class="rule-line"><span>Cover the spread</span><b>+1 point (regular)</b></div><div class="rule-line"><span>Bowl / CFP</span><b>+1.5 / +2 points</b></div><div class="rule-line"><span>Semifinal / Championship</span><b>+2.5 / +3 points</b></div><div class="rule-line"><span>Push (a tie)</span><b>+0.5 points</b></div><div class="rule-line"><span>Miss or no pick</span><b>0 points</b></div><div class="rail-foot">Picks lock at each game’s kickoff.<br>Published lines stay fixed unless corrected before kickoff.<br>Play any number of games; skipped games earn 0.</div></section><section class="note-card"><div class="eyebrow">COMMISSIONER’S CORNER</div><h3>Good friends. Bad takes.</h3><p>Get your picks in before kickoff. The group chat is a lot more fun when you have a side.</p><a href="#admin">Manage this week ↗</a></section></div>`}
// ESPN team directory resolves both feed IDs and manually entered school names.
const teamDirectory=window.COLLEGE_TEAMS||[];
const teamById=new Map(teamDirectory.map(team=>[String(team.id),team]));
const normalizeTeam=name=>String(name||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const teamByName=new Map();
for(const team of teamDirectory)for(const alias of team.aliases){const key=normalizeTeam(alias);if(!teamByName.has(key))teamByName.set(key,team);else if(teamByName.get(key)?.id!==team.id)teamByName.set(key,null)}
function teamBadge(game,side){
  const id=game[side+'Id'];
  const team=(id&&teamById.get(String(id)))||teamByName.get(normalizeTeam(game[side]));
  const logo=teamLogoUrl(game,side)||team?.logo||(id?'https://a.espncdn.com/i/teamlogos/ncaa/500/'+encodeURIComponent(id)+'.png':null);
  const abbreviation=game[side+'Abbr']||initials(game[side]||'?');
  return `<span class="team-badge ${logo?'':'logo-missing'}">${logo?`<img class="team-logo" src="${esc(logo)}" alt="" loading="lazy" decoding="async">`:''}<span class="team-fallback" aria-hidden="true">${esc(abbreviation.slice(0,4))}</span></span>`;
}
const newManualLogoState={changes:{},errors:{},sequence:{},pending:0};
const teamLogoContexts=new Map();
function teamLogoUrl(game,side){
  const ident=game[side+'LogoId'];
  if(typeof ident==='string'&&/^[a-f0-9]{64}$/.test(ident))return '/api/team-logo/'+ident;
  const data=game[side+'LogoData'];return demo&&typeof data==='string'&&data.startsWith('data:image/png;base64,')?data:null;
}
function teamLogoFields(game,prefix,state){return `<fieldset class="manual-logo-fields"><legend>Team logos (optional)</legend><p>Choose PNG, JPEG or WebP images, up to 10 MB each. Images are resized for the game cards.</p><div class="manual-logo-grid">${['away','home'].map(side=>{
  const key=side+'Logo',changed=Object.prototype.hasOwnProperty.call(state.changes,key),src=changed?state.changes[key]:teamLogoUrl(game,side);
  return `<div class="manual-logo-field"><label class="field" for="${prefix}${side}LogoFile">${side==='away'?'Away':'Home'} team logo</label><img id="${prefix}${side}LogoPreview" class="manual-logo-preview" alt="${side==='away'?'Away':'Home'} team logo preview" ${src?`src="${esc(src)}"`:'hidden'}><input id="${prefix}${side}LogoFile" type="file" accept="image/png,image/jpeg,image/webp" aria-describedby="${prefix}${side}LogoStatus"><button type="button" class="button" id="${prefix}${side}LogoRemove" ${src||state.errors[side]?'':'hidden'}>Remove logo</button><span id="${prefix}${side}LogoStatus" role="status">${esc(state.errors[side]||'')}</span></div>`;
}).join('')}</div></fieldset>`}
async function normalizeTeamLogoFile(file){
  if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Choose a PNG, JPEG or WebP image.');
  if(file.size>10*1024*1024)throw Error('Choose an image smaller than 10 MB.');
  let bitmap;
  try{
    bitmap=await createImageBitmap(file);
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>40000000)throw Error('Image dimensions are too large.');
    const scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const context=canvas.getContext('2d');if(!context)throw Error('Could not prepare this image.');context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  }catch(error){throw Error(error.message==='Image dimensions are too large.'?error.message:'Could not read this image. Try a PNG, JPEG or WebP file.')}
  finally{bitmap?.close()}
}
function bindTeamLogoUploads(game,prefix,state){
  teamLogoContexts.set(prefix,state);
  const submit=()=>$('#'+(prefix==='newManual'?'addGame':'saveManualDetails'));
  function refresh(side){
    if(teamLogoContexts.get(prefix)!==state)return;
    const preview=$('#'+prefix+side+'LogoPreview'),remove=$('#'+prefix+side+'LogoRemove'),status=$('#'+prefix+side+'LogoStatus');if(!preview)return;
    const key=side+'Logo',changed=Object.prototype.hasOwnProperty.call(state.changes,key),src=changed?state.changes[key]:teamLogoUrl(game,side);
    preview.hidden=!src;if(src)preview.src=src;else preview.removeAttribute?.('src');remove.hidden=!src&&!state.errors[side];status.textContent=state.errors[side]||'';if(submit())submit().disabled=state.pending>0;
  }
  for(const side of ['away','home']){
    const input=$('#'+prefix+side+'LogoFile');if(!input)continue;
    input.addEventListener('change',async()=>{
      const file=input.files?.[0];if(!file)return;
      const sequence=(state.sequence[side]||0)+1;state.sequence[side]=sequence;state.errors[side]='';state.pending++;if(submit())submit().disabled=true;$('#'+prefix+side+'LogoStatus').textContent='Preparing image…';
      try{const data=await normalizeTeamLogoFile(file);if(state.sequence[side]===sequence)state.changes[side+'Logo']=data}
      catch(error){if(state.sequence[side]===sequence)state.errors[side]=error.message}
      finally{state.pending--;refresh(side)}
    });
    $('#'+prefix+side+'LogoRemove')?.addEventListener('click',()=>{state.sequence[side]=(state.sequence[side]||0)+1;state.changes[side+'Logo']=null;state.errors[side]='';input.value='';refresh(side)});
    refresh(side);
  }
}
function manualLogoIssue(state){return state.pending?'Wait for logo images to finish preparing.':Object.values(state.errors).some(Boolean)?'Choose valid logo images or remove the failed selection before saving.':''}
function applyDemoTeamLogos(game,changes){for(const side of ['away','home'])if(Object.prototype.hasOwnProperty.call(changes,side+'Logo')){const value=changes[side+'Logo'];if(value)game[side+'LogoData']=value;else{delete game[side+'LogoData'];delete game[side+'LogoId']}delete game[side+'Logo']}}
let slateDraft=null;
let slateFilters={search:'',conference:'all',ranking:'all',conferenceOnly:false,view:'all'};
function slateHasChanges(){return !!slateDraft&&Object.keys(slateDraft.items).some(id=>JSON.stringify(slateDraft.items[id])!==JSON.stringify(slateDraft.base[id]))}
function ensureSlateDraft(){
  const key=`${user?.id||'demo'}:${season}:${week}`;
  if(slateDraft&&slateDraft.key!==key)slateFilters={search:'',conference:'all',ranking:'all',conferenceOnly:false,view:'all'};
  if(!slateDraft||slateDraft.key!==key||!slateHasChanges()){
    const items=Object.fromEntries(games.map(game=>[game.id,{included:!!game.included,spread:game.spread??null,...(Number(week)===19?{postseasonRound:game.postseasonRound||'bowl'}:{})}]));
    slateDraft={key,items,base:JSON.parse(JSON.stringify(items))};
  }else for(const game of games)if(!slateDraft.items[game.id]||JSON.stringify(slateDraft.items[game.id])===JSON.stringify(slateDraft.base[game.id])){
    const item={included:!!game.included,spread:game.spread??null,...(Number(week)===19?{postseasonRound:game.postseasonRound||'bowl'}:{})};slateDraft.items[game.id]={...item};slateDraft.base[game.id]={...item};
  }
  return slateDraft;
}
function teamConference(game,side){
  const stored=game[side+'Conference'];
  if(stored&&stored!=='Other / unknown')return stored;
  const school=teamById.get(String(game[side+'Id']))||teamByName.get(normalizeTeam(game[side]));
  return school?.conference?.name||'Other / unknown';
}
function hasDisplayRank(game,side){const rank=game[side+'Rank'];return game.source==='manual'||game.canEditManual?Number.isInteger(rank)&&rank>=1&&rank<=999:isRanked(rank)}
function isRanked(rank){return Number.isInteger(+rank)&&+rank>=1&&+rank<=25}
function isConferenceMatchup(game){const away=teamConference(game,'away');return away===teamConference(game,'home')&&!['Other / unknown','FBS Independents'].includes(away)}
function filteredSlateGames(){
  ensureSlateDraft();
  const search=slateFilters.search.trim().toLowerCase();
  return games.filter(game=>{
    if(search&&!`${game.away} ${game.home} ${game.awayAbbr||''} ${game.homeAbbr||''}`.toLowerCase().includes(search))return false;
    if(slateFilters.conference!=='all'&&![teamConference(game,'away'),teamConference(game,'home')].includes(slateFilters.conference))return false;
    if(slateFilters.conferenceOnly&&!isConferenceMatchup(game))return false;
    if(slateFilters.ranking==='ranked'&&!isRanked(game.awayRank)&&!isRanked(game.homeRank))return false;
    if(slateFilters.ranking==='both'&&!(isRanked(game.awayRank)&&isRanked(game.homeRank)))return false;
    return slateFilters.view!=='selected'||slateDraft.items[game.id].included;
  }).sort((a,b)=>new Date(a.kickoff)-new Date(b.kickoff)||String(a.id).localeCompare(String(b.id)));
}
function canSelectSlateGame(game){const line=slateDraft.items[game.id].spread;return !locked(game)&&line!==null&&Number.isFinite(line)&&Math.abs(line)<=100}
function canRemoveSlateGame(game){return !locked(game)&&!game.hasPicks}
function setSlateSelection(ids,included){
  ensureSlateDraft();let changed=0;
  for(const game of games)if(ids.includes(game.id)&&(included?canSelectSlateGame(game):canRemoveSlateGame(game))){
    if(slateDraft.items[game.id].included!==included)changed++;
    slateDraft.items[game.id].included=included;
  }
  return changed;
}
function slateHasInvalidSpread(){return !!slateDraft&&Object.values(slateDraft.items).some(item=>item.spread!==null&&(!Number.isFinite(item.spread)||Math.abs(item.spread)>100))}
function slateChanges(){return Object.entries(slateDraft.items).filter(([id,item])=>JSON.stringify(item)!==JSON.stringify(slateDraft.base[id])).map(([id,item])=>({id,...item}))}
function emailCampaignStatus(){
  const c=notificationAdmin?.campaign;
  if(!notificationAdmin?.emailReady)return 'Email sending is not configured yet. You can publish the slate without email.';
  if(!c)return `Ready to email ${notificationAdmin.recipientCount} active member${notificationAdmin.recipientCount===1?'':'s'} with slate emails enabled.`;
  return `${c.sent} accepted by email service · ${c.pending+c.sending} queued · ${c.failed} failed · ${c.skipped} skipped. Acceptance does not guarantee inbox delivery.`;
}
function refreshSlateEmailStatus(){
  const status=$('#slateEmailStatus');if(status)status.textContent=emailCampaignStatus();
  const retry=$('#retrySlateEmails');if(retry)retry.hidden=!notificationAdmin?.campaign?.retryable;
}
function slateNotificationControls(){
  if(demo)return '';
  const ready=notificationAdmin?.emailReady,available=notificationAdmin?.upcomingCount>0,already=!!notificationAdmin?.campaign;
  return `<section class="slate-notifications"><label class="slate-email-choice"><input id="notifyOnPublish" type="checkbox" ${ready&&notifyOnPublish?'checked':''} ${ready?'':'disabled'}> Email members when I publish this slate</label><p>Each email links to this week and explains how to choose teams and save picks. Members control email and text reminders in Account → Notification preferences.</p><p id="slateEmailStatus" class="form-status" role="status">${esc(emailCampaignStatus())}</p><button type="button" class="button" id="emailSlate" ${ready&&available&&!already&&!slateHasChanges()?'':'disabled'}>${already?'Notification already queued':'Preview / email published slate'}</button><button type="button" class="button" id="retrySlateEmails" ${notificationAdmin?.campaign?.retryable?'':'hidden'}>Retry failed emails</button><button type="button" class="button" id="textSlate" ${available&&!slateHasChanges()?'':'disabled'}>Prepare text reminders (${notificationAdmin?.textRecipientCount||0})</button><p>Texts open individually in your phone’s messaging app. Only members who opted in are listed; review and send each message yourself.</p></section>`;
}
async function previewSlateTexts(){
  if(slateHasChanges())return toast('Publish your slate changes before texting members.');
  const payload={season,week,expectedRevision:notificationAdmin?.currentRevision};
  try{
    const result=await api('admin/slate/text',payload);
    modal(`<h2>${periodLabel(payload.week)} text reminders</h2><p>Only active members who opted in are listed. Each button opens an individual message in your texting app. Review and send it there. No texts are sent automatically.</p>${result.recipients.length?result.recipients.map(member=>`<p><button class="button" data-text-recipient="${esc(member.id)}">Text ${esc(member.name)}</button></p>`).join(''):'<p>No members have opted in to text reminders yet.</p>'}<p id="textReminderStatus" class="form-status" role="status"></p>`);
    document.querySelectorAll('[data-text-recipient]').forEach(button=>button.addEventListener('click',async()=>{
      button.disabled=true;
      try{const prepared=await api('admin/slate/text',{...payload,recipientId:button.dataset.textRecipient});location.href=typeof navigator!=='undefined'&&/iPad|iPhone|iPod/.test(navigator.userAgent)?prepared.smsUrl.replace('?body=','&body='):prepared.smsUrl;$('#textReminderStatus').textContent='Message prepared. Send it in your texting app.'}
      catch(error){$('#textReminderStatus').textContent=error.message}finally{button.disabled=false}
    }));
  }catch(error){toast(error.message)}
}

function previewSlateEmail(retry=false){
  if(slateHasChanges())return toast('Publish your slate changes before emailing members.');
  const emailSeason=season,emailWeek=week,expectedRevision=notificationAdmin?.currentRevision;
  const targetCount=retry?notificationAdmin?.campaign?.retryable:notificationAdmin?.recipientCount;
  modal(`<h2>${retry?'Retry failed emails?':`${periodLabel(week)} is ready.`}</h2><p>${retry?'Only failed attempts will be retried. A failed attempt with an uncertain outcome may already have reached the recipient.':`Email ${targetCount||0} active members who have slate emails enabled.`}</p><div class="email-preview"><strong>How to make and save your picks</strong><ol><li>Open the link for ${periodLabel(week)} and sign in.</li><li>Choose either team for any upcoming games you want to play.</li><li>Tap <strong>Save picks</strong>. Selecting a team alone does not save it.</li><li>Look for <strong>All picks saved</strong>. Each game locks at its own kickoff.</li></ol><p>Skipped games earn 0 points. No other members’ email addresses are included.</p></div><div id="slateNotifyError" class="form-error" role="alert" tabindex="-1" hidden></div><button class="button primary" id="confirmSlateEmail">${retry?'Retry failed emails':'Email members'}</button>`);
  $('#confirmSlateEmail').onclick=async event=>{
    if(sendingSlateEmails)return;sendingSlateEmails=true;event.target.disabled=true;event.target.textContent='Queuing…';
    try{await api('admin/slate/notify',{season:emailSeason,week:emailWeek,expectedRevision,retryFailed:retry},{timeoutMs:15000});await load();$('#modal').close();toast('Slate emails queued. Delivery status is shown in commissioner tools.')}
    catch(error){const box=$('#slateNotifyError');box.textContent=error.message;box.hidden=false;box.focus();event.target.disabled=false;event.target.textContent=retry?'Retry failed emails':'Email members'}
    finally{sendingSlateEmails=false}
  };
}
function periodLabel(number=week){return Number(number)===19?'Bowls & Playoff':`Week ${number}`}
function calendarPeriod(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(now).map(part=>[part.type,part.value]));
  const year=+parts.year,month=+parts.month,day=+parts.day,season=month===1?year-1:year;
  if(month===1||(month===12&&day>=15))return {season,week:19};
  const september=new Date(Date.UTC(season,8,1)),laborDay=1+(8-september.getUTCDay())%7;
  const start=Date.UTC(season,8,laborDay-13),today=Date.UTC(year,month-1,day);
  return {season,week:Math.max(1,Math.min(18,Math.floor((today-start)/604800000)+1))};
}
async function initializePeriod(){
  if(!readWeekLink()&&serverBacked){
    let current=calendarPeriod();
    try{
      const received=await api('current-period',undefined,{timeoutMs:18000});
      if(Number.isInteger(received.season)&&received.season>=2000&&received.season<=2100&&Number.isInteger(received.week)&&received.week>=1&&received.week<=19)current=received;
    }catch(error){}
    season=current.season;week=current.week;
    $('#season').innerHTML=`<option selected>${season} season</option>`;
    try{sessionStorage.setItem('sc-return-week',JSON.stringify({season,week}))}catch(error){}
  }
  readInvitation();render();await load();handleAuthReturn();
}
function readWeekLink(){
  if(!location.href)return;
  const url=new URL(location.href);let year=url.searchParams.get('season'),number=url.searchParams.get('week');
  if(!year&&!number&&(url.searchParams.has('auth_success')||url.searchParams.has('auth_error'))){try{const old=JSON.parse(sessionStorage.getItem('sc-return-week')||'null');year=old?.season;number=old?.week}catch(error){}}
  if(/^\d{4}$/.test(String(year))&&/^\d{1,2}$/.test(String(number))&&+year>=2000&&+year<=2100&&+number>=1&&+number<=19){season=+year;week=+number;try{sessionStorage.setItem('sc-return-week',JSON.stringify({season,week}))}catch(error){};return true}
  return false;
}
function rememberWeekLink(){
  if(!location.href)return;
  try{sessionStorage.setItem('sc-return-week',JSON.stringify({season,week}))}catch(error){}
  const url=new URL(location.href);url.searchParams.set('season',season);url.searchParams.set('week',week);window.history?.replaceState(null,'',url.pathname+url.search+url.hash);
}
function hasUnsavedPicks(){return [...new Set([...Object.keys(picks),...Object.keys(saved)])].some(id=>picks[id]!==saved[id])}
function picksSaveMessage(){
  if(savingPicks)return 'Saving picks…';
  if(hasUnsavedPicks())return '⚠ Unsaved changes — your picks are NOT saved';
  return Object.keys(saved).length||lastPicksSaved===`${user?.id}:${season}:${week}`?'✓ All picks saved':'Choose any games, then tap Save picks';
}
function pickSaveBar(){
  if(!user||!hasUnsavedPicks()&&!savingPicks&&!pickSaveError)return '';
  const dirty=hasUnsavedPicks(),changes=[...new Set([...Object.keys(picks),...Object.keys(saved)])].filter(id=>picks[id]!==saved[id]).length;
  return `<div class="pick-save-space" aria-hidden="true"></div><section class="savebar ${dirty?'has-unsaved':'is-saved'}" aria-label="Save weekly picks"><div><strong role="status">${picksSaveMessage()}</strong><span>${dirty?`${changes} unsaved change${changes===1?'':'s'} · Only saved picks count.`:`${periodLabel(week)} · ${activeGames().filter(g=>saved[g.id]).length} saved picks`}</span>${pickSaveError?`<span class="pick-save-error" role="alert">Not saved: ${esc(pickSaveError)} Try Save picks again.</span>`:''}</div><button class="button primary" id="savePicks" ${savingPicks||!dirty?'disabled':''}>${savingPicks?'Saving…':'Save picks'}</button></section>`;
}
async function saveCurrentPicks(){
  if(savingPicks)return false;const pickSeason=season,pickWeek=week,owner=user?.id,submitted={...picks};pickSaveError='';savingPicks=true;render();
  try{
    if(demo)localStorage.setItem('sc-picks',JSON.stringify(submitted));
    else{if(!user){accountModal();return false;}await api('picks',{season:pickSeason,week:pickWeek,picks:submitted})}
    lastPicksSaved=`${owner}:${pickSeason}:${pickWeek}`;
    if(season===pickSeason&&week===pickWeek&&user?.id===owner)saved={...submitted};
    toast(`All picks saved. Your ${periodLabel(pickWeek)} picks are ready.`);return true;
  }catch(error){pickSaveError=error.message;toast(error.message);return false}finally{savingPicks=false;render()}
}
function guardPickChanges(proceed){
  if(savingPicks){toast('Your picks are still saving. Wait for All picks saved.');return;}
  if(!hasUnsavedPicks())return proceed();
  modal(`<h2>Your picks aren’t saved yet.</h2><p>Your ${periodLabel(week)} changes will be lost if you continue without saving. Only saved picks count.</p><p id="leavePicksError" class="form-error" role="alert" hidden></p><div class="form-actions"><button class="button primary" id="saveAndContinue">Save picks &amp; continue</button><button class="button" id="keepPicking">Keep picking</button><button class="text-button" id="discardPicks">Discard changes</button></div>`);
  let busy=false;
  $('#keepPicking').onclick=()=>{if(!busy)$('#modal').close()};
  $('#discardPicks').onclick=()=>{if(busy)return;picks={...saved};pickSaveError='';$('#modal').close();render();proceed()};
  $('#saveAndContinue').onclick=async()=>{
    if(busy)return;busy=true;$('#saveAndContinue').disabled=true;$('#discardPicks').disabled=true;
    const ok=await saveCurrentPicks();
    if(ok&&!hasUnsavedPicks()){$('#modal').close();proceed();return;}
    busy=false;$('#saveAndContinue').disabled=false;$('#discardPicks').disabled=false;const error=$('#leavePicksError');error.hidden=false;error.textContent=pickSaveError||'Your latest changes still need saving. Try again before continuing.';
  };
}
window.addEventListener?.('beforeunload',event=>{if(hasUnsavedPicks()||savingPicks){event.preventDefault();event.returnValue='';}});

function picksGuide(){
  if(!activeGames().length)return '';
  return `<section class="picks-guide"><strong>${periodLabel(week)} ${slatePublication?'slate is ready':'picks'} · Here’s how to play</strong><ol><li>Choose either team against the displayed spread for any games you want to play.</li><li>Tap <b>Save picks</b>. Selecting a team alone does not save it.</li><li>Look for <b>All picks saved</b>. Change and save picks again before each game’s kickoff.</li></ol><p>Skipped games earn 0 points. Only saved picks count. Regular covers earn 1 point; bowls 1.5; CFP first round / quarterfinals 2; semifinals 2.5; championship 3. Pushes earn 0.5.</p></section>`;
}
function slateBuilder(){
  ensureSlateDraft();
  const visible=filteredSlateGames(),selected=games.filter(g=>slateDraft.items[g.id].included),published=games.filter(g=>g.included);
  const conferences=[...new Set(games.flatMap(g=>[teamConference(g,'away'),teamConference(g,'home')]))].sort();
  const addable=visible.filter(g=>!slateDraft.items[g.id].included&&canSelectSlateGame(g)).length;
  const removable=visible.filter(g=>slateDraft.items[g.id].included&&canRemoveSlateGame(g)).length;
  return `<div class="admin-panel slate-builder"><div class="sectionbar"><h2>${periodLabel(week)} · Build the slate</h2><button class="button" id="sync">↻ Refresh games</button></div><p>Choose the matchups your crew will play. Start with a conference or ranked games, then mix in any other favorites. Only published games appear on players’ pick sheets.</p><div class="slate-summary"><div><strong id="slateSelectedCount">${selected.length}</strong><span>games in your slate</span></div><div><strong>${published.length}</strong><span>currently published</span></div><span id="slateDraftStatus" class="draft-status ${slateHasChanges()?'pending':''}">${slateHasChanges()?'● Unpublished changes':'✓ Slate is up to date'}</span></div><div class="slate-filters"><label class="field">Find a team<input id="slateSearch" type="search" value="${esc(slateFilters.search)}" placeholder="Search teams or matchups"></label><label class="field">Conference<select id="slateConference"><option value="all">All conferences</option>${conferences.map(name=>`<option ${slateFilters.conference===name?'selected':''} value="${esc(name)}">${esc(name)}</option>`).join('')}</select></label><label class="field">Rankings<select id="slateRanking"><option value="all">All games</option><option value="ranked" ${slateFilters.ranking==='ranked'?'selected':''}>Any Top 25 team</option><option value="both" ${slateFilters.ranking==='both'?'selected':''}>Top 25 vs. Top 25</option></select></label></div><div class="slate-filter-options"><label><input type="checkbox" id="slateConferenceOnly" ${slateFilters.conferenceOnly?'checked':''}> Conference matchups only</label><button class="button quiet" id="clearSlateFilters">Clear filters</button></div><div class="slate-actions"><div class="tabs"><button data-slate-view="all" class="${slateFilters.view==='all'?'active':''}">All games (${games.length})</button><button data-slate-view="selected" class="${slateFilters.view==='selected'?'active':''}">Your slate (${selected.length})</button></div><div><button class="button" id="addVisible" ${addable?'':'disabled'}>Add visible (${addable})</button><button class="button" id="removeVisible" ${removable?'':'disabled'}>Remove visible (${removable})</button></div></div><p class="slate-helper">${visible.length} of ${games.length} games shown. Filters never remove your selections. “Top 25 vs. Top 25” requires both teams to be ranked.</p><div class="slate-table"><div class="slate-header" aria-hidden="true"><span>Pick</span><span>Matchup</span><span>Result</span><span>Home spread</span></div>${visible.map(slateRow).join('')||`<div class="slate-empty">${games.length?'No games match these filters. Clear filters to see the full week.':'No games loaded yet. Refresh games to get this week’s schedule, or add a matchup manually below.'}</div>`}</div><div class="slate-publish"><div><strong id="slateSelectedFooter">${selected.length} games selected</strong><p>Players may pick any of these games. Skipped games earn 0 points.</p></div><div><button class="button" id="discardSlate" ${slateHasChanges()?'':'disabled'}>Discard changes</button><button class="button primary" id="saveSlate" ${slateHasChanges()&&!slateHasInvalidSpread()?'':'disabled'}>Publish weekly slate</button></div></div><p class="slate-helper">Feed lines stay fixed after publication; use Edit for a pre-kickoff correction. Started games and games with submitted picks cannot be removed. Add a missing spread before selecting a game.</p>${slateNotificationControls()}</div>`;
}
function slateRow(game){
  const matchup=game.away+' at '+game.home,item=slateDraft.items[game.id];
  const protectedSelection=locked(game)||(game.included&&game.hasPicks);
  const disabled=protectedSelection||(!item.included&&!canSelectSlateGame(game));
  const badge=game.hasPicks?'Picks submitted':locked(game)?'Locked':game.included?'Published':item.included?'Draft selection':'';
  return `<div class="slate-row ${item.included?'in-slate':''}"><input class="slate-checkbox" type="checkbox" aria-label="Include ${esc(matchup)}" data-include="${game.id}" ${item.included?'checked':''} ${disabled?'disabled':''}><div class="slate-matchup"><div class="slate-team">${teamBadge(game,'away')}<span>${hasDisplayRank(game,'away')?`<sup>#${game.awayRank}</sup> `:''}${esc(game.away)}<small>${esc(teamConference(game,'away'))}</small></span></div><span class="slate-at">at</span><div class="slate-team">${teamBadge(game,'home')}<span>${hasDisplayRank(game,'home')?`<sup>#${game.homeRank}</sup> `:''}${esc(game.home)}<small>${esc(teamConference(game,'home'))}</small></span></div><div class="slate-game-detail">${new Date(game.kickoff).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}${badge?' · '+badge:''}${item.spread===null?' · Spread needed':''}${Number(week)===19?`<label class="field">Postseason round<select data-postseason-round="${esc(game.id)}" ${game.included||locked(game)?'disabled':''}>${Object.entries(postseasonRounds).map(([key,[label,value]])=>`<option value="${key}" ${item.postseasonRound===key?'selected':''}>${label} · ${value} points</option>`).join('')}</select></label>`:''}${canEditManualGame(game)?`<button type="button" class="edit-manual-game" data-edit-game="${esc(game.id)}" aria-label="Edit details for ${esc(matchup)}">Edit game details</button>`:''}${canEditManualGame(game)&&game.included?`<button type="button" class="edit-manual-game" data-manual-live="${esc(game.id)}" ${canUpdateManualGame(game)?'':'disabled'} title="Available after kickoff">Update score / clock</button>`:''}${canDeleteManualGame(game)?`<button type="button" class="delete-manual-game" data-delete-game="${esc(game.id)}" aria-label="Delete unpublished game ${esc(matchup)}">Delete game</button>`:''}</div></div><button class="button result-button" aria-label="Set result for ${esc(matchup)}" data-result="${game.id}">Set result</button><div class="slate-line"><span>Home spread</span><input aria-label="Home spread for ${esc(matchup)}" type="number" step="0.5" placeholder="Set line" data-spread="${game.id}" value="${item.spread??''}" ${game.included||locked(game)?'disabled':''}><span class="spread-edit-slot">${game.included&&!locked(game)?`<button type="button" class="spread-edit" data-edit-spread="${game.id}" aria-label="Edit published spread for ${esc(matchup)}">Edit</button>`:''}</span></div></div>`;
}
function gameStatusLabel(game){
  const name=String(game.statusName||'');
  if(/HALFTIME/.test(name))return game.statusDetail||'Halftime';
  if(/DELAYED|SUSPENDED|END_PERIOD/.test(name))return game.statusDetail||game.period||'Game paused';
  if(game.status==='void')return /POSTPONED/.test(name)?'POSTPONED':/CANCELED|CANCELLED/.test(name)?'CANCELED':'VOID / POSTPONED';
  if(game.status==='final')return game.statusDetail||'FINAL';
  if(game.status==='live'){
    if(game.quarter){const quarter=game.quarter<=4?'Q'+game.quarter:game.quarter===5?'OT':(game.quarter-4)+'OT';return quarter+(game.quarter<=4&&game.clock?' · '+game.clock:'')}
    return game.period||game.statusDetail||'In progress';
  }
  return new Date(game.kickoff).toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
}
function possessionSide(game){if(game.status!=='live'||!game.possessionId)return null;return ['away','home'].find(side=>String(game[side+'Id'])===String(game.possessionId))||null}
function gameFeedStatus(game){
  if(demo)return 'Sample game details';
  if(game.source==='manual'||game.canEditManual){return game.manualUpdatedAt?'Manual update '+new Date(game.manualUpdatedAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'}):'Manual game · Awaiting commissioner update'}
  const stamp=game.feedCheckedAt||lastSync;
  if(refreshFailed)return 'Connection interrupted · Last received game info';
  if(!stamp)return game.status==='live'?'Waiting for a feed check':'Awaiting feed refresh';
  const time=new Date(stamp);if(!Number.isFinite(time.getTime()))return 'Waiting for a feed check';
  const delayed=game.status==='live'&&Date.now()-time.getTime()>60000;
  return `${delayed?'Feed delayed · Last check':'Feed checked'} ${time.toLocaleTimeString([],{hour:'numeric',minute:'2-digit',second:'2-digit'})}`;
}
function gameSituation(game){
  if(game.status!=='live')return '';
  const side=possessionSide(game),field=game.fieldPosition;
  const down=game.downDistance,showField=field&&(!down||!down.toLowerCase().includes(field.toLowerCase()));
  const available=side||down||field||game.redZone;
  return `<div class="game-situation ${changedPlayIds.has(game.id)?'play-updated':''}">${game.redZone?'<span class="red-zone-tag">Red zone</span>':''}${side?`<span class="possession-info"><span aria-hidden="true">●</span> ${esc(game[side+'Abbr']||game[side])} ball</span>`:''}${down?`<strong>${esc(down)}</strong>`:''}${showField?`<span>Ball at ${esc(field)}</span>`:''}${!available?'<span class="play-unavailable">Play details not available</span>':''}</div>${game.lastPlay?`<div class="game-last-play ${game.lastPlayScoring?'is-scoring-play':''}"><span>${game.lastPlayScoring?'Scoring play':'Last play'}</span><p>${esc(game.lastPlay)}</p></div>`:''}`;
}
function gamePickSummary(game){
  const side=locked(game)?saved[game.id]:picks[game.id];
  if(game.status==='void')return '<div class="game-pick-summary neutral"><span>Game void</span><strong>No points awarded</strong></div>';
  if(!side)return `<div class="game-pick-summary neutral"><span>${locked(game)?'No saved pick':'No pick selected'}</span><strong>${locked(game)?'0 points':'Pick any games you like'}</strong></div>`;
  const spread=side==='home'?game.spread:-game.spread;
  const pick=`${game[side+'Abbr']||game[side]} ${game.spread===null?'—':signed(spread)}`;
  let label='',state='neutral',detail='';
  if(game.status==='live'){
    label=livePickLabel(game,side);
    if(game.spread!==null&&game.homeScore!=null&&game.awayScore!=null){
      let margin=game.homeScore+game.spread-game.awayScore;if(side==='away')margin=-margin;
      state=margin>0?'covering':margin<0?'trailing':'pushing';
      detail=margin===0?'Right on the spread':`${Number(Math.abs(margin).toFixed(2))} ${margin>0?'ahead of':'behind'} the spread`;
    }
  }else if(game.status==='final'){label=gradeLabel(game,side);state=label.startsWith('Awaiting')?'neutral':label.startsWith('Covered')?'covering':label.startsWith('Push')?'pushing':'trailing'}
  else label=picks[game.id]!==saved[game.id]?'Unsaved selection · Tap Save picks':'Saved · Locks at kickoff';
  return `<div class="game-pick-summary ${state}"><div><span>Your ${game.status==='scheduled'&&picks[game.id]!==saved[game.id]?'selection':'saved pick'}</span><b>${esc(pick)}</b>${detail?`<small>${detail}</small>`:''}</div><strong>${esc(label)}</strong></div>`;
}
function leaguePicksPanel(game){
  if(!game.included)return '';
  if(!locked(game))return '<div class="league-picks-private">League picks stay private until kickoff.</div>';
  const groups=lockedPicks[game.id];
  if(!groups)return `<div class="league-picks-private">${demo?'Other players’ picks are available in the shared league.':'League picks will appear after kickoff is confirmed. Updates refresh automatically.'}</div>`;
  const picked=groups.away.length+groups.home.length;
  const group=(side,label)=>{
    const people=groups[side],line=side==='none'||game.spread==null?'':` <small>${signed(side==='home'?game.spread:-game.spread)}</small>`;
    return `<section class="league-pick-group ${side==='none'?'no-pick-group':''}"><h4>${esc(label)}${line}<span>${people.length}</span></h4><ul>${people.map(member=>`<li class="${member.id===user?.id?'your-league-pick':''}"><span>${esc(member.name)}</span>${member.id===user?.id?'<b>You</b>':''}</li>`).join('')||'<li class="no-league-picks">No players</li>'}</ul></section>`;
  };
  return `<details class="league-picks" data-league-picks="${esc(game.id)}" ${openLeaguePickIds.has(game.id)?'open':''}><summary><span>Who picked whom</span><small>${picked} pick${picked===1?'':'s'} · ${groups.none.length} no pick</small></summary><div class="league-pick-columns">${group('away',game.away)}${group('home',game.home)}</div>${groups.none.length?group('none','No saved pick'):''}<p class="league-picks-note">Saved picks revealed after lock. Everyone on a team uses its published spread.</p></details>`;
}
function gameCard(g,scoreMode=false){
  const selected=picks[g.id],sp=[-g.spread,g.spread],possession=possessionSide(g);
  const location=[g.venue,g.venueLocation].filter(Boolean).join(' · '),event=activeScoringEvent(g.id);
  const scoreClass=event?`has-score-event ${event.kind!=='correction'&&Date.now()-event.receivedAt<4000?'scoring-flash':''}`:changedScoreIds.has(g.id)?'score-updated':'';
  return `<article class="game ${g.status==='live'?'is-live ':''}${scoreClass}" data-game-id="${esc(g.id)}"><div class="game-meta"><span class="${g.status==='live'?'live':''}">${esc(gameStatusLabel(g))}</span><span>${esc(g.network||'NCAA')}${g.postseasonRound?` · ${gameValue(g)} pts`:''}${locked(g)?' · 🔒':''}</span></div>${scoringNotice(g)}<div class="game-body">${['away','home'].map((side,index)=>`${index?'<span class="versus">AT</span>':''}<div class="team ${index?'right':''} ${possession===side?'has-possession':''} ${event&&event.kind!=='correction'&&event.deltas[side]>0?'team-just-scored':''}">${teamBadge(g,side)}<div class="team-text"><b>${hasDisplayRank(g,side)?`<sup>${g[side+'Rank']}</sup> `:''}${esc(g[side])}</b><small>${esc(g[side+'Record']||g[side+'Conference']||'FBS')}${scoreMode&&g.spread!==null?' · '+signed(sp[index]):''}</small>${(g.source==='manual'||g.canEditManual)&&g[side+'Record']&&g[side+'Conference']?`<small class="manual-team-conference">${esc(g[side+'Conference'])}</small>`:''}${possession===side?'<span class="possession-marker">● Possession</span>':''}${g.status==='live'&&Number.isInteger(g[side+'Timeouts'])?`<small class="team-timeouts">${g[side+'Timeouts']} timeouts</small>`:''}</div>${['live','final'].includes(g.status)?`<span class="score" aria-label="${esc(g[side])} score">${g[side+'Score']??'—'}</span>`:''}</div>`).join('')}</div>${canEditManualGame(g)&&g.included&&user?.role==='admin'?`<div class="manual-live-action"><button type="button" class="button" data-manual-live="${esc(g.id)}" ${canUpdateManualGame(g)?'':'disabled'} title="Available after kickoff">Update score / clock</button></div>`:''}${gameSituation(g)}${!scoreMode?`<div class="pick-row">${['away','home'].map((side,index)=>`<button class="pick ${selected===side?'selected':''}" data-pick="${g.id}:${side}" ${locked(g)||g.spread===null?'disabled':''}><span><i class="circle">${selected===side?'✓':''}</i>${esc(g[side+'Abbr']||g[side])}</span><b>${g.spread===null?'No line':signed(sp[index])}</b></button>`).join('')}</div>`:''}${gamePickSummary(g)}${leaguePicksPanel(g)}${spreadCorrectionNotice(g)}${kickoffCorrectionNotice(g)}${location?`<div class="game-location">${esc(location)}</div>`:''}<div class="game-note"><span>${esc(gameFeedStatus(g))}</span><span>${g.spread===null?'Awaiting spread':esc(g.bookmaker||'Commissioner')+' · '+(locked(g)?'Locked line':'Published line')}</span></div></article>`;
}

const postseasonRounds={bowl:['Bowl',1.5],cfp:['CFP first round / quarterfinal',2],semifinal:['CFP semifinal',2.5],championship:['National championship',3]};
function gameValue(game){return postseasonRounds[game.postseasonRound]?.[1]||1}
function tiebreakLabel(row){return Object.hasOwn(row,'tiebreakError')?`<small>Championship score error: ${row.tiebreakError??'No prediction'}</small>`:''}
function championshipPanel(){
  if(!championship||!user)return '';
  const {game,prediction,locked}=championship;
  return `<section class="picks-guide"><strong>National championship tiebreaker</strong><p>${esc(game.away)} vs. ${esc(game.home)}</p><p>${prediction?`Your saved score: ${esc(game.away)} ${prediction.awayScore} – ${esc(game.home)} ${prediction.homeScore}`:'No championship score prediction saved.'}</p><p>Closest score breaks tied points in postseason and overall standings. We add the absolute error for each team’s score; lowest wins. Equal errors remain tied. Predictions lock at championship kickoff.</p>${locked?'<p>Prediction locked.</p>':`<button class="button" id="championshipPrediction">${prediction?'Edit':'Set'} score prediction</button>`}</section>`;
}
function editChampionshipPrediction(){
  const entry=championship;if(!entry||entry.locked)return;
  const {game,prediction}=entry,entrySeason=season;
  modal(`<h2>Championship score prediction</h2><p>Enter each team’s final score. Save before kickoff. Only you can see your saved prediction.</p><form id="championshipForm"><div class="form-row">${['away','home'].map(side=>`<label class="field">${esc(game[side])}<input id="championship${side}" type="number" inputmode="numeric" min="0" max="200" step="1" value="${prediction?.[side+'Score']??''}" required></label>`).join('')}</div><p id="championshipError" class="form-error" role="alert"></p><button class="button primary" id="saveChampionship">Save prediction</button></form>`);
  $('#championshipForm').onsubmit=async event=>{
    event.preventDefault();const button=$('#saveChampionship'),error=$('#championshipError');button.disabled=true;error.textContent='';
    try{
      const scores=Object.fromEntries(['away','home'].map(side=>[side+'Score',$('#championship'+side).value===''?null:Number($('#championship'+side).value)]));
      if(Object.values(scores).some(score=>!Number.isInteger(score)||score<0||score>200))throw Error('Enter whole-number scores from 0 to 200 for both teams.');
      await api('championship-prediction',{season:entrySeason,week:19,gameId:game.id,...scores});
      $('#modal').close();await load();toast('Championship score prediction saved.');
    }catch(problem){error.textContent=problem.message;button.disabled=false;}
  };
}
function livePickLabel(game,side){if(game.spread===null||game.homeScore==null||game.awayScore==null)return 'Awaiting live score';const margin=game.homeScore+game.spread-game.awayScore;return margin===0?'Pushing now · +0.5 projected':(side==='home'?margin>0:margin<0)?`Covering now · +${gameValue(game)} projected`:'Trailing now · 0 projected'}
function gradeLabel(g,side){if(g.spread===null||g.homeScore==null||g.awayScore==null)return 'Awaiting final score';const margin=g.homeScore+g.spread-g.awayScore;return margin===0?'Push · +0.5 points':(side==='home'?margin>0:margin<0)?`Covered · +${gameValue(g)} point${gameValue(g)===1?'':'s'}`:'Miss · 0 points'}
function render(){view=location.hash.slice(1)||'picks';if(!['picks','scores','standings','history','admin'].includes(view))view='picks';const titles={picks:'Weekly picks',scores:'Scoreboard',standings:'Standings',history:'Season archive',admin:'Commissioner tools'};$('#breadcrumb').textContent=titles[view];document.querySelectorAll('[data-nav]').forEach(a=>a.classList.toggle('active',a.dataset.nav===view));$('#pickBadge').textContent=`${count()}/${activeGames().length}`;let html='';const archive=season<2026?`<div class="archive-banner">Viewing the ${season} archive. ${demo?'Sample historical results are shown.':'Archived picks are read-only.'}</div>`:'';
if(view==='picks'){const rows=rankRows(),me=rows.find(p=>p.id===user?.id);html=heading('Every pick. Every Saturday.','A little friendly competition. A whole lot of college football.',`<button class="button" id="weekPicker">▦ &nbsp; ${periodLabel(week)} &nbsp;⌄</button>`)+archive+picksGuide()+championshipPanel()+`<section class="hero"><div><div class="eyebrow">YOUR SATURDAY SPOT</div><h2>Pull up a chair. Pick a side.</h2><p>${periodLabel(week)} is on the clock. Pick your side against the spread.<br><strong>Pick any games you like.</strong> Skipped games earn 0 points.</p></div><div class="progress-panel"><div class="progress-label"><span>Teams selected · save to submit</span><b>${count()} <span style="font-size:12px;font-weight:400;color:#a8bcae">/ ${activeGames().length}</span></b></div><div class="progress-track"><div style="width:${count()/Math.max(1,activeGames().length)*100}%"></div></div><p>${activeGames().filter(g=>saved[g.id]).length} saved · ${hasUnsavedPicks()?'Unsaved changes — tap Save picks':'Each saved pick locks at kickoff'}</p></div></section><div class="stats"><div class="stat"><div class="stat-top"><span>${leaderboardMode==='live'&&liveBoard.activeGames?'Projected rank':'Season rank'}</span><span>⚑</span></div><strong>${me?'#'+(me.rank||rows.indexOf(me)+1):'—'} <small> / ${rows.length}</small></strong><small class="positive">The season is still anyone’s game</small></div><div class="stat"><div class="stat-top"><span>Season record</span><span>↗</span></div><strong>${me?me.wins+'–'+me.losses:'0–0'}</strong><small>${me?.pushes||0} pushes this season</small></div><div class="stat"><div class="stat-top"><span>${leaderboardMode==='live'&&liveBoard.activeGames?'Projected points':'Total points'}</span><span>✧</span></div><strong>${me?.points||0}<small> pts</small></strong><small>Postseason covers earn 1.5–3 points.</small></div><div class="stat"><div class="stat-top"><span>League members</span><span>♧</span></div><strong>${demo?members.length:rows.length}</strong><small>Your favorite football critics</small></div></div><div class="content-grid"><section><div class="sectionbar"><h2>${periodLabel(week)} pick sheet <span style="font:10px 'DM Sans';color:#9ba38f;margin-left:7px">${activeGames().length} GAMES</span></h2><div class="tabs"><button data-tab="all" class="${tab==='all'?'active':''}">All games</button><button data-tab="open" class="${tab==='open'?'active':''}">To pick</button></div></div>${weeklyPickGames().filter(g=>tab==='all'||!picks[g.id]&&!locked(g)).map(g=>gameCard(g)).join('')||`<div class="empty">${activeGames().length?(hasUnsavedPicks()?'Selections complete — tap Save picks to submit.':'No more open games to pick. Review your saved picks.'):'No games have been published for this week yet. Check back after your commissioner builds the slate.'}</div>`}<p class="demo-note">${demo?'Preview league · Sample matchups, scores, spreads, and standings. Picks save on this browser. Connect the included server for shared play and live feeds.':'Spreads stay frozen. Scores are checked about every 15 seconds, with leaderboard updates every 5 seconds. Live points are projections until games finish.'}</p></section>${rail()}</div>`}
if(view==='scores')html=heading('Saturday, in motion.','Follow every drive. See how your picks are holding up.',`<button class="button" id="refresh">↻ Refresh scores</button>`)+archive+`<div class="sectionbar"><h2>${periodLabel(week)} scoreboard</h2><span class="eyebrow">${demo?'SAMPLE SCORES':lastSync?'UPDATED '+new Date(lastSync).toLocaleTimeString():'AWAITING FEED SYNC'}</span></div><div class="content-grid"><div>${activeGames().map(g=>gameCard(g,true)).join('')||'<div class="empty">No games selected for this week.</div>'}</div>${rail()}</div>`;
if(view==='standings')html=heading('The bragging rights board.','Watch the race move as scores change.',`<div class="standings-actions"><button class="button" id="weekPicker">${periodLabel(week)} ⌄</button><button class="button" id="export">↓ Export standings</button></div>`)+archive+standingsPanel()+liveGamesPanel();
if(view==='history')html=heading('Seasons end. Stories don’t.','A home for every season, every rivalry, and every questionable pick.')+`<div class="history-cards">${allSeasons.map((s,i)=>`<article class="history-card"><div class="eyebrow">${i?'ARCHIVED SEASON':'CURRENT SEASON'}</div><h3>${s} season</h3><p>${demo?(i?'Sample champion · '+['','Sarah Wilson','Matt Carter'][i]:'The race for the top is on.'):'Browse saved picks and final results.'}</p><button class="button" data-year="${s}">View season ↗</button></article>`).join('')}</div><p class="demo-note">${demo?'Archive cards use sample history in the preview.':'All competitions are retained by season and week in the database.'}</p>`;
if(view==='admin')html=renderAdmin();if(!demo&&!user)html=heading('Your crew. Your Saturday.','Sign in to make your picks and follow your league.')+'<div class="admin-panel"><h2>Welcome to Saturday Club</h2><p>Use your account or register with an invite code from the commissioner.</p><button class="button primary" id="signin">Sign in / Join the league</button></div>';$('#app').innerHTML=html+pickSaveBar();bind();}
function weeklyPickStatusContent(){
  const status=pickSubmissions;
  if(!status)return '<p>Saved-pick status will appear when league data is available.</p>';
  if(!status.gameCount)return '<p>No games are published for this week. Publish a slate before checking who needs a reminder.</p>';
  const withPicks=status.members.filter(member=>member.savedCount>0).length;
  const shown=status.members.filter(member=>submissionFilter!=='none'||member.savedCount===0);
  const kickoff=status.firstKickoff?new Date(status.firstKickoff*1000).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'Not available';
  return `<p><strong>${withPicks} of ${status.members.length} active members have saved picks.</strong> ${status.members.length-withPicks} have no saved picks.</p><p>First kickoff: <strong>${esc(kickoff)}</strong>${status.firstGameStarted?' · The first game has started; remaining games lock individually.':''}</p><p class="form-status">Players can pick any number of games. A smaller count does not mean their picks are incomplete. Unsaved selections on another device cannot be seen here. Only counts are shown; team choices stay private until kickoff.</p><div class="submission-rows">${shown.map(member=>`<div class="submission-row"><div><strong>${esc(member.name)}${member.id===user?.id?' (you)':''}</strong><small>${member.lastSavedAt?'Last saved '+esc(new Date(member.lastSavedAt*1000).toLocaleString()):member.savedCount?'Save time unavailable.':'No save recorded.'}</small></div><span class="submission-status ${member.savedCount?'submitted':'not-submitted'}">${member.savedCount?`${member.savedCount} pick${member.savedCount===1?'':'s'} saved`:member.lastSavedAt?'Saved with no picks':'No saved picks'}</span></div>`).join('')||'<p>Everyone has saved at least one pick.</p>'}</div>`;
}
function weeklyPickStatusPanel(){
  if(demo)return '';
  return `<section class="admin-panel"><h2>${periodLabel(week)} · Pick submissions</h2><label class="field">Show members<select id="submissionFilter"><option value="all" ${submissionFilter==='all'?'selected':''}>All active members</option><option value="none" ${submissionFilter==='none'?'selected':''}>No saved picks</option></select></label><div id="weeklyPickStatus">${weeklyPickStatusContent()}</div><p class="form-status">Updates automatically while this page is open. This list does not send reminders.</p></section>`;
}
function renderAdmin(){if(!demo&&user?.role!=='admin')return heading('Commissioner tools','An admin account is required to manage the league.')+'<button class="button primary" id="signin">Sign in</button>';return heading('Behind the Saturday magic.','Manage the crew, set the slate, and keep the season running.',`<button class="button" id="weekPicker">${periodLabel(week)} ⌄</button>`)+weeklyPickStatusPanel()+slateBuilder()+`<div class="admin-panel"><h2>League members</h2><p>Invite friends with a single-use link that expires in seven days. Disabling a member revokes access while preserving their picks.</p>${members.map(m=>`<div class="admin-game"><span>${esc(m.name)} <small>· ${esc(m.role)}</small></span><button class="button" data-member="${m.id}" ${m.id===user?.id?'disabled':''}>${m.active?'Disable':'Enable'}</button></div>`).join('')}<div class="form-row"><label class="field">Friend’s name<input id="inviteName" placeholder="e.g. Taylor Morgan" maxlength="80"></label><label class="field">Delivery<select id="inviteDelivery"><option value="link">Create link / text from my phone</option><option value="email">Send email automatically</option></select></label><label class="field">Recipient email (for email delivery)<input id="inviteEmail" type="email" placeholder="friend@example.com" maxlength="254"></label><button class="button primary" id="invite">Create invitation</button></div><div id="inviteResult"></div></div><div class="admin-panel"><h2>Add a game manually</h2><p>Use this when a public feed does not provide a matchup or spread. Home spread is negative when the home team is favored.</p><div class="form-row"><label class="field">Away team<input id="away"></label><label class="field">Home team<input id="home"></label><label class="field">Home spread<div class="manual-spread-control"><button type="button" class="button" id="toggleManualSpreadSign" aria-label="Change home spread sign">− / +</button><input id="line" type="text" inputmode="decimal" autocomplete="off" placeholder="e.g. -7.5" aria-describedby="manualSpreadHelp"></div><small id="manualSpreadHelp">Negative favors home; positive favors away. Tap − / + to change the sign.</small></label><label class="field">Kickoff (your local time)<input id="kickoff" type="datetime-local"></label></div>${manualDetailFields({},'newManual')}${teamLogoFields({},'newManual',newManualLogoState)}<button class="button" id="addGame">Add game</button></div><div class="admin-panel"><h2>Season & week</h2><p>Each season keeps an independent pick history and standings. Choose the active season and week above to manage its slate.</p><div class="form-row"><label class="field">Season year<input id="seasonYear" type="number" min="2000" max="2100" value="${season}"></label><button class="button" id="openSeason">Open season</button></div></div>`}
function bind(){
$('#submissionFilter')?.addEventListener('change',()=>{submissionFilter=$('#submissionFilter').value;$('#weeklyPickStatus').innerHTML=weeklyPickStatusContent()});
  document.querySelectorAll('[data-leader-mode]').forEach(button=>button.onclick=()=>{leaderboardMode=button.dataset.leaderMode;render()});
  document.querySelectorAll('[data-manual-live]').forEach(button=>button.onclick=()=>updateManualLive(games.find(game=>game.id===button.dataset.manualLive)));
  bindSlateBuilder();
$('#openSeason')?.addEventListener('click',()=>{const year=+$('#seasonYear').value;if(year<2000||year>2100||!Number.isInteger(year))return toast('Enter a year between 2000 and 2100.');guardPickChanges(()=>{season=year;if(!Array.from($('#season').options).some(o=>parseInt(o.value)===year)){const opt=document.createElement('option');opt.value=year+' season';opt.textContent=year+' season';$('#season').append(opt)}$('#season').value=year+' season';if(!demo)load();else{games=[];picks={};saved={};render()}})});
document.querySelectorAll('[data-result]').forEach(b=>b.onclick=()=>{const g=games.find(g=>g.id===b.dataset.result);modal(`<h2>Set game result</h2><p>${esc(g.away)} @ ${esc(g.home)}. Manual results override the current score. The next public feed sync may replace them for feed-backed games.</p><div class="form-row"><label class="field">Away score<input id="awayResult" type="number" min="0" max="200" value="${g.awayScore??0}"></label><label class="field">Home score<input id="homeResult" type="number" min="0" max="200" value="${g.homeScore??0}"></label></div><label class="field">Status<select id="resultStatus"><option value="final">Final</option><option value="void">Void / Canceled</option></select></label><br><button class="button primary" id="saveResult">Save result & grade picks</button>`);$('#saveResult').onclick=async()=>{try{const body={season,week,id:g.id,awayScore:+$('#awayResult').value,homeScore:+$('#homeResult').value,status:$('#resultStatus').value};if(demo){Object.assign(g,body);localStorage.setItem('sc-games',JSON.stringify(games));render()}else{await api('admin/result',body);await load()}$('#modal').close();toast('Result saved. Standings updated.')}catch(e){toast(e.message)}}});
document.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{const[id,side]=b.dataset.pick.split(':');if(picks[id]===side)delete picks[id];else picks[id]=side;render()});document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});$('#savePicks')?.addEventListener('click',saveCurrentPicks);$('#championshipPrediction')?.addEventListener('click',editChampionshipPrediction);$('#weekPicker')?.addEventListener('click',()=>{modal(`<h2>Choose your week</h2><p>View picks and games for each week of ${season}.</p><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${Array.from({length:19},(_,i)=>`<button class="button" data-week="${i+1}" ${i===18?'style="grid-column:1/-1"':''}>${periodLabel(i+1)}</button>`).join('')}</div>`);document.querySelectorAll('[data-week]').forEach(b=>b.onclick=()=>{if(+b.dataset.week===week){$('#modal').close();return;}guardPickChanges(()=>{week=+b.dataset.week;$('#modal').close();if(demo){games=week===12?JSON.parse(localStorage.getItem('sc-games')||'null')||seedGames:[];picks=week===12?JSON.parse(localStorage.getItem('sc-picks')||'{}'):{};saved={...picks};pickSaveError='';render()}else load()})})});$('#refresh')?.addEventListener('click',()=>{if(demo)toast('Sample scores shown. Live scores require the included backend.');else load()});$('#export')?.addEventListener('click',()=>{const csv=standingsCsv();const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`saturday-club-${season}-${leaderboardMode==='live'?'live-projection':'final'}.csv`;a.click();URL.revokeObjectURL(a.href)});document.querySelectorAll('[data-year]').forEach(b=>b.onclick=()=>guardPickChanges(()=>{season=+b.dataset.year;$('#season').value=season+' season';location.hash='standings';if(!demo)load();else render() }));$('#sync')?.addEventListener('click',async e=>{if(demo)return toast('Live feed sync is available with the AWS backend.');e.target.disabled=true;e.target.textContent='Syncing…';try{const d=await api('admin/sync',{season,week});toast(d.message);await load()}catch(e){toast(e.message)}finally{render()}});document.querySelectorAll('[data-member]').forEach(b=>b.onclick=async()=>{try{const m=members.find(m=>m.id===b.dataset.member);if(demo){m.active=!m.active;localStorage.setItem('sc-members',JSON.stringify(members));render()}else{await api('admin/member',{id:m.id,active:!m.active});await load()}toast('Member access updated.')}catch(e){toast(e.message)}});$('#invite')?.addEventListener('click',async()=>{const name=$('#inviteName').value.trim();if(!name)return toast('Enter your friend’s name.');try{if(demo){members.push({id:crypto.randomUUID(),name,active:true,role:'member'});localStorage.setItem('sc-members',JSON.stringify(members));render();toast('Sample member added. Real invite codes require the backend.')}else{const button=$('#invite');button.disabled=true;try{const d=await api('admin/invite',{name,delivery:$('#inviteDelivery').value,email:$('#inviteEmail').value.trim()});showInvitation(d.code,name,d.delivery);if(d.message)toast(d.message)}finally{button.disabled=false}}}catch(e){toast(e.message)}});$('#addGame')?.addEventListener('click',async()=>{try{const logoIssue=manualLogoIssue(newManualLogoState);if(logoIssue)return toast(logoIssue);const g={id:crypto.randomUUID(),away:$('#away').value.trim(),home:$('#home').value.trim(),spread:$('#line').value===''?null:+$('#line').value,kickoff:$('#kickoff').value?new Date($('#kickoff').value).toISOString():null,status:'scheduled',included:false,source:'manual',...newManualLogoState.changes,...readManualTeamFacts('newManual'),awayConference:$('#newManualAwayConference').value.trim(),homeConference:$('#newManualHomeConference').value.trim(),venue:$('#newManualVenue').value.trim(),venueLocation:$('#newManualVenueLocation').value.trim(),awayAbbr:$('#away').value.slice(0,4).toUpperCase(),homeAbbr:$('#home').value.slice(0,4).toUpperCase()};if(!g.away||!g.home||g.spread===null||!g.kickoff)return toast('Complete all game fields.');if(!Number.isFinite(g.spread)||Math.abs(g.spread)>100)return toast('Enter a spread between -100 and 100.');if(demo){applyDemoTeamLogos(g,newManualLogoState.changes);games.push(g);localStorage.setItem('sc-games',JSON.stringify(games));newManualLogoState.changes={};newManualLogoState.errors={};render()}else{await api('admin/game',{season,week,game:g});newManualLogoState.changes={};newManualLogoState.errors={};await load()}newManualLogoState.changes={};newManualLogoState.errors={};toast('Game added. Select it to include it in the slate.')}catch(e){toast(e.message)}});$('#signin')?.addEventListener('click',accountModal)}
function editPublishedSpread(game){
  const original=game.spread,editSeason=season,editWeek=week;
  modal(`<h2>Correct published spread</h2><p>${esc(game.away)} at ${esc(game.home)}</p><p>Current home spread: <strong>${signed(original)}</strong>. Negative means the home team is favored.</p><form id="spreadCorrectionForm"><label class="field">New home spread<input id="correctedSpread" type="number" min="-100" max="100" step="0.5" required value="${original}"></label><br><label class="field">Reason (optional)<input id="spreadReason" maxlength="240" placeholder="Correcting a manual entry"></label><div class="spread-warning">${game.hasPicks?'Picks have already been submitted. ':''}Existing picks stay selected and will be scored against the corrected line. Players will see a notice to review their pick. The line locks at kickoff.</div><label class="spread-confirm"><input id="confirmSpread" type="checkbox" required> I confirm that existing picks will use the new spread.</label><div id="spreadError" class="form-error" role="alert" hidden></div><div class="form-actions"><button type="submit" class="button primary" id="saveSpreadCorrection">Update published spread</button></div></form>`);
  let submitting=false;
  $('#spreadCorrectionForm').addEventListener('submit',async event=>{
    event.preventDefault();if(submitting)return;
    const line=Number($('#correctedSpread').value),confirmed=$('#confirmSpread').checked,errorBox=$('#spreadError'),button=$('#saveSpreadCorrection');
    errorBox.hidden=true;
    if(!Number.isFinite(line)||Math.abs(line)>100||!confirmed){errorBox.textContent='Enter a valid spread and confirm the scoring change.';errorBox.hidden=false;return}
    submitting=true;button.disabled=true;button.textContent='Updating…';
    try{
      const reason=$('#spreadReason').value.trim();
      if(demo){const history=game.spreadHistory||[];history.push({previous:original,spread:line,changedAt:new Date().toISOString(),changedBy:user?.name||'Commissioner',reason});Object.assign(game,{spread:line,spreadHistory:history,bookmaker:'Commissioner correction'});localStorage.setItem('sc-games',JSON.stringify(games))}
      else await api('admin/spread',{season:editSeason,week:editWeek,id:game.id,spread:line,expectedSpread:original,confirmed,reason});
      if(slateDraft?.key===`${user?.id||'demo'}:${editSeason}:${editWeek}`){slateDraft.items[game.id].spread=line;slateDraft.base[game.id].spread=line}
      if(!demo)await load();else render();$('#modal').close();toast('Published spread updated. Existing picks are preserved.');
    }catch(error){errorBox.textContent=error.message;errorBox.hidden=false}
    finally{submitting=false;button.disabled=false;button.textContent='Update published spread'}
  });
}
function spreadCorrectionNotice(game){
  const change=game.spreadHistory?.at(-1);if(!change)return '';
  const side=saved[game.id]||picks[game.id]||'home',oldLine=side==='away'?-change.previous:change.previous,newLine=side==='away'?-change.spread:change.spread;
  return `<div class="spread-correction-notice"><strong>Commissioner corrected the line</strong><span>${esc(game[side+'Abbr']||game[side])}: ${signed(oldLine)} → ${signed(newLine)} · ${esc(new Date(change.changedAt).toLocaleString())}</span><p>${locked(game)?'This game uses the corrected spread.':'Review your pick before kickoff. Your selected team has not changed.'}${change.reason?' '+esc(change.reason):''}</p></div>`;
}
function canUpdateManualGame(game){return !!game&&!!game.included&&(game.canUpdateManual===true||(demo&&game.source==='manual'&&Date.parse(game.kickoff)<=Date.now()))}
function manualLiveSnapshot(game){return Object.fromEntries(['status','awayScore','homeScore','manualQuarter','clock','manualUpdatedAt'].map(key=>[key,game[key]??null]))}
function updateManualLive(game){
  if(!game||!canUpdateManualGame(game)||user?.role!=='admin')return;
  const liveSeason=season,liveWeek=week,expected=manualLiveSnapshot(game),parts=(game.clock||'').split(':');
  const current=game.manualQuarter||(game.quarter>4?'OT':'Q'+(game.quarter||1));
  modal(`<h2>Update score / clock</h2><p>${esc(game.away)} at ${esc(game.home)}</p><form id="manualLiveForm"><div class="form-row"><label class="field">${esc(game.away)} score<input id="manualAwayScore" type="number" inputmode="numeric" min="0" max="200" step="1" required value="${game.awayScore??''}"></label><label class="field">${esc(game.home)} score<input id="manualHomeScore" type="number" inputmode="numeric" min="0" max="200" step="1" required value="${game.homeScore??''}"></label></div><label class="field">Game status<select id="manualLiveStatus">${[['live','In progress'],['final','Final'],['void','Void / canceled']].map(([value,name])=>`<option value="${value}" ${game.status===value?'selected':''} ${['final','void'].includes(game.status)&&game.status!==value?'disabled':''}>${name}</option>`).join('')}</select></label><label class="field">Quarter / period<select id="manualLiveQuarter">${[['Q1','1st quarter'],['Q2','2nd quarter'],['HT','Halftime'],['Q3','3rd quarter'],['Q4','4th quarter'],['OT','Overtime']].map(([value,name])=>`<option value="${value}" ${current===value?'selected':''}>${name}</option>`).join('')}</select></label><div class="form-row"><label class="field">Minutes remaining<input id="manualClockMinutes" type="number" inputmode="numeric" min="0" max="15" step="1" value="${esc(parts[0]||'')}"></label><label class="field">Seconds remaining<input id="manualClockSeconds" type="number" inputmode="numeric" min="0" max="59" step="1" value="${esc(parts[1]||'')}"></label></div><p class="form-status">Enter the clock you see. It stays at this value until the next manual update. Time is optional for halftime, overtime and final results. Scores update live projections; Final settles the game.</p><label class="spread-confirm"><input id="confirmManualFinal" type="checkbox"> Confirm if saving a final or void result.</label><div id="manualLiveError" class="form-error" role="alert" hidden></div><div class="form-actions"><button type="button" class="button" id="cancelManualLive">Cancel</button><button type="submit" class="button primary" id="saveManualLive">Save update</button></div></form>`);
  $('#cancelManualLive').onclick=()=>$('#modal').close();let saving=false;
  $('#manualLiveForm').addEventListener('submit',async event=>{
    event.preventDefault();if(saving)return;const box=$('#manualLiveError'),button=$('#saveManualLive');box.hidden=true;
    const status=$('#manualLiveStatus').value,manualQuarter=$('#manualLiveQuarter').value,confirmed=!!$('#confirmManualFinal').checked;
    const awayValue=$('#manualAwayScore').value,homeValue=$('#manualHomeScore').value,awayScore=Number(awayValue),homeScore=Number(homeValue);
    const minutes=$('#manualClockMinutes').value,seconds=$('#manualClockSeconds').value;
    let clock='';
    if(!awayValue||!homeValue||![awayScore,homeScore].every(value=>Number.isInteger(value)&&value>=0&&value<=200)){box.textContent='Enter both scores as whole numbers from 0 to 200.';box.hidden=false;return}
    if(status==='live'&&!['HT','OT'].includes(manualQuarter)){
      if(minutes===''||seconds===''||![Number(minutes),Number(seconds)].every(Number.isInteger)||Number(minutes)<0||Number(minutes)>15||Number(seconds)<0||Number(seconds)>59||(Number(minutes)===15&&Number(seconds)!==0)){box.textContent='Enter time remaining from 00:00 to 15:00.';box.hidden=false;return}
      clock=String(Number(minutes)).padStart(2,'0')+':'+String(Number(seconds)).padStart(2,'0');
    }
    if(status!=='live'&&!confirmed){box.textContent='Confirm the final or void result before saving.';box.hidden=false;return}
    saving=true;button.disabled=true;button.textContent='Saving…';
    try{
      if(demo){const label=status==='final'?'FINAL':status==='void'?'VOID':manualQuarter==='HT'?'Halftime':manualQuarter==='OT'?'Overtime':manualQuarter+' · '+clock;Object.assign(game,{status,awayScore,homeScore,manualQuarter,quarter:manualQuarter.startsWith('Q')?Number(manualQuarter[1]):manualQuarter==='OT'?5:null,clock,period:label,statusDetail:label,statusName:manualQuarter==='HT'&&status==='live'?'STATUS_HALFTIME':'',manualUpdatedAt:new Date().toISOString()});localStorage.setItem('sc-games',JSON.stringify(games));render()}
      else{await api('admin/game/live',{season:liveSeason,week:liveWeek,id:game.id,expected,status,awayScore,homeScore,manualQuarter,clock,confirmed});await load()}
      $('#modal').close();toast('Manual game update saved.');
    }catch(error){box.textContent=error.message;box.hidden=false}
    finally{saving=false;button.disabled=false;button.textContent='Save update'}
  });
}
function canEditManualGame(game){return game.canEditManual===true||(demo&&game.source==='manual')}
function localKickoffValue(value){const date=new Date(value);return Number.isFinite(date.getTime())?new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19):''}
function manualDetails(game){return Object.fromEntries(['kickoff','awayConference','homeConference','venue','venueLocation','awayLogoId','homeLogoId','awayRank','homeRank','awayRecord','homeRecord'].map(key=>[key,game[key]||'']))}
function manualTeamFactFields(game,prefix){return ['Away','Home'].map(side=>`<div class="form-row"><label class="field">${side} team ranking<input id="${prefix}${side}Rank" type="number" inputmode="numeric" min="1" max="999" step="1" placeholder="Unranked" value="${game[side.toLowerCase()+'Rank']??''}"></label><label class="field">${side} team record<input id="${prefix}${side}Record" type="text" maxlength="40" placeholder="e.g. 12-0 or 12-0-1" value="${esc(game[side.toLowerCase()+'Record']||'')}"></label></div>`).join('')}
function readManualTeamFacts(prefix){
  const values={};for(const side of ['Away','Home']){
    const rankValue=$('#'+prefix+side+'Rank').value.trim(),rank=rankValue===''?null:Number(rankValue),record=$('#'+prefix+side+'Record').value.trim().replace(/\s*[-–—]\s*/g,'-');
    if(rank!==null&&(!Number.isInteger(rank)||rank<1||rank>999))throw Error('Rankings must be whole numbers from 1 to 999, or blank for unranked.');
    if(record&&!/^[0-9]{1,3}-[0-9]{1,3}(?:-[0-9]{1,3})?$/.test(record))throw Error('Enter a record as wins-losses or wins-losses-ties, such as 12-0.');
    values[side.toLowerCase()+'Rank']=rank;values[side.toLowerCase()+'Record']=record;
  }return values;
}
function manualDetailFields(game,prefix){return `${manualTeamFactFields(game,prefix)}<div class="form-row"><label class="field">Away team league / conference<input id="${prefix}AwayConference" maxlength="120" placeholder="e.g. AHSAA 6A" value="${esc(game.awayConference||'')}"></label><label class="field">Home team league / conference<input id="${prefix}HomeConference" maxlength="120" placeholder="e.g. AHSAA 6A" value="${esc(game.homeConference||'')}"></label></div><div class="form-row"><label class="field">Venue / stadium<input id="${prefix}Venue" maxlength="200" value="${esc(game.venue||'')}"></label><label class="field">City / state<input id="${prefix}VenueLocation" maxlength="160" value="${esc(game.venueLocation||'')}"></label></div>`}
function editManualGame(game){
  if(!game||!canEditManualGame(game))return;
  const editSeason=season,editWeek=week,expected=manualDetails(game),timeLocked=locked(game),logos={changes:{},errors:{},sequence:{},pending:0};
  modal(`<h2>Edit game details</h2><p>${esc(game.away)} at ${esc(game.home)}</p><form id="manualDetailsForm"><label class="field">Kickoff (your local time)<input id="editManualKickoff" type="datetime-local" step="1" required value="${esc(localKickoffValue(game.kickoff))}" ${timeLocked?'disabled':''}></label><p class="form-status">${timeLocked?'Kickoff is locked. League/conference labels and location can still be corrected. Rankings and records can also be updated.':'The time uses your device’s time zone. Saved picks stay attached to this game.'}</p>${manualDetailFields(game,'editManual')}${teamLogoFields(game,'editManual',logos)}${game.included&&!timeLocked?'<label class="spread-confirm"><input id="confirmManualKickoff" type="checkbox"> If I change kickoff, I confirm saved picks will lock at the new time.</label>':''}<div id="manualDetailsError" class="form-error" role="alert" hidden></div><div class="form-actions"><button type="button" class="button" id="cancelManualDetails">Cancel</button><button type="submit" class="button primary" id="saveManualDetails">Save game details</button></div></form>`);
  bindTeamLogoUploads(game,'editManual',logos);
  $('#cancelManualDetails').onclick=()=>$('#modal').close();let saving=false;
  $('#manualDetailsForm').addEventListener('submit',async event=>{
    event.preventDefault();if(saving)return;
    const errorBox=$('#manualDetailsError'),button=$('#saveManualDetails');errorBox.hidden=true;const logoIssue=manualLogoIssue(logos);if(logoIssue){errorBox.textContent=logoIssue;errorBox.hidden=false;return}
    const entered=$('#editManualKickoff').value,date=new Date(entered);
    if(!timeLocked&&!Number.isFinite(date.getTime())){errorBox.textContent='Enter a valid kickoff time.';errorBox.hidden=false;return}
    let teamFacts;try{teamFacts=readManualTeamFacts('editManual')}catch(error){errorBox.textContent=error.message;errorBox.hidden=false;return}
    const values={...teamFacts,kickoff:timeLocked||entered===localKickoffValue(game.kickoff)?game.kickoff:date.toISOString(),awayConference:$('#editManualAwayConference').value.trim(),homeConference:$('#editManualHomeConference').value.trim(),venue:$('#editManualVenue').value.trim(),venueLocation:$('#editManualVenueLocation').value.trim()};
    const changed=Date.parse(values.kickoff)!==Date.parse(game.kickoff),confirmed=!!$('#confirmManualKickoff')?.checked;
    if(changed&&game.included&&!confirmed){errorBox.textContent='Confirm that saved picks will lock at the new kickoff time.';errorBox.hidden=false;return}
    if(changed&&date.getTime()<=Date.now()){errorBox.textContent='Choose a future kickoff time.';errorBox.hidden=false;return}
    saving=true;button.disabled=true;button.textContent='Saving…';
    try{
      if(demo){if(changed)game.kickoffHistory=[...(game.kickoffHistory||[]),{previous:game.kickoff,kickoff:values.kickoff,changedAt:new Date().toISOString()}];Object.assign(game,values);applyDemoTeamLogos(game,logos.changes);localStorage.setItem('sc-games',JSON.stringify(games));render()}
      else{await api('admin/game/update',{season:editSeason,week:editWeek,id:game.id,expected,...values,...logos.changes,confirmed});await load()}
      $('#modal').close();toast('Game details updated.');
    }catch(error){errorBox.textContent=error.message;errorBox.hidden=false}
    finally{saving=false;button.disabled=false;button.textContent='Save game details'}
  });
}
function kickoffCorrectionNotice(game){const change=game.kickoffHistory?.at(-1);return change?`<div class="spread-correction-notice"><strong>Kickoff updated</strong><span>${esc(new Date(change.kickoff).toLocaleString())} · Picks lock at the updated kickoff.</span></div>`:''}
function canDeleteManualGame(game){return !game.included&&!game.hasPicks&&(game.canDeleteManual===true||(demo&&game.source==='manual'))}
function deleteManualGame(game){
  if(!game||!canDeleteManualGame(game))return;
  const deleteSeason=season,deleteWeek=week;
  modal(`<h2>Delete unpublished game?</h2><p>${esc(game.away)} at ${esc(game.home)}</p><p>This permanently removes this manually added game from ${periodLabel(deleteWeek)}. It will also be removed from your draft selections.</p><div id="deleteGameError" class="form-error" role="alert" hidden></div><div class="form-actions"><button type="button" class="button" id="cancelDeleteGame">Cancel</button><button type="button" class="button primary" id="confirmDeleteGame">Delete game</button></div>`);
  $('#cancelDeleteGame').onclick=()=>$('#modal').close();let deleting=false;
  $('#confirmDeleteGame').onclick=async()=>{
    if(deleting)return;deleting=true;const button=$('#confirmDeleteGame');button.disabled=true;button.textContent='Deleting…';
    try{
      if(!demo)await api('admin/game/delete',{season:deleteSeason,week:deleteWeek,id:game.id});
      if(season===deleteSeason&&week===deleteWeek){
        games=games.filter(item=>item.id!==game.id);
        if(slateDraft?.key===`${user?.id||'demo'}:${deleteSeason}:${deleteWeek}`){delete slateDraft.items[game.id];delete slateDraft.base[game.id]}
      }
      if(demo){localStorage.setItem('sc-games',JSON.stringify(games));render()}else await load();
      $('#modal').close();toast('Unpublished game deleted.');
    }catch(error){const box=$('#deleteGameError');box.textContent=error.message;box.hidden=false}
    finally{deleting=false;button.disabled=false;button.textContent='Delete game'}
  };
}
function bindSlateBuilder(){
  document.querySelectorAll('[data-postseason-round]').forEach(input=>input.addEventListener('change',()=>{slateDraft.items[input.dataset.postseasonRound].postseasonRound=input.value;render()}));
  if(view!=='admin'||(!demo&&user?.role!=='admin'))return;
  document.querySelectorAll('[data-edit-game]').forEach(button=>button.onclick=()=>editManualGame(games.find(game=>game.id===button.dataset.editGame)));
  document.querySelectorAll('[data-delete-game]').forEach(button=>button.onclick=()=>deleteManualGame(games.find(game=>game.id===button.dataset.deleteGame)));
  bindTeamLogoUploads({},'newManual',newManualLogoState);
  $('#toggleManualSpreadSign')?.addEventListener('click',()=>{const input=$('#line'),value=input.value.trim();input.value=value.startsWith('-')?value.slice(1):'-'+value.replace(/^\+/, '');input.focus()});
  $('#notifyOnPublish')?.addEventListener('change',event=>{notifyOnPublish=event.target.checked});
  $('#textSlate')?.addEventListener('click',previewSlateTexts);
  $('#emailSlate')?.addEventListener('click',()=>previewSlateEmail());
  $('#retrySlateEmails')?.addEventListener('click',()=>previewSlateEmail(true));
  document.querySelectorAll('[data-edit-spread]').forEach(button=>button.onclick=()=>editPublishedSpread(games.find(game=>game.id===button.dataset.editSpread)));
  $('#slateSearch')?.addEventListener('input',event=>{
    const position=event.target.selectionStart;slateFilters.search=event.target.value;render();
    const input=$('#slateSearch');input.focus();if(position!==null)input.setSelectionRange(position,position);
  });
  $('#slateConference')?.addEventListener('change',event=>{slateFilters.conference=event.target.value;render()});
  $('#slateRanking')?.addEventListener('change',event=>{slateFilters.ranking=event.target.value;render()});
  $('#slateConferenceOnly')?.addEventListener('change',event=>{slateFilters.conferenceOnly=event.target.checked;render()});
  $('#clearSlateFilters')?.addEventListener('click',()=>{slateFilters={search:'',conference:'all',ranking:'all',conferenceOnly:false,view:slateFilters.view};render()});
  document.querySelectorAll('[data-slate-view]').forEach(button=>button.onclick=()=>{slateFilters.view=button.dataset.slateView;render()});
  document.querySelectorAll('[data-include]').forEach(input=>input.addEventListener('change',()=>{setSlateSelection([input.dataset.include],input.checked);render()}));
  document.querySelectorAll('[data-spread]').forEach(input=>input.addEventListener('input',()=>{
    const value=input.value===''?null:Number(input.value);
    const valid=value===null||(Number.isFinite(value)&&Math.abs(value)<=100);
    input.setCustomValidity(valid?'':'Enter a spread between -100 and 100.');
    const item=slateDraft.items[input.dataset.spread],game=games.find(game=>game.id===input.dataset.spread);
    item.spread=value;if(value===null||!valid)item.included=false;
    const checkbox=$(`[data-include="${input.dataset.spread}"]`);
    checkbox.checked=item.included;checkbox.disabled=locked(game)||(game.included&&game.hasPicks)||(!item.included&&!canSelectSlateGame(game));
    const changed=slateHasChanges(),selected=games.filter(game=>slateDraft.items[game.id].included).length;
    $('#slateSelectedCount').textContent=selected;$('#slateSelectedFooter').textContent=`${selected} games selected`;
    $('#slateDraftStatus').textContent=slateHasInvalidSpread()?'Fix invalid spreads before publishing':changed?'● Unpublished changes':'✓ Slate is up to date';$('#slateDraftStatus').classList.toggle('pending',changed);
    $('#saveSlate').disabled=!changed||slateHasInvalidSpread();$('#discardSlate').disabled=!changed;
    $('[data-slate-view="selected"]').textContent=`Your slate (${selected})`;
    const visible=filteredSlateGames(),addable=visible.filter(game=>!slateDraft.items[game.id].included&&canSelectSlateGame(game)).length,removable=visible.filter(game=>slateDraft.items[game.id].included&&canRemoveSlateGame(game)).length;
    $('#addVisible').textContent=`Add visible (${addable})`;$('#addVisible').disabled=!addable;$('#removeVisible').textContent=`Remove visible (${removable})`;$('#removeVisible').disabled=!removable;
    input.closest('.slate-row').classList.toggle('in-slate',item.included);
  }));
  $('#addVisible')?.addEventListener('click',()=>{const count=setSlateSelection(filteredSlateGames().map(game=>game.id),true);render();toast(`${count} games added to your draft slate.`)});
  $('#removeVisible')?.addEventListener('click',()=>{const count=setSlateSelection(filteredSlateGames().map(game=>game.id),false);render();toast(`${count} games removed from your draft slate. Protected games were kept.`)});
  $('#discardSlate')?.addEventListener('click',()=>{slateDraft=null;render();toast('Unpublished changes discarded.')});
  $('#saveSlate')?.addEventListener('click',async event=>{
    if(slateHasInvalidSpread())return toast('Enter valid spreads between -100 and 100 before publishing.');
    const changes=slateChanges();if(!changes.length)return;
    event.target.disabled=true;event.target.textContent='Publishing…';
    try{
      if(demo){for(const game of games){const item=changes.find(item=>item.id===game.id);if(item)Object.assign(game,item)}localStorage.setItem('sc-games',JSON.stringify(games));slateDraft=null;render()}
      else{const result=await api('admin/slate',{season,week,games:changes,notifyMembers:!!notificationAdmin?.emailReady&&notifyOnPublish});slateDraft=null;await load();if(result.notificationWarning)return toast('Slate published. '+result.notificationWarning);if(result.campaign)return toast('Weekly slate published. Email notification status is shown below.')}
      toast('Weekly slate published. Players can now pick these games.');
    }catch(error){toast(error.message);render()}
  });
}
function showInvitation(code,name,delivery='link'){
  const link=new URL('/',location.origin);link.searchParams.set('invite',code);
  const message=`You're invited to Saturday Club by 4th & Soul. Join our college football pick'em league: ${link.href} This invitation is single-use and expires in 7 days.`;
  const email='mailto:?'+new URLSearchParams({subject:'Join Saturday Club',body:`Hi ${name},\n\n${message}`}).toString().replace(/\+/g,'%20');
  const sms='sms:'+(/iPad|iPhone|iPod/.test(navigator.userAgent)?'&':'?')+'body='+encodeURIComponent(message);
  $('#inviteResult').innerHTML=`<div class="invitation-share">${delivery==='email'?'<p role="status">Email service accepted your invitation. Delivery may take a moment.</p>':''}<p>Invitation for <strong>${esc(name)}</strong> · Single use · Expires in 7 days</p><label class="field">Invitation link<input id="inviteLink" readonly value="${esc(link.href)}"></label><div class="social-buttons"><button type="button" class="button" id="copyInvite">Copy link</button><a class="button" href="${esc(email)}">Email invitation</a><a class="button" href="${esc(sms)}">Text invitation</a></div><p class="form-status">Email and text open a prefilled message in your own app. Choose the recipient and send it there. You can also share the registration code: ${esc(code)}</p></div>`;
  $('#copyInvite').onclick=async()=>{
    try{await navigator.clipboard.writeText(link.href);toast('Invitation link copied.')}
    catch(error){$('#inviteLink').focus();$('#inviteLink').select();toast('Select and copy the invitation link.')}
  };
}
function rememberInvite(code){
  pendingInviteCode=code;
  try{if(code)sessionStorage.setItem('sc-pending-invite',code);else sessionStorage.removeItem('sc-pending-invite')}catch(error){}
}
function readInvitation(){
  if(!location.search)return false;
  const url=new URL(location.href),code=url.searchParams.get('invite');
  if(!code)return false;
  rememberInvite(code.slice(0,200));url.searchParams.delete('invite');
  window.history.replaceState(null,'',url.pathname+url.search+url.hash);
  return true;
}
async function socialControls(){
  const container=$('#socialOptions');
  if(!container||demo)return;
  try{
    const data=await api('auth/providers');
    if($('#socialOptions')!==container)return;
    container.innerHTML=data.providers?.length?`<p class="social-caption">${user?'Connect a sign-in method to your existing league account.':'New members need an invitation. Returning members can continue with a connected account.'}</p><div class="social-buttons">${data.providers.map(p=>`<button type="button" class="button social-button" data-social="${esc(p.id)}" ${p.connected?'disabled':''}>${p.connected?'Connected to':user?'Connect':'Continue with'} ${esc(p.name)}</button>`).join('')}</div>`:'';
    container.querySelectorAll('[data-social]').forEach(button=>button.addEventListener('click',async()=>{
      const errorBox=$('#socialError');errorBox.hidden=true;
      container.querySelectorAll('button').forEach(b=>b.disabled=true);
      button.textContent='Connecting…';
      try{
        const code=$('#loginForm')?.elements.code.value.trim()||'';
        if(!user)rememberInvite(code);
        const result=await api('auth/start',{provider:button.dataset.social,code},{timeoutMs:15000});
        window.location.assign(result.url);
      }catch(error){errorBox.textContent=error.message;errorBox.hidden=false;errorBox.focus();await socialControls()}
    }));
  }catch(error){container.innerHTML='<p class="form-status">Social sign-in is unavailable right now. Please try again later.</p>'}
}
function handleAuthReturn(){
  if(passwordResetToken){resetPasswordModal();return}
  if(pendingInviteCode&&!user)accountModal();
  if(!location.search)return;
  const url=new URL(location.href),error=url.searchParams.get('auth_error'),success=url.searchParams.has('auth_success');
  if(!error&&!success)return;
  url.searchParams.delete('auth_error');url.searchParams.delete('auth_success');
  window.history.replaceState(null,'',url.pathname+url.search+url.hash);
  if(error){
    accountModal();
    const messages={expired:'This sign-in attempt expired or was already used. Please try again.',cancelled:'Sign-in was cancelled. Your invitation has not been used.',invite:'A valid, unused invitation is required to join Saturday Club.',email:'Your provider must share an email address to create your account.',existing:'This email already has a league account. Sign in with your existing method, then connect this provider from your account.',disabled:'This league account is disabled. Contact your commissioner.',link:'Sign in to the original league account again before connecting this provider.',connected:'This provider account is already connected to another league account.'};
    const box=$('#socialError');box.textContent=messages[error]||'We could not verify your provider account. Please try again.';box.hidden=false;box.focus();
  }else if(!user){
    accountModal();const box=$('#socialError');box.textContent='Your league session could not be opened. Allow cookies for this site, check your connection, and try signing in again.';box.hidden=false;box.focus();
  }else{rememberInvite('');toast('You’re connected. Welcome to the Club.');}
}
function readPasswordReset(){
  if(!location.hash?.startsWith('#reset-password='))return;
  passwordResetToken=location.hash.slice('#reset-password='.length).slice(0,200);
  const url=new URL(location.href);url.hash='';window.history.replaceState(null,'',url.pathname+url.search);
}
function forgotPasswordModal(email=''){
  modal(`<h2>Reset your password.</h2><p>Enter your league email. If an active account matches, we’ll email a link that expires in 30 minutes.</p><form id="forgotForm"><label class="field">Email<input name="email" type="email" autocomplete="email" value="${esc(email)}" maxlength="254" required></label><div id="forgotError" class="form-error" role="alert" tabindex="-1" hidden></div><p id="forgotStatus" class="form-status" role="status" aria-live="polite"></p><div class="form-actions"><button type="submit" class="button primary" id="sendReset">Send reset link</button><button type="button" class="button" id="backToSignin">Back to sign in</button></div></form><p class="form-status">Your password stays the same until you use the link. <a href="/privacy.html">Privacy &amp; security</a> · <a href="/terms.html" target="_blank" rel="noopener">Terms of service</a></p>`);
  $('#backToSignin').onclick=accountModal;
  const form=$('#forgotForm'),button=$('#sendReset');let submitting=false;
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(submitting)return;submitting=true;button.disabled=true;button.textContent='Sending…';$('#forgotError').hidden=true;
    try{const result=await api('password/forgot',{email:form.elements.email.value.trim()},{timeoutMs:15000});$('#forgotStatus').textContent=result.message;button.textContent='Request another link'}
    catch(error){const box=$('#forgotError');box.textContent=error.message;box.hidden=false;box.focus();button.textContent='Send reset link'}
    finally{submitting=false;button.disabled=false}
  });
}
function resetPasswordModal(){
  modal(`<h2>Choose a new password.</h2><p>Use a unique password or passphrase of 12 to 256 characters. Updating it signs your account out on all devices.</p><form id="resetForm"><label class="field">New password<input id="resetPassword" name="password" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label><br><label class="field">Confirm new password<input id="resetConfirmation" name="confirm" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label><button type="button" class="button password-toggle reset-toggle" id="toggleResetPassword" aria-controls="resetPassword resetConfirmation" aria-pressed="false">Show passwords</button><div id="resetError" class="form-error" role="alert" tabindex="-1" hidden></div><div class="form-actions"><button type="submit" class="button primary" id="saveNewPassword">Update password</button><button type="button" class="button" id="requestNewReset">Request a new link</button></div></form><p class="form-status">The reset link works once. If you refresh this page, reopen the link from your email.</p>`);
  const form=$('#resetForm'),button=$('#saveNewPassword');let submitting=false;
  $('#requestNewReset').onclick=()=>{passwordResetToken='';forgotPasswordModal()};
  $('#toggleResetPassword').onclick=()=>{
    const show=form.elements.password.type==='password';form.elements.password.type=show?'text':'password';form.elements.confirm.type=show?'text':'password';
    $('#toggleResetPassword').textContent=show?'Hide passwords':'Show passwords';$('#toggleResetPassword').setAttribute('aria-pressed',String(show));
  };
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(submitting)return;
    const errorBox=$('#resetError');errorBox.hidden=true;
    if(form.elements.password.value!==form.elements.confirm.value){errorBox.textContent='Your passwords do not match.';errorBox.hidden=false;errorBox.focus();return}
    submitting=true;button.disabled=true;button.textContent='Updating…';
    try{
      await api('password/reset',{token:passwordResetToken,password:form.elements.password.value},{timeoutMs:15000});
      passwordResetToken='';rememberInvite('');await load();accountModal();$('#loginStatus').textContent='Password updated. Sign in with your new password.';
    }catch(error){errorBox.textContent=error.message;errorBox.hidden=false;errorBox.focus()}
    finally{submitting=false;button.disabled=false;button.textContent='Update password'}
  });
}
function accountModal(){
  if(user&&!demo){
    modal(`<h2 id="profileHeading">${esc(user.name)}</h2><p>You’re signed in as a ${esc(user.role)}.</p><button type="button" class="button" id="editName">Edit name</button><form id="profileForm" class="profile-edit" hidden><label class="field">Display name<input name="name" autocomplete="nickname" maxlength="80" value="${esc(user.name)}" required aria-describedby="profileHelp"></label><p id="profileHelp" class="form-status">This is the name your friends see in standings and pick lists. You can use a nickname.</p><div id="profileError" class="form-error" role="alert" tabindex="-1" hidden></div><div class="form-actions"><button type="submit" class="button primary" id="saveName">Save name</button><button type="button" class="button" id="cancelName">Cancel</button></div></form><p id="profileStatus" class="form-status" role="status" aria-live="polite"></p><p class="form-status"><a href="/privacy.html" target="_blank" rel="noopener">Privacy &amp; security</a> · <a href="/terms.html" target="_blank" rel="noopener">Terms of service</a></p><form id="emailPreferences" class="email-preferences"><h3>Notification preferences</h3><label><input id="slateEmailsEnabled" type="checkbox" ${user.slateEmails!==false?'checked':''}> Email me when a weekly slate is published</label><label><input id="slateTextsEnabled" type="checkbox" ${user.slateTexts===true?'checked':''}> Text me weekly slate reminders</label><label class="field phone-preference" for="notificationPhone">Mobile number (include country code)</label><input id="notificationPhone" type="tel" autocomplete="tel" maxlength="40" placeholder="+1 555 123 4567" value="${esc(user.phone||'')}" aria-describedby="textPreferenceHelp"><p id="textPreferenceHelp" class="form-status">Optional. By checking texts and saving, you agree to receive league reminders from your commissioner. Your number is shared with the commissioner only when preparing a reminder. Texts are sent manually, not automatically. Message and data rates may apply. Turn texts off here at any time; you can also clear your number. Email and text choices are independent. Password reset and invitation emails are separate.</p><button type="submit" class="button" id="saveEmailPreferences">Save notification preferences</button><p id="emailPreferenceStatus" class="form-status" role="status"></p></form><div id="socialOptions"></div><div id="socialError" class="form-error" role="alert" tabindex="-1" hidden></div><button class="button" id="logout">Sign out</button>`);
    const profile=$('#profileForm');let savingName=false;
    $('#editName').onclick=()=>{profile.hidden=false;$('#editName').hidden=true;$('#profileStatus').textContent='';profile.elements.name.focus()};
    $('#cancelName').onclick=()=>{if(savingName)return;profile.hidden=true;$('#editName').hidden=false;profile.elements.name.value=user.name;$('#profileError').hidden=true};
    profile.addEventListener('submit',async event=>{
      event.preventDefault();if(savingName)return;savingName=true;let nameSaved=false;
      const button=$('#saveName'),error=$('#profileError');button.disabled=true;$('#cancelName').disabled=true;button.textContent='Saving…';error.hidden=true;profile.setAttribute('aria-busy','true');
      try{
        const result=await api('profile',{name:profile.elements.name.value},{timeoutMs:15000});nameSaved=true;
        user={...user,name:result.user.name};await load({requireUser:true});
        $('#profileHeading').textContent=user.name;profile.elements.name.value=user.name;profile.hidden=true;$('#editName').hidden=false;$('#profileStatus').textContent='Your name is updated.';
      }catch(failure){error.textContent=nameSaved?'Your name was saved, but the league could not refresh. Refresh the page to see the update.':failure.message;error.hidden=false;error.focus()}
      finally{savingName=false;button.disabled=false;$('#cancelName').disabled=false;button.textContent='Save name';profile.removeAttribute('aria-busy')}
    });
    let savingPreferences=false;
    $('#emailPreferences').addEventListener('submit',async event=>{
      event.preventDefault();if(savingPreferences)return;savingPreferences=true;const button=$('#saveEmailPreferences');button.disabled=true;
      try{const result=await api('profile/notifications',{slateEmails:$('#slateEmailsEnabled').checked,slateTexts:$('#slateTextsEnabled').checked,phone:$('#notificationPhone').value});user.slateEmails=result.slateEmails;user.slateTexts=result.slateTexts;user.phone=result.phone;$('#notificationPhone').value=result.phone;$('#emailPreferenceStatus').textContent='Notification preferences saved.'}
      catch(error){$('#emailPreferenceStatus').textContent=error.message}finally{savingPreferences=false;button.disabled=false}
    });
    if(!demo)socialControls();
    $('#logout').onclick=()=>guardPickChanges(async()=>{await api('logout',{});$('#modal').close();await load()});return;
  }
  modal(`<h2>${demo?'Welcome to the Club.':'Sign in to Saturday Club.'}</h2><p>${demo?'This hosted preview uses sample data. Shared accounts are available when you run the included AWS backend.':'Sign in with your league account, or enter an invite code to create one.'}</p>${!demo?`<form id="loginForm"><label class="field">Email<input name="email" type="email" autocomplete="username" required></label><br><div class="password-field"><label class="field" for="loginPassword">Password</label><div class="password-controls"><input id="loginPassword" name="password" type="password" autocomplete="current-password" minlength="10" required><button type="button" class="button password-toggle" id="togglePassword" aria-controls="loginPassword" aria-pressed="false">Show password</button></div></div><br><label class="field">Invite code (new members only)<input name="code" autocomplete="off"></label><p class="form-status"><a href="/privacy.html" target="_blank" rel="noopener">Privacy &amp; security</a> · <a href="/terms.html" target="_blank" rel="noopener">Terms of service</a></p><div id="socialOptions"></div><div id="socialError" class="form-error" role="alert" tabindex="-1" hidden></div><div id="loginError" class="form-error" role="alert" tabindex="-1" hidden></div><div class="form-actions"><button type="submit" class="button primary" id="loginSubmit">Sign in</button></div><p id="loginStatus" class="form-status" role="status" aria-live="polite"></p><button type="button" class="text-button" id="forgotPassword">Forgot password?</button></form>`:'<button class="button primary" id="demoContinue">Explore the demo</button>'}`);
  $('#demoContinue')?.addEventListener('click',()=>$('#modal').close());
  const form=$('#loginForm');
  if(demo||!form)return;
  $('#forgotPassword').addEventListener('click',()=>forgotPasswordModal(form.elements.email.value.trim()));
  $('#togglePassword').addEventListener('click',()=>{
    const input=form.elements.password,button=$('#togglePassword'),show=input.type==='password';
    input.type=show?'text':'password';button.textContent=show?'Hide password':'Show password';button.setAttribute('aria-pressed',String(show));
  });
  if(pendingInviteCode)form.elements.code.value=pendingInviteCode;
  socialControls();
  let submitting=false;
  const button=$('#loginSubmit'),errorBox=$('#loginError'),status=$('#loginStatus');
  const label=()=>form.elements.code.value.trim()?'Create account':'Sign in';
  button.textContent=label();
  form.elements.code.addEventListener('input',()=>{if(!submitting)button.textContent=label()});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submitting)return;
    submitting=true;button.disabled=true;form.setAttribute('aria-busy','true');
    errorBox.hidden=true;errorBox.textContent='';
    const data=Object.fromEntries(new FormData(form));
    data.email=data.email.trim();data.code=data.code.trim();
    button.textContent=data.code?'Creating account…':'Signing in…';status.textContent=button.textContent;
    try{
      await api(data.code?'register':'login',data,{timeoutMs:15000});
      status.textContent='Opening your league…';
      await load({requireUser:true});
      rememberInvite('');
      $('#modal').close();
      toast('You’re signed in. Welcome to the Club.');
    }catch(error){
      errorBox.textContent=error.message;errorBox.hidden=false;status.textContent='';errorBox.focus();
    }finally{
      submitting=false;button.disabled=false;button.textContent=label();form.removeAttribute('aria-busy');
    }
  });
}
$('#account').onclick=accountModal;$('#mobileAccount')?.addEventListener('click',accountModal);$('#rules').onclick=()=>modal('<h2>A simple game. A long season.</h2><p>Choose either team against the commissioner’s fixed point spread. Covers: regular season 1 point; bowls 1.5; CFP first round and quarterfinals 2; semifinals 2.5; national championship 3. Push: 0.5 points. Miss or no pick: 0 points.</p><p>Each game locks at kickoff. Feed lines freeze when published. Commissioners may correct a spread before kickoff; corrections are shown on the game card. Canceled games are void. Final scores determine standings; after the national championship finishes, tied postseason and season points use the lowest combined absolute error in the two predicted championship scores. Identical errors share a rank; missing predictions come last among tied points.</p>');$('#season').onchange=()=>{const nextSeason=parseInt($('#season').value);$('#season').value=season+' season';if(nextSeason!==season)guardPickChanges(()=>{season=nextSeason;$('#season').value=season+' season';if(demo){picks={};saved={};games=[];render()}else load()})};window.onhashchange=()=>{readPasswordReset();render();if(passwordResetToken)resetPasswordModal()};if(serverBacked){$('#connection').textContent='● CONNECTING';$('#profileName').innerHTML='Sign in<small>Join your friends</small>'}try{pendingInviteCode=sessionStorage.getItem('sc-pending-invite')||''}catch(error){}readPasswordReset();initializePeriod();setInterval(refreshLive,5000);document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState!=='hidden')refreshLive()});window.addEventListener?.('online',refreshLive);
