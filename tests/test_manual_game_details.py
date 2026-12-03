import unittest, datetime, time
import test_app
import test_manual_games
import server

class ManualGameDetailTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login
    add=test_manual_games.ManualGameTests.add
    state=test_manual_games.ManualGameTests.state

    def edit(self,game,**changes):
        details=server.manual_details(game)
        return self.call('admin/game/update',{'season':2026,'week':14,'id':game['id'],'expected':details,**details,**changes})

    def test_update_published_game_preserves_picks_and_freezes_old_editors(self):
        self.login();self.add();game=self.state()['games'][0]
        with server.db() as c:
            game['included']=True;server.put_game(c,game,2026,14)
            uid=c.execute('SELECT id FROM users').fetchone()[0];c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,game['id'],2026,14,'away'))
        new_time=datetime.datetime.fromtimestamp(time.time()+172800,datetime.timezone.utc).isoformat()
        self.assertEqual(self.edit(game,kickoff=new_time)[0],409)
        status,_=self.edit(game,kickoff=new_time,awayConference=' AHSAA 6A ',homeConference='AHSAA 6A',venue='Protective Stadium',venueLocation='Birmingham, AL',confirmed=True)
        self.assertEqual(status,200)
        updated=self.state()['games'][0]
        self.assertEqual(updated['kickoff'],new_time);self.assertEqual(updated['awayConference'],'AHSAA 6A')
        self.assertEqual(updated['venue'],'Protective Stadium');self.assertEqual(updated['venueLocation'],'Birmingham, AL')
        self.assertEqual(updated['spread'],-22.5);self.assertTrue(updated['included']);self.assertTrue(updated['canEditManual'])
        self.assertEqual(updated['kickoffHistory'][0]['previous'],game['kickoff'])
        self.assertEqual(self.state()['picks'][game['id']],'away')
        self.assertEqual(self.edit(game,venue='Stale overwrite')[0],409)

    def test_metadata_can_change_after_lock_but_kickoff_cannot_reopen(self):
        self.login();self.add();game=self.state()['games'][0]
        with server.db() as c:
            game.update(kickoff='2020-01-01T12:00:00Z',status='live');server.put_game(c,game,2026,14)
        self.assertEqual(self.edit(game,venue='Updated venue',awayConference='6A')[0],200)
        game=self.state()['games'][0]
        self.assertEqual(self.edit(game,kickoff='2099-12-01T12:00:00Z',confirmed=True)[0],409)
        self.assertEqual(self.state()['games'][0]['kickoff'],'2020-01-01T12:00:00Z')

    def test_invalid_fields_missing_timezones_and_feed_games(self):
        self.login();self.add();game=self.state()['games'][0]
        for changes in [{'venue':'x'*201},{'awayConference':'x'*121},{'homeConference':False},{'venueLocation':'Bad\nLocation'},{'kickoff':'bad'},{'kickoff':'2099-01-01T12:00'},{'kickoff':'2020-01-01T12:00Z'}]:
            with self.subTest(changes=changes):self.assertEqual(self.edit(game,**changes)[0],400)
        with server.db() as c:
            feed={**game,'id':'401999123'};feed.pop('source');server.put_game(c,feed,2026,14)
        self.assertEqual(self.edit(feed,venue='No')[0],409)
        self.assertFalse(next(g for g in self.state()['games'] if g['id']==feed['id'])['canEditManual'])
        self.assertEqual(self.call('admin/game/update',{'season':2026,'week':13,'id':game['id'],'expected':server.manual_details(game)})[0],404)

    def test_authentication_roles_and_origin(self):
        self.assertEqual(self.call('admin/game/update',{})[0],401)
        self.login();self.add();game=self.state()['games'][0]
        self.assertEqual(self.call('admin/game/update',{'id':game['id']},origin='https://evil.example')[0],403)
        code=self.call('admin/invite',{'name':'Member'})[1]['code'];self.call('register',{'email':'another@example.com','password':'member-password-123','code':code})
        self.assertEqual(self.edit(game,venue='No')[0],403)

    def test_create_with_details_and_legacy_edit(self):
        self.login()
        game={'away':'Auburn','home':'Thompson','spread':-7.5,'kickoff':'2099-01-01T12:00:00Z','awayConference':'6A','homeConference':'6A','venue':'Stadium','venueLocation':'Birmingham, AL'}
        self.assertEqual(self.call('admin/game',{'season':2026,'week':14,'game':game})[0],200)
        game=self.state()['games'][0];self.assertEqual(game['venue'],'Stadium')
        with server.db() as c:game.pop('source');server.put_game(c,game,2026,14)
        self.assertEqual(self.edit(game,venueLocation='Auburn, AL')[0],200)
        self.assertEqual(self.state()['games'][0]['venueLocation'],'Auburn, AL')
