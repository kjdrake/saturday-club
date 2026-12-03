import unittest, time, datetime
import test_app
import server

class ManualGameTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login

    def add(self,spread=-22.5):
        game={'away':'Auburn','home':'Thompson','spread':spread,'kickoff':datetime.datetime.fromtimestamp(time.time()+86400,datetime.timezone.utc).isoformat()}
        status,result=self.call('admin/game',{'season':2026,'week':14,'game':game})
        return status,result

    def state(self,week=14):return self.call(f'state?season=2026&week={week}')[1]

    def test_create_negative_and_delete_only_selected_period(self):
        self.login();self.assertEqual(self.add()[0],200)
        game=self.state()['games'][0]
        self.assertEqual(game['spread'],-22.5);self.assertEqual(game['source'],'manual');self.assertTrue(game['canDeleteManual'])
        with server.db() as c:server.put_game(c,game,2025,14)
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':13,'id':game['id']})[0],404)
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':game['id']})[0],200)
        self.assertEqual(self.state()['games'],[])
        with server.db() as c:self.assertEqual(len(server.game_rows(c,2025,14)),1)
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':game['id']})[0],404)

    def test_legacy_manual_games_can_be_deleted(self):
        self.login();self.add();game=self.state()['games'][0]
        with server.db() as c:
            game.pop('source');server.put_game(c,game,2026,14)
        self.assertTrue(self.state()['games'][0]['canDeleteManual'])
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':game['id']})[0],200)

    def test_rechecks_published_games_saved_picks_and_feed_origin(self):
        self.login();self.add();game=self.state()['games'][0]
        with server.db() as c:
            game['included']=True;server.put_game(c,game,2026,14)
        self.assertFalse(self.state()['games'][0]['canDeleteManual'])
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':game['id']})[0],409)
        with server.db() as c:
            game['included']=False;server.put_game(c,game,2026,14)
            uid=c.execute('SELECT id FROM users').fetchone()[0]
            c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,game['id'],2026,14,'home'))
        self.assertFalse(self.state()['games'][0]['canDeleteManual'])
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':game['id']})[0],409)
        with server.db() as c:
            feed={**game,'id':'401999123'};feed.pop('source');server.put_game(c,feed,2026,14)
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':feed['id'],'canDeleteManual':True})[0],409)
        with server.db() as c:self.assertEqual(c.execute('SELECT count(*) FROM picks').fetchone()[0],1)

    def test_authorization_and_origin(self):
        body={'season':2026,'week':14,'id':'missing'}
        self.assertEqual(self.call('admin/game/delete',body)[0],401)
        self.login();self.add();body['id']=self.state()['games'][0]['id']
        self.assertEqual(self.call('admin/game/delete',body,origin='https://evil.example')[0],403)
        code=self.call('admin/invite',{'name':'Member'})[1]['code']
        self.call('register',{'email':'member@example.com','password':'member-password-123','code':code})
        self.assertEqual(self.call('admin/game/delete',body)[0],403)

    def test_invalid_spreads_rejected(self):
        self.login()
        for value in [None,True,float('nan'),float('inf'),-100.5,100.5,'-7.5']:
            with self.subTest(value=value):self.assertEqual(self.add(value)[0],400)
        for value in [-100,-7.5,0,7.5,100]:self.assertEqual(self.add(value)[0],200)
