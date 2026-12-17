"""Saturday Club: portable WSGI application, SQLite persistence, public feed adapters."""
import os, io, re, base64, warnings, json, sqlite3, hashlib, secrets, hmac, time, datetime, urllib.request, urllib.parse, threading, math
from pathlib import Path
from http.cookies import SimpleCookie
from PIL import Image, UnidentifiedImageError
import social_auth
import invitations
import password_reset
import notifications
BASE=Path(__file__).parent
SCORE_REFRESH_SECONDS=15
DB=os.getenv('DATABASE_PATH',str(BASE/'data'/'club.db'))
CONFERENCES={'1': 'ACC', '4': 'Big 12', '5': 'Big Ten', '8': 'SEC', '9': 'Pac-12', '12': 'Conference USA', '15': 'MAC', '17': 'Mountain West', '18': 'FBS Independents', '37': 'Sun Belt', '151': 'American'}
SECURE=os.getenv('COOKIE_SECURE','true').lower()=='true'
SCHEMA='''
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT NOT NULL,expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS invites(code TEXT PRIMARY KEY,name TEXT NOT NULL,expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS games(id TEXT NOT NULL,season INTEGER NOT NULL,week INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(id,season,week));
CREATE TABLE IF NOT EXISTS team_logos(id TEXT PRIMARY KEY,png BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS picks(user_id TEXT NOT NULL,game_id TEXT NOT NULL,season INTEGER NOT NULL,week INTEGER NOT NULL,side TEXT NOT NULL,PRIMARY KEY(user_id,game_id,season,week));
CREATE TABLE IF NOT EXISTS pick_submissions(user_id TEXT NOT NULL,season INTEGER NOT NULL,week INTEGER NOT NULL,saved_at REAL NOT NULL,PRIMARY KEY(user_id,season,week));
CREATE TABLE IF NOT EXISTS championship_predictions(user_id TEXT NOT NULL,season INTEGER NOT NULL,game_id TEXT NOT NULL,away_score INTEGER NOT NULL,home_score INTEGER NOT NULL,PRIMARY KEY(user_id,season,game_id));
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
'''
def db():
    Path(DB).parent.mkdir(parents=True,exist_ok=True)
    c=sqlite3.connect(DB,timeout=20);os.chmod(DB,0o600);c.row_factory=sqlite3.Row;c.execute('PRAGMA journal_mode=WAL')
    for suffix in ('-wal','-shm'):
        try:os.chmod(DB+suffix,0o600)
        except FileNotFoundError:pass
    return c
def pw_hash(password,salt=None):
    salt=salt or secrets.token_hex(16)
    return salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1).hex()
def verify(password,hashed):return hmac.compare_digest(pw_hash(password,hashed.split(':')[0]),hashed)
def initialize():
    with db() as c:
        c.executescript(SCHEMA + social_auth.SCHEMA + password_reset.SCHEMA + notifications.SCHEMA)
        email=os.getenv('ADMIN_EMAIL');password=os.getenv('ADMIN_PASSWORD')
        if not c.execute('SELECT 1 FROM users LIMIT 1').fetchone() and email and password:
            if len(password)<12:raise ValueError('ADMIN_PASSWORD must be at least 12 characters')
            c.execute('INSERT INTO users VALUES(?,?,?,?,?,1)',(secrets.token_hex(12),os.getenv('ADMIN_NAME','Commissioner'),email.lower(),pw_hash(password),'admin'))
def now_iso():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def weekly_pick_status(c,games,season,week):
    published=[g for g in games if g.get('included') and g.get('status')!='void']
    ids={g['id'] for g in published}
    counts={}
    for row in c.execute('SELECT user_id,game_id FROM picks WHERE season=? AND week=?',(season,week)):
        if row['game_id'] in ids:counts[row['user_id']]=counts.get(row['user_id'],0)+1
    saves={row['user_id']:row['saved_at'] for row in c.execute('SELECT user_id,saved_at FROM pick_submissions WHERE season=? AND week=?',(season,week))}
    members=[{'id':row['id'],'name':row['name'],'savedCount':counts.get(row['id'],0),'lastSavedAt':saves.get(row['id'])} for row in c.execute('SELECT id,name FROM users WHERE active=1 ORDER BY name COLLATE NOCASE,id')]
    starts=[kickoff(g) for g in published if kickoff(g)>0]
    return {'season':season,'week':week,'gameCount':len(published),'firstKickoff':min(starts) if starts else None,'firstGameStarted':any(locked(g) for g in published),'members':members}

def kickoff(g):
    value=g.get('kickoff')
    if not isinstance(value,str):return 0
    try:return datetime.datetime.fromisoformat(value.replace('Z','+00:00')).timestamp()
    except (KeyError,ValueError,TypeError):return 0
def locked(g):return g.get('status')!='scheduled' or kickoff(g)<=time.time()
def game_rows(c,season,week=None):
    if week is None:rows=c.execute('SELECT data FROM games WHERE season=?',(season,))
    else:rows=c.execute('SELECT data FROM games WHERE season=? AND week=?',(season,week))
    return [json.loads(r['data']) for r in rows]
def is_manual_game(g):
    # Existing manual games used server-generated 24-character hex IDs; ESPN IDs are numeric.
    ident=str(g.get('id',''))
    return g.get('source')=='manual' or (not g.get('source') and len(ident)==24 and all(char in '0123456789abcdef' for char in ident))
MANUAL_DETAIL_LIMITS={'awayConference':120,'homeConference':120,'venue':200,'venueLocation':160}
def manual_details(g):
    return {key:g.get(key) or '' for key in ('kickoff',*MANUAL_DETAIL_LIMITS,'awayLogoId','homeLogoId','awayRank','homeRank','awayRecord','homeRecord')}
def validate_manual_details(data):
    details={}
    for key,maximum in MANUAL_DETAIL_LIMITS.items():
        value=data.get(key,'')
        if not isinstance(value,str) or len(value)>maximum or any(ord(char)<32 or ord(char)==127 for char in value):raise Problem('Enter valid league/conference and location text.')
        details[key]=value.strip()
    for side in ('away','home'):
        rank_key=side+'Rank';record_key=side+'Record'
        if rank_key in data:
            rank=data[rank_key]
            if rank is None or rank=='':details[rank_key]=None
            elif isinstance(rank,bool) or not isinstance(rank,int) or not 1<=rank<=999:raise Problem('Rankings must be whole numbers from 1 to 999, or blank for unranked.')
            else:details[rank_key]=rank
        if record_key in data:
            value=data[record_key]
            if not isinstance(value,str) or len(value)>40:raise Problem('Enter a record as wins-losses or wins-losses-ties, such as 12-0.')
            value=re.sub(r'\s*[-–—]\s*','-',value.strip())
            if value and not re.fullmatch(r'[0-9]{1,3}-[0-9]{1,3}(?:-[0-9]{1,3})?',value):raise Problem('Enter a record as wins-losses or wins-losses-ties, such as 12-0.')
            details[record_key]=value
    return details
