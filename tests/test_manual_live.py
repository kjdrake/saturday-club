import unittest,datetime,time
from unittest.mock import patch
import test_app,test_manual_games,server

class ManualLiveTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login
    add=test_manual_games.ManualGameTests.add
    state=test_manual_games.ManualGameTests.state

    def fixture(self):
        self.login();self.add();game=self.state()['games'][0]
        with server.db() as c:
            game.update(included=True,kickoff='2020-01-01T18:00:00Z');server.put_game(c,game,2026,14)
            uid=c.execute('SELECT id FROM users').fetchone()[0]
            c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,game['id'],2026,14,'home'))
        return game

    def update(self,g,**changes):
        return self.call('admin/game/live',{'season':2026,'week':14,'id':g['id'],'expected':server.manual_live_snapshot(g),'status':'live','awayScore':7,'homeScore':14,'manualQuarter':'Q2','clock':'05:30',**changes})

    def test_live_projections_final_settlement_and_picks_preserved(self):
        g=self.fixture();self.assertTrue(self.state()['games'][0]['canUpdateManual'])
        self.assertEqual(self.update(g)[0],200);state=self.state();g=state['games'][0];uid=state['user']['id']
        self.assertEqual((g['status'],g['period'],g['clock']),('live','Q2 · 05:30','05:30'))
        self.assertEqual(next(row for row in state['weeklyLiveStandings']['rows'] if row['id']==uid)['livePoints'],0)
        self.assertEqual(state['liveStandings']['manualGames'],1);self.assertFalse(state['liveStandings']['stale'])
        self.assertEqual(self.update(g,homeScore=35,manualQuarter='Q4',clock='00:24')[0],200)
        state=self.state();g=state['games'][0]
        self.assertEqual(next(row for row in state['weeklyLiveStandings']['rows'] if row['id']==uid)['livePoints'],1)
        self.assertEqual(next(row for row in state['standings'] if row['id']==uid)['points'],0)
        self.assertEqual(self.update(g,status='final',confirmed=True,homeScore=35)[0],200)
        state=self.state();g=state['games'][0]
        self.assertEqual(next(row for row in state['standings'] if row['id']==uid)['points'],1)
        self.assertEqual(next(row for row in state['liveStandings']['rows'] if row['id']==uid)['livePoints'],0)
        self.assertEqual(state['picks'][g['id']],'home');self.assertEqual(g['spread'],-22.5)
        self.assertEqual(self.update(g)[0],409)
        self.assertEqual(self.update(g,status='final',confirmed=True,homeScore=0)[0],200)
        self.assertEqual(next(row for row in self.state()['standings'] if row['id']==uid)['points'],0)

    def test_halftime_overtime_manual_freshness_and_stale_editors(self):
        g=self.fixture();old=dict(g)
        self.assertEqual(self.update(g,manualQuarter='HT',clock='')[0],200);g=self.state()['games'][0]
        self.assertEqual((g['period'],g['clock']),('Halftime',''))
        self.assertEqual(self.update(old,homeScore=99)[0],409)
        self.assertEqual(self.update(g,manualQuarter='OT',clock='')[0],200);g=self.state()['games'][0]
        self.assertEqual((g['period'],g['quarter']),('Overtime',5))
        with server.db() as c:g['manualUpdatedAt']='2020-01-01T18:00:00Z';server.put_game(c,g,2026,14)
        self.assertFalse(self.state()['liveStandings']['stale'],'Manual clocks are snapshots, not delayed automatic feeds')
        self.assertEqual(self.update(g,status='void',confirmed=True)[0],200)
        self.assertEqual(self.state()['games'][0]['status'],'void')

    def test_invalid_values_and_result_confirmation(self):
        g=self.fixture()
        for changes in [{'awayScore':True},{'homeScore':-1},{'homeScore':201},{'awayScore':1.5},{'clock':'5:30'},{'clock':'15:01'},{'clock':'12:60'},{'clock':'99:00'},{'clock':None},{'manualQuarter':'Q5'},{'status':'scheduled'}]:
            with self.subTest(changes=changes):self.assertEqual(self.update(g,**changes)[0],400)
        self.assertEqual(self.update(g,status='final')[0],409)
        self.assertEqual(self.update(g,status='void')[0],409)
        self.assertEqual(self.update(g,awayScore=0,homeScore=0,clock='00:00')[0],200)

    def test_future_unpublished_feed_and_wrong_week_protected(self):
        g=self.fixture()
        with server.db() as c:
            g['kickoff']='2099-01-01T18:00:00Z';server.put_game(c,g,2026,14)
        self.assertEqual(self.update(g)[0],409)
        with server.db() as c:
            g.update(kickoff='2020-01-01T18:00:00Z',included=False);server.put_game(c,g,2026,14)
        self.assertEqual(self.update(g)[0],409)
        with server.db() as c:
            feed={**g,'id':'401999123','included':True};feed.pop('source');server.put_game(c,feed,2026,14)
        self.assertEqual(self.update(feed)[0],409)
        self.assertEqual(self.call('admin/game/live',{'season':2026,'week':13,'id':g['id']})[0],404)

    def test_role_and_origin(self):
        self.assertEqual(self.call('admin/game/live',{})[0],401)
        g=self.fixture()
        self.assertEqual(self.call('admin/game/live',{},origin='https://evil.example')[0],403)
        code=self.call('admin/invite',{'name':'Member'})[1]['code'];self.call('register',{'email':'viewer@example.com','password':'member-password-123','code':code})
        self.assertEqual(self.update(g)[0],403)

    def test_manual_updates_do_not_hide_delayed_automatic_feeds(self):
        g=self.fixture();self.update(g)
        with server.db() as c:
            auto={**g,'id':'401123999','source':'espn','status':'live','awayScore':7,'homeScore':14,'feedCheckedAt':'2020-01-01T18:00:00Z'};server.put_game(c,auto,2026,14)
        board=self.state()['liveStandings'];self.assertEqual(board['manualGames'],1);self.assertTrue(board['stale'])
        with server.db() as c:auto['feedCheckedAt']=server.now_iso();server.put_game(c,auto,2026,14)
        self.assertFalse(self.state()['liveStandings']['stale'])
