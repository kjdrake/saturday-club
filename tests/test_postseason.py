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
        self.assertEqual(state['standings'][0]['points'],1);self.assertEqual(state['weeklyStandings'][0]['points'],1)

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