def normalize_team_logo(value):
    if not isinstance(value,str) or not value.startswith('data:image/png;base64,') or len(value)>410000:raise Problem('Choose a PNG, JPEG or WebP image using the upload control.')
    try:
        raw=base64.b64decode(value.split(',',1)[1],validate=True)
        if len(raw)>300000:raise ValueError()
        with warnings.catch_warnings():
            warnings.simplefilter('error',Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw),formats=['PNG']) as original:
                if original.width<1 or original.height<1 or original.width*original.height>1048576:raise ValueError()
                original.load();image=original.convert('RGBA');image.thumbnail((256,256),Image.Resampling.LANCZOS)
            image.info.clear();output=io.BytesIO();image.save(output,format='PNG');return output.getvalue()
    except (ValueError,OSError,UnidentifiedImageError,Image.DecompressionBombWarning,Image.DecompressionBombError):raise Problem('That image could not be read. Choose a valid PNG, JPEG or WebP image.') from None

def apply_team_logos(c,g,data):
    for side in ('away','home'):
        key=side+'Logo'
        if key not in data:continue
        value=data[key]
        if value is None:g.pop(side+'LogoId',None)
        else:
            png=normalize_team_logo(value);ident=hashlib.sha256(png).hexdigest()
            c.execute('INSERT OR IGNORE INTO team_logos VALUES(?,?)',(ident,png));g[side+'LogoId']=ident
        g.pop(key,None);g.pop(side+'LogoData',None)

def prune_team_logos(c,ids):
    ids={ident for ident in ids if ident}
    if not ids:return
    used=set()
    for row in c.execute('SELECT data FROM games'):
        game=json.loads(row['data']);used.update(game.get(side+'LogoId') for side in ('away','home'))
    for ident in ids-used:c.execute('DELETE FROM team_logos WHERE id=?',(ident,))

def manual_live_snapshot(g):
    return {key:g.get(key) for key in ('status','awayScore','homeScore','manualQuarter','clock','manualUpdatedAt')}
def put_game(c,g,season,week):
    if week==POSTSEASON_WEEK:
        g.setdefault('postseasonRound','bowl')
        if not isinstance(g['postseasonRound'],str) or g['postseasonRound'] not in POSTSEASON_VALUES:raise Problem('Choose a valid postseason round.')
    else:g.pop('postseasonRound',None)
    c.execute('INSERT OR REPLACE INTO games VALUES(?,?,?,?)',(g['id'],season,week,json.dumps(g)))
def revealed_game_picks(c,games,season,week,at=None):
    # Disclose only published games that have actually reached their lock time.
    # A canceled future game or a missing kickoff must not reveal upcoming picks.
    at=time.time() if at is None else at
    eligible={g['id'] for g in games if g.get('included') and (g.get('status') in ('live','final') or 0<kickoff(g)<=at)}
    if not eligible:return {}
    roster=sorted([dict(row) for row in c.execute('SELECT id,name FROM users')],key=lambda row:(row['name'].casefold(),row['id']))
    selected={gid:{} for gid in eligible}
    for row in c.execute('SELECT game_id,user_id,side FROM picks WHERE season=? AND week=?',(season,week)):
        if row['game_id'] in eligible and row['side'] in ('away','home'):selected[row['game_id']][row['user_id']]=row['side']
    result={}
    for gid in eligible:
        groups={'away':[],'home':[],'none':[]}
        for member in roster:groups[selected[gid].get(member['id'],'none')].append(member)
        result[gid]=groups
    return result

def points(g,side,include_live=False):
    statuses=('final','live') if include_live else ('final',)
    if g.get('status') not in statuses or g.get('spread') is None or not g.get('included'):return None
    if g.get('homeScore') is None or g.get('awayScore') is None:return None
    margin=g['homeScore']+g['spread']-g['awayScore']
    return .5 if margin==0 else int((side=='home' and margin>0)or(side=='away' and margin<0))
POSTSEASON_VALUES={'bowl':1.5,'cfp':2,'semifinal':2.5,'championship':3}
def game_value(game):return POSTSEASON_VALUES.get(game.get('postseasonRound'),1)
def awarded_points(game,grade):return game_value(game) if grade==1 else grade

def postseason_round(event):
    comp=event.get('competitions',[{}])[0]
    title=' '.join(str(n.get('headline','')) for n in comp.get('notes',[])).casefold()
    if 'national championship' in title:return 'championship'
    if 'semifinal' in title or 'semi-final' in title:return 'semifinal'
    if 'college football playoff' in title or event.get('_cfp'):return 'cfp'
    return 'bowl'

def championship_game(c,season):
    games=[g for g in game_rows(c,season,POSTSEASON_WEEK) if g.get('included') and g.get('postseasonRound')=='championship' and g.get('status')!='void']
    return games[0] if len(games)==1 else None

def championship_state(c,season,uid):
    game=championship_game(c,season)
    if not game:return None
    own=c.execute('SELECT away_score,home_score FROM championship_predictions WHERE user_id=? AND season=? AND game_id=?',(uid,season,game['id'])).fetchone()
    return {'game':{k:game.get(k) for k in ('id','home','away','kickoff','status','homeScore','awayScore')},'locked':locked(game),'prediction':{'awayScore':own['away_score'],'homeScore':own['home_score']} if own else None}

def ranked(rows,key):
    def tie(row):return row.get('tiebreakError') if row.get('tiebreakError') is not None else float('inf')
    ordered=sorted(rows,key=lambda row:(-row[key],tie(row),row['name'].casefold(),row['id']))
    previous=None;rank=0
    for index,row in enumerate(ordered,1):
        value=(row[key],tie(row))
        if value!=previous:rank=index
        row['rank']=rank;previous=value
    return ordered
