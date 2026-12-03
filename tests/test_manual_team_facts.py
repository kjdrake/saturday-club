import unittest
import test_app,test_manual_games,server

class ManualTeamFactTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login
    add=test_manual_games.ManualGameTests.add
    state=test_manual_games.ManualGameTests.state

    def edit(self,g,**fields):
        details=server.manual_details(g)
        return self.call('admin/game/update',{'season':2026,'week':14,'id':g['id'],'expected':details,**details,**fields})

    def test_create_update_clear_and_preserve_game_state_after_kickoff(self):
        self.login()
        g={'away':'Auburn','home':'Thompson','spread':-7.5,'kickoff':'2099-12-01T18:00:00Z','awayRank':125,'homeRank':2,'awayRecord':' 12 – 0 ','homeRecord':'11-1-1'}
        self.assertEqual(self.call('admin/game',{'season':2026,'week':14,'game':g})[0],200)
        g=self.state()['games'][0];self.assertEqual((g['awayRank'],g['homeRank'],g['awayRecord'],g['homeRecord']),(125,2,'12-0','11-1-1'))
        with server.db() as c:
            g.update(kickoff='2020-01-01T18:00:00Z',status='live',included=True,awayScore=7,homeScore=21)
            server.put_game(c,g,2026,14);uid=c.execute('SELECT id FROM users').fetchone()[0];c.execute('INSERT INTO picks VALUES(?,?,?,?,?)',(uid,g['id'],2026,14,'home'))
        self.assertEqual(self.edit(g,awayRank=1,homeRank=None,awayRecord='13-0',homeRecord='')[0],200)
        updated=self.state()['games'][0]
        self.assertEqual((updated['awayRank'],updated['homeRank'],updated['awayRecord'],updated['homeRecord']),(1,None,'13-0',''))
        for key in ['spread','status','kickoff','awayScore','homeScore','included']:self.assertEqual(updated[key],g[key])
        self.assertEqual(self.state()['picks'][g['id']],'home')
        self.assertEqual(self.edit(g,homeRank=3)[0],409,'Stale editors must not overwrite newer team details')

    def test_invalid_values_and_omitted_fields(self):
        self.login();self.add();g=self.state()['games'][0]
        for field,value in [('awayRank',0),('homeRank',1000),('awayRank',1.5),('homeRank',True),('awayRank','2'),('awayRecord','12 wins'),('homeRecord','12-'),('awayRecord','1000-1'),('homeRecord',None),('awayRecord','<script>')]:
            with self.subTest(field=field,value=value):self.assertEqual(self.edit(g,**{field:value})[0],400)
        self.assertEqual(self.edit(g,awayRank=999,homeRank=1,awayRecord='0-0',homeRecord='2-1-0')[0],200)
        g=self.state()['games'][0]
        body={'season':2026,'week':14,'id':g['id'],'expected':server.manual_details(g),'kickoff':g['kickoff'],'venue':'New venue'}
        self.assertEqual(self.call('admin/game/update',body)[0],200)
        updated=self.state()['games'][0];self.assertEqual(updated['awayRank'],999);self.assertEqual(updated['homeRecord'],'2-1-0')
