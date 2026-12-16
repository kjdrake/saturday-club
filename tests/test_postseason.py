import unittest,json,urllib.parse
from unittest.mock import patch
import test_app,server,notifications

class PostseasonTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login
    game=test_app.AppTests.game

    def event(self,ident,date='2099-12-20T18:00Z',final=False,spread=3.5):
        def team(side):return {'homeAway':side,'score':'28' if side=='home' else '21','team':{'id':'1' if side=='home' else '2','displayName':side.title(),'abbreviation':side.upper()},'records':[]}
        return {'id':ident,'date':date,'status':{'type':{'completed':final,'state':'post' if final else 'pre'}},'competitions':[{'competitors':[team('home'),team('away')],'odds':[{'spread':spread,'details':'HOME -3.5'}]}]}

    def test_bowls_cfp_january_dedup_and_frozen_published_games(self):
        self.login();calls=[]
        def feed(url):
            calls.append(url);q=urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            self.assertEqual(q['dates'],['2026']);self.assertEqual(q['seasontype'],['3'])
            if q['week']==['1']:return {'leagues':[{'calendar':[{'value':'3','entries':[{'value':'1'},{'value':'999'}]}]}],'events':[self.event('bowl'),self.event('shared')]}
            return {'events':[self.event('shared'),self.event('cfp','2027-01-12T18:00Z',True)]}
        with patch.object(server,'fetch_json',side_effect=feed),patch.dict(server.os.environ,{'ODDS_API_KEY':''}):
            result=self.call('admin/sync',{'season':2026,'week':19});self.assertEqual(result[0],200)
        self.assertEqual(len(calls),2);state=self.call('state?season=2026&week=19')[1]
        self.assertEqual({g['id'] for g in state['games']},{'bowl','shared','cfp'})
        self.assertEqual(self.call('state?season=2026&week=18')[1]['games'],[])
        self.assertEqual(self.call('admin/slate',{'season':2026,'week':19,'games':[{'id':'bowl','included':True,'spread':-3.5}]})[0],200)
        self.assertEqual(self.call('picks',{'season':2026,'week':19,'picks':{'bowl':'home'}})[0],200)
        def changed(url):return {'events':[self.event('bowl','2026-12-20T18:00Z',True,9)]}
        with server.db() as c:c.execute("DELETE FROM meta WHERE key='sync-2026-19'")
        with patch.object(server,'fetch_json',side_effect=changed),patch.dict(server.os.environ,{'ODDS_API_KEY':''}):server.sync_feed(2026,19)
        state=self.call('state?season=2026&week=19')[1];bowl=next(g for g in state['games'] if g['id']=='bowl')
        self.assertEqual(bowl['spread'],-3.5);self.assertTrue(bowl['included']);self.assertEqual(state['picks']['bowl'],'home')
        self.assertEqual(state['standings'][0]['points'],1.5);self.assertEqual(state['weeklyStandings'][0]['points'],1.5)

    def test_regular_season_and_failed_postseason_fetch_preserve_saved_state(self):
        self.game()
        with patch.object(server,'fetch_json',return_value={'events':[]}) as fetch:
            server.schedule_feed(2026,12)
            self.assertIn('seasontype=2&week=12',fetch.call_args[0][0])
        with server.db() as c:server.put_game(c,{'id':'keep','home':'Home','away':'Away','included':True,'spread':-3.5,'kickoff':'2099-01-01T18:00Z','status':'scheduled'},2026,19)
        with patch.object(server,'fetch_json',side_effect=[{'events':[self.event('new')]},RuntimeError('CFP unavailable')]):
            with self.assertRaises(RuntimeError):server.sync_feed(2026,19)
        with server.db() as c:self.assertEqual([g['id'] for g in server.game_rows(c,2026,19)],['keep'])

    def test_calendar_periods_validation_and_postseason_labels(self):
        self.assertEqual(server.period({'season':2026,'week':19}),(2026,19))
        with self.assertRaises(server.Problem):server.period({'season':2026,'week':20})
        self.assertEqual(server.calendar_period(server.datetime.date(2026,12,15)),{'season':2026,'week':19})
        self.assertEqual(server.calendar_period(server.datetime.date(2027,1,15)),{'season':2026,'week':19})
        self.assertEqual(notifications.period_label(19),'Bowls & Playoff')
        with patch.object(notifications.invitations,'public_url',return_value='https://example.com'):
            text=notifications.email_text({'season':2026,'week':19,'game_count':2},'Member')
        self.assertIn('Bowls & Playoff',text);self.assertNotIn('Week 19',text);self.assertIn('week=19',text)

    def test_older_season_uses_only_its_advertised_postseason_sections(self):
        with patch.object(server,'fetch_json',return_value={'leagues':[{'calendar':[{'value':'3','entries':[{'value':'1'}]}]}],'events':[]}) as fetch:
            server.schedule_feed(2010,19);self.assertEqual(fetch.call_count,1)

    def test_round_classification_prefers_playoff_round_over_bowl_name(self):
        for title,expected in [('College Football Playoff First Round Game','cfp'),('College Football Playoff Quarterfinal at the Rose Bowl','cfp'),('College Football Playoff Semifinal at the Orange Bowl','semifinal'),('College Football Playoff National Championship','championship'),('Citrus Bowl','bowl')]:
            self.assertEqual(server.postseason_round({'competitions':[{'notes':[{'headline':title}]}]}),expected)
        self.assertEqual(server.postseason_round({'_cfp':True,'competitions':[{}]}),'cfp')

    def test_weighted_final_live_records_pushes_and_regular_season(self):
        self.login()
        with server.db() as c:
            uid=c.execute('SELECT id FROM users').fetchone()[0]
            for i,(kind,value) in enumerate(server.POSTSEASON_VALUES.items()):
                for status in ('final','live'):
                    gid=f'{kind}-{status}'
                    server.put_game(c,{'id':gid,'included':True,'spread':-3.5,'status':status,'homeScore':28,'awayScore':21,'postseasonRound':kind},2026,19)
                    c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,gid,2026,19,'home'))
            for gid,spread,expected in [('push',-7,.5),('loss',-10,0)]:
                server.put_game(c,{'id':gid,'included':True,'spread':spread,'status':'final','homeScore':28,'awayScore':21,'postseasonRound':'championship'},2026,19)
                c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,gid,2026,19,'home'))
            server.put_game(c,{'id':'regular','included':True,'spread':-3.5,'status':'final','homeScore':28,'awayScore':21,'postseasonRound':'championship'},2026,12)
            c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,'regular',2026,12,'home'))
        state=self.call('state?season=2026&week=19')[1]
        row=state['weeklyStandings'][0];self.assertEqual(row['points'],9.5)
        self.assertEqual((row['wins'],row['losses'],row['pushes'],row['winPercentage']),(4,1,1,80))
        self.assertEqual(state['standings'][0]['points'],10.5)
        live=state['weeklyLiveStandings']['rows'][0];self.assertEqual(live['livePoints'],9);self.assertEqual(live['projectedPoints'],18.5);self.assertEqual(live['liveWins'],4)
        self.assertEqual(self.call('state?season=2025&week=19')[1]['standings'][0]['points'],0)

    def championship(self,status='scheduled',offset=3600):
        import datetime,time
        g={'id':'champ','home':'Home','away':'Away','included':True,'spread':-3.5,'postseasonRound':'championship','status':status,'homeScore':28,'awayScore':21,'kickoff':datetime.datetime.fromtimestamp(time.time()+offset,datetime.timezone.utc).isoformat()}
        with server.db() as c:server.put_game(c,g,2026,19)
        return g

    def test_championship_prediction_validation_privacy_and_lock(self):
        self.championship();body={'season':2026,'week':19,'gameId':'champ','awayScore':21,'homeScore':28}
        self.assertEqual(self.call('championship-prediction',body)[0],401)
        self.login()
        for value in (None,True,-1,201,2.5,'21'):
            self.assertEqual(self.call('championship-prediction',{**body,'awayScore':value})[0],400)
        self.assertEqual(self.call('championship-prediction',{**body,'gameId':'other'})[0],409)
        self.assertEqual(self.call('championship-prediction',body)[0],200)
        state=self.call('state?season=2026&week=19')[1];self.assertEqual(state['championship']['prediction'],{'awayScore':21,'homeScore':28});self.assertNotIn('tiebreakError',state['standings'][0])
        with server.db() as c:c.execute("INSERT INTO users VALUES('friend','Friend','friend@example.com','unused','member',1)")
        with server.db() as c:self.assertIsNone(server.championship_state(c,2026,'friend')['prediction'])
        self.championship(offset=-1)
        self.assertEqual(self.call('championship-prediction',{**body,'homeScore':29})[0],409)
        state=self.call('state?season=2026&week=19')[1];self.assertTrue(state['championship']['locked']);self.assertEqual(state['championship']['prediction']['homeScore'],28)

    def test_championship_tiebreaker_orders_only_equal_points_after_final(self):
        self.login();self.championship()
        with server.db() as c:
            c.execute('DELETE FROM users')
            for uid,name,prediction in [('a','Zed',(21,28)),('b','Bee',(20,27)),('c','Cee',(22,29)),('d','Abe',None),('e','Winner',(0,0))]:
                c.execute('INSERT INTO users VALUES(?,?,?,?,?,?)',(uid,name,uid+'@example.com','unused','member',1))
                if prediction:c.execute('INSERT INTO championship_predictions VALUES(?,?,?,?,?)',(uid,2026,'champ',*prediction))
            c.execute("INSERT INTO picks VALUES('e','champ',2026,19,'home')")
            before=server.standings(c,2026);self.assertEqual({r['rank'] for r in before},{1});self.assertTrue(all('tiebreakError' not in r for r in before))
        self.championship(status='final',offset=-1)
        with server.db() as c:
            rows=server.standings(c,2026);self.assertEqual([r['id'] for r in rows],['e','a','b','c','d']);self.assertEqual([r['rank'] for r in rows],[1,2,3,3,5])
            self.assertEqual(rows[1]['tiebreakError'],0);self.assertIsNone(rows[-1]['tiebreakError'])
            self.assertEqual([r['id'] for r in server.standings(c,2026,week=19)],[r['id'] for r in rows])
            self.assertEqual({r['rank'] for r in server.standings(c,2026,week=12)},{1})
            self.assertEqual({r['rank'] for r in server.standings(c,2025)},{1})
            self.assertEqual([r['id'] for r in server.standings(c,2026,include_live=True)[1]['rows']],[r['id'] for r in rows])
            game=server.championship_game(c,2026);game['homeScore']=27;game['awayScore']=20;server.put_game(c,game,2026,19)
            rows=server.standings(c,2026);self.assertEqual(rows[1]['id'],'b')

    def test_round_frozen_on_publish_and_one_championship(self):
        self.login()
        for gid in ('one','two'):
            with server.db() as c:server.put_game(c,{**self.event(gid),'id':gid,'kickoff':'2099-12-20T18:00Z','home':'Home','away':'Away','status':'scheduled','spread':-3.5,'included':False},2026,19)
        self.assertEqual(self.call('admin/slate',{'season':2026,'week':19,'games':[{'id':gid,'included':True,'postseasonRound':'championship','spread':-3.5} for gid in ('one','two')]})[0],409)
        with server.db() as c:self.assertFalse(any(g['included'] for g in server.game_rows(c,2026,19)))
        body={'season':2026,'week':19,'games':[{'id':'one','included':True,'postseasonRound':'semifinal','spread':-3.5}]}
        self.assertEqual(self.call('admin/slate',body)[0],200)
        self.assertEqual(self.call('admin/slate',{**body,'games':[{'id':'one','included':True,'postseasonRound':'championship'}]})[0],409)
        self.assertEqual(self.call('admin/slate',{**body,'games':[{'id':'two','included':False,'postseasonRound':'invalid'}]})[0],400)