def standings(c,season,include_live=False,week=None):
    # Optional week limits both saved games and picks to the same period.
    clause=' AND week=?' if week is not None else ''
    args=(season,week) if week is not None else (season,)
    gs={(row['id'],row['week']):json.loads(row['data']) for row in c.execute('SELECT id,week,data FROM games WHERE season=?'+clause,args)}
    rows={u['id']:{**dict(u),'wins':0,'losses':0,'pushes':0,'points':0} for u in c.execute('SELECT id,name FROM users')}
    live={uid:{'livePoints':0,'liveWins':0,'liveLosses':0,'livePushes':0,'livePicks':0} for uid in rows}
    for pick in c.execute('SELECT user_id,game_id,week,side FROM picks WHERE season=?'+clause,args):
        row=rows.get(pick['user_id']);game=gs.get((pick['game_id'],pick['week']),{})
        if row is None:continue
        score=points(game,pick['side'])
        if score is not None:
            row['points']+=awarded_points(game,score);row['wins' if score==1 else 'pushes' if score==.5 else 'losses']+=1
        elif game.get('status')=='live':
            projected=points(game,pick['side'],include_live=True)
            if projected is not None:
                item=live[pick['user_id']];item['livePoints']+=awarded_points(game,projected);item['livePicks']+=1
                item['liveWins' if projected==1 else 'livePushes' if projected==.5 else 'liveLosses']+=1
    for row in rows.values():
        decided=row['wins']+row['losses']
        row['winPercentage']=round(100*row['wins']/decided,1) if decided else None
    champ=championship_game(c,season) if week in (None,POSTSEASON_WEEK) else None
    if champ and champ.get('status')=='final' and all(isinstance(champ.get(side+'Score'),int) for side in ('away','home')):
        predictions={p['user_id']:p for p in c.execute('SELECT * FROM championship_predictions WHERE season=? AND game_id=?',(season,champ['id']))}
        for uid,row in rows.items():
            prediction=predictions.get(uid)
            row['tiebreakError']=abs(prediction['away_score']-champ['awayScore'])+abs(prediction['home_score']-champ['homeScore']) if prediction else None
    official=ranked(list(rows.values()),'points')
    if not include_live:return official
    projections=[{**row,**live[row['id']],'officialRank':row['rank'],'projectedPoints':row['points']+live[row['id']]['livePoints']} for row in official]
    projections=ranked(projections,'projectedPoints')
    for row in projections:row['movement']=row['officialRank']-row['rank']
    live_games=[(key,g) for key,g in gs.items() if g.get('included') and g.get('status')=='live']
    stamps=[];manual_stamps=[];missing=False
    week_stamps={week:c.execute('SELECT value FROM meta WHERE key=?',(f'last-{season}-{week}',)).fetchone() for week in {key[1] for key,g in live_games}}
    for key,game in live_games:
        if is_manual_game(game):
            if game.get('manualUpdatedAt'):
                try:manual_stamps.append(datetime.datetime.fromisoformat(game['manualUpdatedAt'].replace('Z','+00:00')))
                except (ValueError,TypeError):pass
            continue
        value=game.get('feedCheckedAt') or (week_stamps[key[1]]['value'] if week_stamps[key[1]] else None)
        if value:
            try:stamps.append(datetime.datetime.fromisoformat(value.replace('Z','+00:00')))
            except (ValueError,TypeError):missing=True
        else:missing=True
    oldest=min(stamps) if stamps else None
    manual_count=sum(is_manual_game(game) for key,game in live_games)
    last_update=oldest if len(live_games)>manual_count else (min(manual_stamps) if manual_stamps else None)
    incomplete=sum(points(game,'home',include_live=True) is None for key,game in live_games)
    stale=incomplete>0 or (len(live_games)>manual_count and (missing or oldest is None or time.time()-oldest.timestamp()>60))
    return official,{'rows':projections,'activeGames':len(live_games),'incompleteGames':incomplete,'manualGames':manual_count,'updatedAt':last_update.isoformat() if last_update else None,'stale':stale,'scoreRefreshSeconds':SCORE_REFRESH_SECONDS}
def fetch_json(url):
    with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'SaturdayClub/1.0'}),timeout=15) as r:return json.load(r)
def betting_odds():
    # Scores can refresh quickly without spending a betting-feed credit each time.
    with db() as c:
        record=c.execute("SELECT value FROM meta WHERE key='betting-odds-cache'").fetchone()
    cached=json.loads(record['value']) if record else None
    if cached and time.time()-cached['fetchedAt']<600:return cached['events']
    try:
        events=fetch_json('https://api.the-odds-api.com/v4/sports/americanfootball_ncaaf/odds/?'+urllib.parse.urlencode({'apiKey':os.environ['ODDS_API_KEY'],'regions':'us','markets':'spreads','oddsFormat':'american'}))
        if not isinstance(events,list):raise ValueError('Unexpected betting feed response')
        with db() as c:c.execute('INSERT OR REPLACE INTO meta VALUES(?,?)',('betting-odds-cache',json.dumps({'fetchedAt':time.time(),'events':events})))
        return events
    except Exception:
        if cached:return cached['events']
        raise
def feed_game_details(event,competition,teams,checked_at):
    status=event.get('status') or competition.get('status') or {}
    status_type=status.get('type') or {}
    situation=competition.get('situation') or {}
    play=situation.get('lastPlay') or {}
    venue=competition.get('venue') or {};address=venue.get('address') or {}
    possession=situation.get('possession')
    if isinstance(possession,dict):possession=possession.get('id') or (possession.get('team') or {}).get('id')
    def text(value):return value.strip() if isinstance(value,str) and value.strip() else None
    quarter=status.get('period')
    field=text(situation.get('possessionText')) or text(situation.get('fieldPosition'))
    if not field and situation.get('ballOn') is not None:field=str(situation['ballOn'])
    networks=[name for broadcast in competition.get('broadcasts',[]) for name in broadcast.get('names',[]) if isinstance(name,str)]
    if not networks and text(competition.get('broadcast')):networks=[competition['broadcast']]
    if not networks:networks=[broadcast['media']['shortName'] for broadcast in competition.get('geoBroadcasts',[]) if isinstance(broadcast.get('media'),dict) and text(broadcast['media'].get('shortName'))]
    result={'network':', '.join(dict.fromkeys(networks)),'clock':text(status.get('displayClock')),'quarter':quarter if isinstance(quarter,int) and not isinstance(quarter,bool) and quarter>0 else None,
            'statusName':text(status_type.get('name')),'statusDetail':text(status_type.get('shortDetail')) or text(status_type.get('detail')),
            'possessionId':str(possession) if possession is not None else None,
            'downDistance':text(situation.get('shortDownDistanceText')) or text(situation.get('downDistanceText')),
            'fieldPosition':field,'redZone':situation.get('isRedZone') is True or situation.get('redZone') is True,
            'lastPlay':text(play.get('text')) or text(play.get('shortText')),'lastPlayId':str(play['id']) if play.get('id') is not None else None,
            'lastPlayScoring':play.get('scoringPlay') is True,'venue':text(venue.get('fullName')) or text(venue.get('name')),
            'venueLocation':', '.join(filter(None,[text(address.get('city')),text(address.get('state'))])) or None,'feedCheckedAt':checked_at}
    for side in ('home','away'):
        timeouts=situation.get(side+'Timeouts',teams.get(side,{}).get('timeouts'))
        result[side+'Timeouts']=timeouts if isinstance(timeouts,int) and not isinstance(timeouts,bool) and 0<=timeouts<=3 else None
    return result
def feed_score(value):
    if isinstance(value,dict):value=value.get('value',value.get('displayValue'))
    try:
        if isinstance(value,bool) or (isinstance(value,float) and not value.is_integer()):return None
        score=int(value)
        return score if score>=0 else None
    except (TypeError,ValueError,OverflowError):return None
POSTSEASON_WEEK=19
def schedule_feed(season,week):
    base='https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard'
    if week!=POSTSEASON_WEEK:return fetch_json(f'{base}?groups=80&limit=100&dates={season}&seasontype=2&week={week}')
    first=fetch_json(f'{base}?groups=80&limit=1000&dates={season}&seasontype=3&week=1')
    periods={1};has_calendar=False # ESPN lists ordinary bowls and the CFP separately.
    for league in first.get('leagues',[]):
        for section in league.get('calendar',[]):
            if isinstance(section,dict) and str(section.get('value'))=='3':
                has_calendar=True
                for entry in section.get('entries',[]):
                    try:number=int(entry['value'])
                    except (KeyError,ValueError,TypeError):continue
                    if 1<=number<=999:periods.add(number)
    if not has_calendar:periods.add(999)
    events={str(event['id']):event for event in first.get('events',[])}
    # Fetch every provider postseason section before writing, so partial failures retain saved state.
    for number in sorted(periods-{1}):
        feed=fetch_json(f'{base}?groups=80&limit=1000&dates={season}&seasontype=3&week={number}')
        for event in feed.get('events',[]):
            if number==999:event={**event,'_cfp':True}
            events[str(event['id'])]=event
    return {**first,'events':list(events.values())}

_sync_lock=threading.Lock()
def sync_feed(season,week):
    if not _sync_lock.acquire(blocking=False):return 'A feed sync is already in progress.'
    try:
        with db() as c:
            last=c.execute('SELECT value FROM meta WHERE key=?',(f'sync-{season}-{week}',)).fetchone()
            if last and time.time()-float(last['value'])<12:return 'Feed was refreshed less than 12 seconds ago.'
        feed=schedule_feed(season,week)
        feed_checked_at=now_iso()
        parsed=[]
        for e in feed.get('events',[]):
            comp=e['competitions'][0];teams={t['homeAway']:t for t in comp['competitors']}
            if 'home' not in teams or 'away' not in teams:continue
            state=e['status']['type'];status='final' if state.get('completed') else 'live' if state.get('state')=='in' else 'scheduled'
            if any(x in state.get('name','') for x in ['CANCELED','POSTPONED']):status='void'
            odds=comp.get('odds',[]);odd=odds[0] if odds else {};line=odd.get('spread');detail=odd.get('details','')
            if line is not None:
                line=abs(float(line));line=-line if detail.startswith(teams['home']['team'].get('abbreviation','!')) else line
            g={'id':e['id'],'kickoff':e['date'],'status':status,'period':e['status'].get('type',{}).get('shortDetail',''),'included':False,'spread':line,'bookmaker':odd.get('provider',{}).get('name','ESPN public odds'),'network':', '.join(n for b in comp.get('broadcasts',[]) for n in b.get('names',[]))}
            if week==POSTSEASON_WEEK:g['postseasonRound']=postseason_round(e)
            g.update(feed_game_details(e,comp,teams,feed_checked_at))
            for side,t in teams.items():
                g[side+'ConferenceId']=str(t['team'].get('conferenceId',''));g[side+'Conference']=CONFERENCES.get(g[side+'ConferenceId'],'Other / unknown');g[side]=t['team'].get('displayName','TBD');g[side+'Abbr']=t['team'].get('abbreviation','TBD');g[side+'Id']=t['team'].get('id');g[side+'Score']=feed_score(t.get('score'));g[side+'Rank']=t.get('curatedRank',{}).get('current');g[side+'Record']=next((r.get('summary','') for r in t.get('records',[]) if r.get('type')=='total'),'')
                if g[side+'Rank'] and g[side+'Rank']>25:g[side+'Rank']=None
            parsed.append(g)
        warning=''
        if os.getenv('ODDS_API_KEY'):
            try:
                odds=betting_odds()
                for g in parsed:
                    for e in odds:
                        if e['home_team'].casefold()==g['home'].casefold() and e['away_team'].casefold()==g['away'].casefold():
                            for b in e.get('bookmakers',[]):
                                outcome=next((o for m in b.get('markets',[]) if m['key']=='spreads' for o in m['outcomes'] if o['name']==e['home_team']),None)
                                if outcome:g['spread']=outcome['point'];g['bookmaker']=b['title'];break
            except Exception:warning=' Additional odds provider unavailable; ESPN odds retained.'
        with db() as c:
            c.execute('BEGIN IMMEDIATE')
            old={g['id']:g for g in game_rows(c,season,week)}
            for g in parsed:
                if g['id'] in old:
                    previous=old[g['id']];g['included']=previous.get('included',False)
                    if previous.get('postseasonRound') and (g['included'] or locked(previous)):g['postseasonRound']=previous['postseasonRound']
                    if previous.get('spreadHistory'):g['spreadHistory']=previous['spreadHistory']
                    if g['included'] or locked(previous):g['spread']=previous.get('spread');g['bookmaker']=previous.get('bookmaker','Commissioner')
                put_game(c,g,season,week)
            stamp=feed_checked_at;c.execute('INSERT OR REPLACE INTO meta VALUES(?,?)',(f'sync-{season}-{week}',str(time.time())));c.execute('INSERT OR REPLACE INTO meta VALUES(?,?)',(f'last-{season}-{week}',stamp))
        return f'Updated {len(parsed)} games.'+warning
    finally:_sync_lock.release()
class Problem(Exception):
    def __init__(self,message,status=400):self.message=message;self.status=status
_attempts={};_attempt_lock=threading.Lock()
def limit(ip):
    with _attempt_lock:
        # Bounded in-memory limiter; use WAF at the load balancer for production.
        if len(_attempts)>10000:_attempts.clear()
        ts=[t for t in _attempts.get(ip,[]) if t>time.time()-900]
        if len(ts)>=20:raise Problem('Too many attempts. Try again in 15 minutes.',429)
        ts.append(time.time());_attempts[ip]=ts

def session_cookie(c, uid, headers):
    token=secrets.token_urlsafe(32)
    c.execute('DELETE FROM sessions WHERE expires<?',(time.time(),))
    c.execute('INSERT INTO sessions VALUES(?,?,?)',(hashlib.sha256(token.encode()).hexdigest(),uid,time.time()+604800))
    headers.append(('Set-Cookie',f'sc_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800'+('; Secure' if SECURE else '')))

def calendar_period(today=None):
    """Calendar fallback; postseason occupies its own slate in December/January."""
    if today is None:
        from zoneinfo import ZoneInfo
        today=datetime.datetime.now(ZoneInfo('America/Chicago')).date()
    season=today.year-1 if today.month==1 else today.year
    if today.month==1 or (today.month==12 and today.day>=15):return {'season':season,'week':POSTSEASON_WEEK}
    labor_day=datetime.date(season,9,1)
    labor_day+=datetime.timedelta(days=(-labor_day.weekday())%7)
    start=labor_day-datetime.timedelta(days=13)
    week=max(1,min(18,(today-start).days//7+1))
    return {'season':season,'week':week}

_current_period_cache=None
_current_period_lock=threading.Lock()
def current_period():
    global _current_period_cache
    # The league's postseason slate takes precedence over a lagging ESPN week.
    result=calendar_period()
    if result['week']==POSTSEASON_WEEK:
        return result
    now=time.time()
    with _current_period_lock:
        if _current_period_cache and now-_current_period_cache['at']<900:
            return _current_period_cache['period']
        try:
            feed=fetch_json('https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=1')
            year=int(feed['season']['year'])
            kind=int(feed['season']['type'])
            number=int(feed['week']['number']) if kind==2 else (1 if kind==1 else POSTSEASON_WEEK)
            if not (2000<=year<=2100 and kind in (1,2,3) and 1<=number<=POSTSEASON_WEEK):raise ValueError()
            result={'season':year,'week':number}
        except Exception:
            pass # A provider failure must not prevent opening the league.
        _current_period_cache={'at':now,'period':result}
        return result

def application(environ,start_response):
    headers=[('X-Content-Type-Options','nosniff'),('Referrer-Policy','no-referrer'),('X-Frame-Options','DENY'),
             ('Permissions-Policy','camera=(), microphone=(), geolocation=()'),
             ('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://a.espncdn.com; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")]
    try:
        path=environ.get('PATH_INFO','/');method=environ['REQUEST_METHOD']
        if not path.startswith('/api/'):
            if method not in ('GET','HEAD'):raise Problem('Method not allowed',405)
            p=BASE/'dist'/('index.html' if path=='/' else path.lstrip('/'))
            if not p.resolve().is_relative_to((BASE/'dist').resolve()) or not p.is_file():raise Problem('Not found',404)
            mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png'}.get(p.suffix,'application/octet-stream')
            content=p.read_bytes()
            if p.name=='index.html':content=content.replace(b'<html lang="en">',b'<html lang="en" data-server-backed="true">',1)
            start_response('200 OK',headers+[('Content-Type',mime)]);return [content if method=='GET' else b'']
        headers.append(('Cache-Control','no-store'))
        if method=='POST':
            # Same-origin checks plus JSON-only requests prevent cross-site form CSRF.
            origin=environ.get('HTTP_ORIGIN')
            if origin and urllib.parse.urlparse(origin).netloc!=environ.get('HTTP_HOST'):raise Problem('Origin rejected',403)
            if 'application/json' not in environ.get('CONTENT_TYPE',''):raise Problem('JSON required',415)
            size=int(environ.get('CONTENT_LENGTH') or 0)
            if size>1000000:raise Problem('Request too large',413)
            try:data=json.loads(environ['wsgi.input'].read(size))
            except Exception:raise Problem('Invalid JSON')
        elif method=='GET':data={k:v[0] for k,v in urllib.parse.parse_qs(environ.get('QUERY_STRING','')).items()}
        else:raise Problem('Method not allowed',405)
        route=path[5:];result={}
        with db() as c:
            cookie=SimpleCookie();cookie.load(environ.get('HTTP_COOKIE',''));token=cookie['sc_session'].value if 'sc_session' in cookie else ''
            u=c.execute('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>? AND u.active=1',(hashlib.sha256(token.encode()).hexdigest(),time.time())).fetchone()
            user=dict(u) if u else None
            if route=='current-period' and method=='GET':
                result=current_period()
            elif route=='password/forgot' and method=='POST':
                email=str(data.get('email','')).strip().lower()
                if not invitations.valid_email(email):raise Problem('Enter a valid email address.')
                if not invitations.ready():raise Problem('Password reset email is not available yet. Contact your commissioner for help.',503)
                allowed=True
                try:limit('password-forgot-'+environ.get('REMOTE_ADDR','unknown'))
                except Problem:allowed=False
                if allowed:password_reset.enqueue(email,db)
                result={'ok':True,'message':password_reset.MESSAGE}
            elif route=='password/reset' and method=='POST':
                limit('password-reset-'+environ.get('REMOTE_ADDR','unknown'))
                reset_token=str(data.get('token',''));password=str(data.get('password',''))
                if not 12<=len(password)<=256:raise Problem('Use a password or passphrase of 12 to 256 characters.')
                if len(reset_token)!=43:raise Problem('This reset link is invalid, expired, or already used. Request a new link.',400)
                c.execute('BEGIN IMMEDIATE')
                reset=c.execute('SELECT r.user_id FROM password_resets r JOIN users u ON u.id=r.user_id WHERE r.token=? AND r.expires>? AND u.active=1',(password_reset.digest(reset_token),time.time())).fetchone()
                if not reset:raise Problem('This reset link is invalid, expired, or already used. Request a new link.',400)
                c.execute('UPDATE users SET password=? WHERE id=?',(pw_hash(password),reset['user_id']))
                c.execute('DELETE FROM sessions WHERE user_id=?',(reset['user_id'],))
                c.execute('DELETE FROM password_resets WHERE user_id=?',(reset['user_id'],))
                c.execute('DELETE FROM oauth_requests WHERE link_user=?',(reset['user_id'],))
                headers.append(('Set-Cookie','sc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+('; Secure' if SECURE else '')))
                result={'ok':True,'message':'Password updated. Sign in again with your new password.'}
            elif route=='auth/providers' and method=='GET':
                result={'providers':[{'id':p,'name':name,'connected':bool(user and c.execute('SELECT 1 FROM social_identities WHERE provider=? AND user_id=?',(p,user['id'])).fetchone())} for p,name in social_auth.LABELS.items() if social_auth.config(p)]}
            elif route=='auth/start' and method=='POST':
                limit(environ.get('REMOTE_ADDR','unknown'))
                try:url,browser=social_auth.start(c,str(data.get('provider','')),str(data.get('code','')).strip(),user)
                except social_auth.SocialError as e:raise Problem(str(e),403)
                headers.append(('Set-Cookie',f'sc_oauth={browser}; Path=/api/oauth/; HttpOnly; SameSite=Lax; Max-Age=600'+('; Secure' if SECURE else '')))
                result={'url':url}
            elif route.startswith('oauth/') and route.endswith('/callback') and method=='GET':
                provider=route.split('/')[1];browser=cookie['sc_oauth'].value if 'sc_oauth' in cookie else ''
                try:
                    uid=social_auth.complete(c,provider,data,browser,user,pw_hash)
                    session_cookie(c,uid,headers);target='/?auth_success=1'
                except social_auth.SocialError as e:
                    c.rollback();target='/?auth_error='+e.code
                headers.append(('Set-Cookie','sc_oauth=; Path=/api/oauth/; HttpOnly; SameSite=Lax; Max-Age=0'+('; Secure' if SECURE else '')))
                start_response('303 See Other',headers+[('Location',target)]);return [b'']
            elif route in ('login','register') and method=='POST':
                limit(environ.get('REMOTE_ADDR','unknown'));email=str(data.get('email','')).lower().strip();password=str(data.get('password',''))
                if len(password)<10 or len(password)>256 or '@' not in email or len(email)>254:raise Problem('Enter a valid email and a password of at least 10 characters.')
                if route=='register':
                    c.execute('BEGIN IMMEDIATE')
                    code=hashlib.sha256(str(data.get('code','')).encode()).hexdigest();invite=c.execute('SELECT * FROM invites WHERE code=? AND expires>?',(code,time.time())).fetchone()
                    if not invite:raise Problem('Invalid or expired invite code',403)
                    uid=secrets.token_hex(12)
                    try:c.execute('INSERT INTO users VALUES(?,?,?,?,?,1)',(uid,invite['name'],email,pw_hash(password),'member'))
                    except sqlite3.IntegrityError:raise Problem('This email is already registered.')
                    c.execute('DELETE FROM invites WHERE code=?',(code,));user=dict(c.execute('SELECT * FROM users WHERE id=?',(uid,)).fetchone())
                else:
                    row=c.execute('SELECT * FROM users WHERE email=? AND active=1',(email,)).fetchone()
                    if not row or not verify(password,row['password']):raise Problem('Incorrect email or password',401)
                    user=dict(row)
                session_cookie(c,user['id'],headers);result={'ok':True}
            elif route=='logout' and method=='POST':
                c.execute('DELETE FROM sessions WHERE token=?',(hashlib.sha256(token.encode()).hexdigest(),));headers.append(('Set-Cookie','sc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'));result={'ok':True}
            else:
                if route!='health' and not user:raise Problem('Sign in required',401)
                if route.startswith('team-logo/') and method=='GET':
                    ident=route.split('/',1)[1]
                    if len(ident)!=64 or any(char not in '0123456789abcdef' for char in ident):raise Problem('Logo not found',404)
                    row=c.execute('SELECT png FROM team_logos WHERE id=?',(ident,)).fetchone()
                    if not row:raise Problem('Logo not found',404)
                    png=bytes(row['png']);image_headers=[pair for pair in headers if pair[0]!='Cache-Control']
                    start_response('200 OK',image_headers+[('Content-Type','image/png'),('Content-Length',str(len(png))),('Cache-Control','private, max-age=31536000, immutable')]);return [png]
                elif route=='health':result={'ok':True}
                elif route=='state' and method=='GET':
                    season,week=period(data);c.execute('BEGIN');state_games=game_rows(c,season,week)
                    if user['role']=='admin':
                        picked={row[0] for row in c.execute('SELECT DISTINCT game_id FROM picks WHERE season=? AND week=?',(season,week))}
                        state_games=[{**g,'hasPicks':g['id'] in picked,'canUpdateManual':is_manual_game(g) and bool(g.get('included')) and 0<kickoff(g)<=time.time(),'canEditManual':is_manual_game(g),'canDeleteManual':is_manual_game(g) and not g.get('included') and g['id'] not in picked} for g in state_games]
                    else:state_games=[g for g in state_games if g.get('included')]
                    last=c.execute('SELECT value FROM meta WHERE key=?',(f'last-{season}-{week}',)).fetchone()
                    official,live_board=standings(c,season,include_live=True)
                    weekly,weekly_live=standings(c,season,include_live=True,week=week)
                    result={'championship':championship_state(c,season,user['id']),'weeklyStandings':weekly,'weeklyLiveStandings':weekly_live,'pickSubmissions':weekly_pick_status(c,state_games,season,week) if user['role']=='admin' else None,'slatePublication':notifications.publication(c,season,week),'notificationAdmin':notifications.admin_state(c,state_games,season,week,kickoff) if user['role']=='admin' else None,'lockedPicks':revealed_game_picks(c,state_games,season,week),'liveStandings':live_board,'seasons':[r[0] for r in c.execute('SELECT DISTINCT season FROM games ORDER BY season DESC')],'user':{**{k:user[k] for k in ('id','name','role')},'slateEmails':notifications.opted_in(c,user['id']),**notifications.text_preference(c,user['id'])},'games':state_games,'picks':{p['game_id']:p['side'] for p in c.execute('SELECT * FROM picks WHERE user_id=? AND season=? AND week=?',(user['id'],season,week))},'standings':official,'members':[dict(m) for m in c.execute('SELECT id,name,role,active FROM users')] if user['role']=='admin' else [],'lastSync':last['value'] if last else None}
                elif route=='profile/notifications' and method=='POST':
                    enabled=data.get('slateEmails')
                    if not isinstance(enabled,bool):raise Problem('Choose whether to receive slate emails.')
                    current=notifications.text_preference(c,user['id'])
                    texts=data.get('slateTexts',current['slateTexts'])
                    if not isinstance(texts,bool):raise Problem('Choose whether to receive slate texts.')
                    try:phone=notifications.valid_phone(data.get('phone',current['phone']))
                    except ValueError as error:raise Problem(str(error))
                    if texts and not phone:raise Problem('Add your mobile number to opt in to texts.')
                    c.execute('INSERT OR REPLACE INTO notification_preferences VALUES(?,?)',(user['id'],int(enabled)))
                    c.execute('INSERT OR REPLACE INTO text_preferences VALUES(?,?,?,?)',(user['id'],int(texts),phone,time.time()))
                    result={'ok':True,'slateEmails':enabled,'slateTexts':texts,'phone':phone}
                elif route=='profile' and method=='POST':
                    raw=data.get('name')
                    if not isinstance(raw,str) or any(ord(char)<32 or ord(char)==127 for char in raw):raise Problem('Enter a display name using normal text.')
                    name=' '.join(raw.split())
                    try:name.encode('utf-8')
                    except UnicodeEncodeError:raise Problem('Enter a valid display name.')
                    if not 1<=len(name)<=80 or not any(char.isprintable() and not char.isspace() for char in name):raise Problem('Your display name must be 1 to 80 visible characters.')
                    c.execute('UPDATE users SET name=? WHERE id=?',(name,user['id']))
                    result={'ok':True,'user':{'id':user['id'],'name':name,'role':user['role']}}
                elif route=='championship-prediction' and method=='POST':
                    season,week=period(data);c.execute('BEGIN IMMEDIATE');game=championship_game(c,season)
                    if not game or data.get('gameId')!=game['id']:raise Problem('The championship game changed. Refresh and try again.',409)
                    if locked(game):raise Problem('Championship predictions lock at kickoff.',409)
                    scores=[data.get(side+'Score') for side in ('away','home')]
                    if any(type(score) is not int or not 0<=score<=200 for score in scores):raise Problem('Enter whole-number scores from 0 to 200 for both teams.')
                    c.execute('INSERT OR REPLACE INTO championship_predictions VALUES(?,?,?,?,?)',(user['id'],season,game['id'],*scores))
                    result={'ok':True}
                elif route=='picks' and method=='POST':
                    season,week=period(data);submitted=data.get('picks',{})
                    if not isinstance(submitted,dict):raise Problem('Invalid picks')
                    c.execute('BEGIN IMMEDIATE')
                    available=game_rows(c,season,week)
                    if set(submitted)-{g['id'] for g in available if g.get('included')}:raise Problem('The weekly slate has changed. Refresh before saving your picks.',409)
                    for g in available:
                        if not g.get('included') or g.get('spread') is None:continue
                        side=submitted.get(g['id'])
                        previous=c.execute('SELECT side FROM picks WHERE user_id=? AND game_id=? AND season=? AND week=?',(user['id'],g['id'],season,week)).fetchone()
                        if locked(g):
                            if side!=(previous['side'] if previous else None):raise Problem('A game has locked. Refresh your pick sheet.',409)
                            continue
                        if side in ('home','away'):c.execute('INSERT OR REPLACE INTO picks VALUES(?,?,?,?,?)',(user['id'],g['id'],season,week,side))
                        elif side is None:c.execute('DELETE FROM picks WHERE user_id=? AND game_id=? AND season=? AND week=?',(user['id'],g['id'],season,week))
                        else:raise Problem('Invalid pick side')
                    c.execute('INSERT OR REPLACE INTO pick_submissions VALUES(?,?,?,?)',(user['id'],season,week,time.time()))
                    result={'ok':True}
                elif route.startswith('admin/') and method=='POST':
                    if user['role']!='admin':raise Problem('Admin access required',403)
                    if route=='admin/invite':
                        name=str(data.get('name','')).strip()[:80]
                        if not name:raise Problem('Name required')
                        delivery=data.get('delivery','link');email=str(data.get('email','')).strip()
                        if delivery not in ('link','email'):raise Problem('Choose a link or email invitation.')
                        if delivery=='email':
                            if not invitations.valid_email(email):raise Problem('Enter one valid recipient email address.')
                            if not invitations.ready():raise Problem('Email sending is not configured yet. Create a link and share it by text, or ask the site operator to finish SES setup.',503)
                            limit('invite-'+user['id'])
                        code=secrets.token_urlsafe(18);hashed=hashlib.sha256(code.encode()).hexdigest()
                        c.execute('INSERT INTO invites VALUES(?,?,?)',(hashed,name,time.time()+604800))
                        result={'code':code,'delivery':'link'}
                        if delivery=='email':
                            c.commit() # A recipient must never receive a link before its invite is committed.
                            link=invitations.public_url()+'/?'+urllib.parse.urlencode({'invite':code})
                            try:invitations.send_email(email,name,link)
                            except Exception:
                                # Provider errors can contain recipients/credentials; do not log their body.
                                c.execute('DELETE FROM invites WHERE code=?',(hashed,));c.commit()
                                raise Problem('The email service did not confirm sending. This invitation was canceled. Check SES setup or create a link to share yourself.',502) from None
                            result.update(delivery='email',message='Invitation accepted by the email service. Check the recipient inbox or spam folder.')
                    elif route=='admin/member':
                        if data['id']==user['id']:raise Problem('You cannot disable your own account')
                        c.execute('UPDATE users SET active=? WHERE id=?',(int(bool(data['active'])),data['id']));c.execute('DELETE FROM sessions WHERE user_id=?',(data['id'],));result={'ok':True}
                    elif route=='admin/sync':
                        season,week=period(data);result={'message':sync_feed(season,week)}
                    elif route=='admin/spread':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE')
                        g=next((g for g in game_rows(c,season,week) if g['id']==data.get('id')),None)
                        if not g:raise Problem('Unknown game',404)
                        if locked(g):raise Problem('The game has started. Its spread is locked.',409)
                        if not g.get('included'):raise Problem('Use the weekly slate builder to edit an unpublished game.')
                        line=data.get('spread')
                        if isinstance(line,bool) or not isinstance(line,(int,float)) or not math.isfinite(line) or abs(line)>100:raise Problem('Enter a spread between -100 and 100.')
                        if data.get('expectedSpread')!=g.get('spread'):raise Problem('The spread changed since you opened it. Close and reopen the editor to review the current line.',409)
                        if data.get('confirmed') is not True:raise Problem('Confirm that existing picks will use the corrected spread.',409)
                        previous=g.get('spread')
                        if line!=previous:
                            history=list(g.get('spreadHistory',[]));history.append({'previous':previous,'spread':line,'changedAt':now_iso(),'changedBy':user['name'],'reason':str(data.get('reason','')).strip()[:240]})
                            g.update(spread=line,spreadHistory=history,bookmaker='Commissioner correction');put_game(c,g,season,week)
                        result={'ok':True,'spread':line,'message':'Published spread corrected. Existing picks are preserved and use the new line.'}
                    elif route=='admin/result':
                        season,week=period(data);g=next((g for g in game_rows(c,season,week) if g['id']==data.get('id')),None)
                        if not g:raise Problem('Unknown game',404)
                        if data.get('status') not in ('final','void'):raise Problem('Invalid result status')
                        if any(not isinstance(data.get(k),int) or not 0<=data[k]<=200 for k in ('homeScore','awayScore')):raise Problem('Scores must be integers from 0 to 200')
                        if kickoff(g)>time.time() and data['status']=='final':raise Problem('Cannot finalize a game before kickoff')
                        g.update(status=data['status'],homeScore=data['homeScore'],awayScore=data['awayScore'])
                        if is_manual_game(g):g.update(statusDetail='FINAL' if data['status']=='final' else 'VOID',statusName='STATUS_FINAL' if data['status']=='final' else 'STATUS_CANCELED',clock='',manualUpdatedAt=now_iso(),manualUpdatedBy=user['name'],source='manual')
                        put_game(c,g,season,week);result={'ok':True}
                    elif route=='admin/game/live':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE')
                        g=next((g for g in game_rows(c,season,week) if g['id']==data.get('id')),None)
                        if not g:raise Problem('Unknown game',404)
                        if not is_manual_game(g):raise Problem('Only manually added games can be updated here.',409)
                        if not g.get('included') or not 0<kickoff(g)<=time.time():raise Problem('Publish this game and wait until kickoff before updating scores.',409)
                        if data.get('expected')!=manual_live_snapshot(g):raise Problem('The score changed. Close and reopen the editor before saving.',409)
                        state=data.get('status')
                        if state not in ('live','final','void'):raise Problem('Choose in progress, final or void.')
                        if g.get('status') in ('final','void') and state!=g['status']:raise Problem('A completed or void game cannot be reopened here.',409)
                        if any(isinstance(data.get(key),bool) or not isinstance(data.get(key),int) or not 0<=data[key]<=200 for key in ('awayScore','homeScore')):raise Problem('Scores must be whole numbers from 0 to 200.')
                        quarter=data.get('manualQuarter','Q1');clock=data.get('clock','')
                        if quarter not in ('Q1','Q2','HT','Q3','Q4','OT'):raise Problem('Choose a valid quarter or game period.')
                        if state=='live' and quarter not in ('HT','OT'):
                            parts=clock.split(':') if isinstance(clock,str) else []
                            if len(parts)!=2 or not all(part.isascii() and part.isdigit() and len(part)==2 for part in parts) or not 0<=int(parts[0])<=15 or not 0<=int(parts[1])<=59 or (int(parts[0])==15 and int(parts[1])!=0):raise Problem('Enter time remaining from 00:00 to 15:00.')
                        else:clock=''
                        if state!='live' and data.get('confirmed') is not True:raise Problem('Confirm the final or void result before saving.',409)
                        label='Halftime' if quarter=='HT' else 'Overtime' if quarter=='OT' else quarter+' · '+clock
                        if state!='live':label='FINAL' if state=='final' else 'VOID'
                        g.update(status=state,awayScore=data['awayScore'],homeScore=data['homeScore'],manualQuarter=quarter,quarter=int(quarter[1]) if quarter.startswith('Q') else 5 if quarter=='OT' else None,clock=clock,period=label,statusDetail=label,statusName='STATUS_HALFTIME' if state=='live' and quarter=='HT' else 'STATUS_IN_PROGRESS' if state=='live' else 'STATUS_FINAL' if state=='final' else 'STATUS_CANCELED',source='manual',manualUpdatedAt=now_iso(),manualUpdatedBy=user['name'])
                        put_game(c,g,season,week);result={'ok':True}
                    elif route=='admin/game/update':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE')
                        g=next((g for g in game_rows(c,season,week) if g['id']==data.get('id')),None)
                        if not g:raise Problem('Unknown game',404)
                        if not is_manual_game(g):raise Problem('Only manually added games can be edited here.',409)
                        if data.get('expected')!=manual_details(g):raise Problem('Game details changed. Close and reopen the editor to review the latest values.',409)
                        details=validate_manual_details(data)
                        new_time=data.get('kickoff',g.get('kickoff'))
                        try:
                            parsed=datetime.datetime.fromisoformat(new_time.replace('Z','+00:00'))
                            if parsed.tzinfo is None:raise ValueError()
                        except (ValueError,TypeError,AttributeError):raise Problem('Enter a valid kickoff time with a time zone.')
                        changed=parsed.timestamp()!=kickoff(g)
                        if changed:
                            if locked(g):raise Problem('Kickoff cannot change after the game has locked.',409)
                            if parsed.timestamp()<=time.time():raise Problem('Choose a future kickoff time.')
                            if g.get('included') and data.get('confirmed') is not True:raise Problem('Confirm that saved picks will lock at the new kickoff time.',409)
                            g['kickoffHistory']=[*g.get('kickoffHistory',[]),{'previous':g.get('kickoff'),'kickoff':new_time,'changedAt':now_iso(),'changedBy':user['name']}]
                        old_logos=[g.get(side+'LogoId') for side in ('away','home')];apply_team_logos(c,g,data)
                        g.update(details,kickoff=new_time,source='manual');put_game(c,g,season,week);prune_team_logos(c,old_logos)
                        result={'ok':True}
                    elif route=='admin/game/delete':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE')
                        g=next((g for g in game_rows(c,season,week) if g['id']==data.get('id')),None)
                        if not g:raise Problem('Unknown game',404)
                        if not is_manual_game(g):raise Problem('Only manually added games can be deleted.',409)
                        if g.get('included'):raise Problem('This game is published. Unpublish it before deleting.',409)
                        if c.execute('SELECT 1 FROM picks WHERE game_id=? AND season=? AND week=?',(g['id'],season,week)).fetchone():raise Problem('A game with saved picks cannot be deleted.',409)
                        c.execute('DELETE FROM games WHERE id=? AND season=? AND week=?',(g['id'],season,week));prune_team_logos(c,[g.get(side+'LogoId') for side in ('away','home')])
                        result={'ok':True}
                    elif route=='admin/game':
                        season,week=period(data);g=data['game'];validate_game(g);g.update(validate_manual_details(g))
                        for side in ('away','home'):g.pop(side+'LogoId',None);g.pop(side+'LogoData',None)
                        apply_team_logos(c,g,g);g.update(id=secrets.token_hex(12),included=False,status='scheduled',source='manual');put_game(c,g,season,week);result={'ok':True}
                    elif route=='admin/slate/text':
                        season,week=period(data);current_games=game_rows(c,season,week)
                        if data.get('expectedRevision')!=notifications.revision(current_games):raise Problem('The published slate changed. Refresh and review it before texting members.',409)
                        if not notifications.upcoming(current_games,kickoff):raise Problem('Publish a slate with upcoming games before texting members.',409)
                        recipients=notifications.text_recipients(c)
                        if 'recipientId' in data:
                            recipient=next((r for r in recipients if r['id']==data['recipientId']),None)
                            if not recipient:raise Problem('This member is no longer available for text reminders.',409)
                            base=invitations.public_url()
                            if not base:raise Problem('The site URL is not configured. Ask the site operator to set APP_URL.',503)
                            link=f"{base}/?season={season}&week={week}#picks"
                            message=f"Saturday Club: {notifications.period_label(week)} picks are ready! {link} Sign in, choose teams, then tap Save picks. Look for All picks saved. Each game locks at kickoff. To opt out of future reminders, turn off texts in Account > Notification preferences."
                            result={'smsUrl':'sms:'+recipient['phone']+'?body='+urllib.parse.quote(message,safe='')}
                        else:result={'recipients':[{'id':r['id'],'name':r['name']} for r in recipients]}
                    elif route=='admin/slate/notify':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE');current_games=game_rows(c,season,week)
                        if data.get('expectedRevision')!=notifications.revision(current_games):raise Problem('The published slate changed. Refresh and review it before emailing members.',409)
                        limit('slate-email-'+user['id'])
                        try:
                            if data.get('retryFailed') is True:campaign=notifications.retry(c,season,week,notifications.revision(current_games))
                            else:campaign=notifications.queue(c,current_games,season,week,user['id'],kickoff)
                        except ValueError as error:raise Problem(str(error),409)
                        result={'ok':True,'campaign':campaign}
                    elif route=='admin/slate':
                        season,week=period(data);c.execute('BEGIN IMMEDIATE');old={g['id']:g for g in game_rows(c,season,week)}
                        for item in data.get('games',[]):
                            g=old.get(item['id'])
                            if not g:raise Problem('Unknown game')
                            if week==POSTSEASON_WEEK:
                                category=item.get('postseasonRound',g.get('postseasonRound','bowl'))
                                if not isinstance(category,str) or category not in POSTSEASON_VALUES:raise Problem('Choose a valid postseason round.')
                                if category!=g.get('postseasonRound','bowl') and (g.get('included') or locked(g)):raise Problem('Postseason points are fixed after publication.',409)
                                g['postseasonRound']=category
                            if locked(g):
                                if bool(item.get('included'))!=bool(g.get('included')):raise Problem('A game has started and its slate selection is locked. Refresh the slate.',409)
                                continue
                            if not g.get('included'):
                                g['spread']=item.get('spread')
                                if g['spread'] is not None and (isinstance(g['spread'],bool) or not isinstance(g['spread'],(float,int)) or not math.isfinite(g['spread']) or abs(g['spread'])>100):raise Problem('Invalid spread')
                            if item.get('included') and g.get('spread') is None:raise Problem('Select a spread before including a game')
                            if not item.get('included') and g.get('included') and c.execute('SELECT 1 FROM picks WHERE game_id=? AND season=? AND week=?',(g['id'],season,week)).fetchone():raise Problem('Cannot remove a game after members have picked it',409)
                            g['included']=bool(item.get('included'));put_game(c,g,season,week)
                        published=game_rows(c,season,week)
                        if sum(bool(g.get('included')) and g.get('postseasonRound')=='championship' and g.get('status')!='void' for g in published)>1:raise Problem('Only one national championship game can be published.',409)
                        notifications.publish(c,published,season,week)
                        result={'ok':True}
                        if data.get('notifyMembers') is True:
                            try:result['campaign']=notifications.queue(c,published,season,week,user['id'],kickoff)
                            except ValueError as error:result['notificationWarning']=str(error)

                    else:raise Problem('Not found',404)
                else:raise Problem('Not found',404)
        content=json.dumps(result).encode();status='200 OK'
    except Problem as e:content=json.dumps({'error':e.message}).encode();status=f'{e.status} Error'
    except Exception:
        import traceback;traceback.print_exc();content=b'{"error":"Server error. Please try again."}';status='500 Error'
    headers.append(('Content-Type','application/json'));start_response(status,headers);return [content]
def period(data):
    try:season=int(data.get('season',2026));week=int(data.get('week',12))
    except (ValueError,TypeError):raise Problem('Invalid season or week')
    if not (2000<=season<=2100 and 1<=week<=POSTSEASON_WEEK):raise Problem('Season or week is out of range')
    return season,week
def validate_game(g):
    if not g.get('away') or not g.get('home') or isinstance(g.get('spread'),bool) or not isinstance(g.get('spread'),(float,int)) or not math.isfinite(g['spread']) or abs(g['spread'])>100 or kickoff(g)<=time.time():raise Problem('Teams, a valid spread, and a future kickoff are required')
initialize()
if __name__=='__main__':
    from wsgiref.simple_server import make_server
    print('Saturday Club listening on port '+os.getenv('PORT','8000'))
    make_server('0.0.0.0',int(os.getenv('PORT','8000')),application).serve_forever()
