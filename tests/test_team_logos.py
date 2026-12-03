import unittest,base64,io,json,sqlite3
from PIL import Image,PngImagePlugin
import test_app,test_manual_games,server

class TeamLogoTests(unittest.TestCase):
    setUp=test_app.AppTests.setUp
    tearDown=test_app.AppTests.tearDown
    call=test_app.AppTests.call
    login=test_app.AppTests.login
    add=test_manual_games.ManualGameTests.add
    state=test_manual_games.ManualGameTests.state

    def png(self,color='red',size=(512,256)):
        output=io.BytesIO();info=PngImagePlugin.PngInfo();info.add_text('private-note','strip this metadata')
        Image.new('RGBA',size,color).save(output,format='PNG',pnginfo=info)
        return 'data:image/png;base64,'+base64.b64encode(output.getvalue()).decode()

    def create(self,**logos):
        g={'away':'Auburn','home':'Thompson','spread':-7.5,'kickoff':'2099-12-01T18:00:00Z',**logos}
        return self.call('admin/game',{'season':2026,'week':14,'game':g})

    def edit(self,g,**changes):
        details=server.manual_details(g)
        return self.call('admin/game/update',{'season':2026,'week':14,'id':g['id'],'expected':details,**details,**changes})

    def image_request(self,ident,cookie=None):
        env={'PATH_INFO':'/api/team-logo/'+ident,'REQUEST_METHOD':'GET','QUERY_STRING':'','HTTP_COOKIE':self.cookie if cookie is None else cookie}
        response={}
        def start(status,headers):response.update(status=int(status[:3]),headers=dict(headers))
        data=b''.join(server.application(env,start));return response,data

    def test_upload_resize_strip_metadata_and_authenticated_image_delivery(self):
        self.login();self.assertEqual(self.create(awayLogo=self.png(),homeLogo=self.png('blue'))[0],200)
        g=self.state()['games'][0];self.assertNotIn('awayLogo',g);self.assertNotEqual(g['awayLogoId'],g['homeLogoId'])
        response,png=self.image_request(g['awayLogoId']);self.assertEqual(response['status'],200);self.assertEqual(response['headers']['Content-Type'],'image/png');self.assertEqual(response['headers']['X-Content-Type-Options'],'nosniff')
        with Image.open(io.BytesIO(png)) as image:
            self.assertEqual(image.size,(256,128));self.assertEqual(image.mode,'RGBA');self.assertNotIn('private-note',image.info)
        self.assertEqual(self.image_request(g['awayLogoId'],cookie='')[0]['status'],401)
        self.assertEqual(self.image_request('../server.py')[0]['status'],404)
        self.assertEqual(self.image_request('f'*64)[0]['status'],404)
        # A normal SQLite backup includes the image bytes.
        with server.db() as c,sqlite3.connect(self.temp.name+'/backup.db') as backup:
            c.backup(backup);self.assertEqual(bytes(backup.execute('SELECT png FROM team_logos WHERE id=?',(g['awayLogoId'],)).fetchone()[0]),png)

    def test_replacement_removal_and_shared_logo_cleanup(self):
        self.login();self.create(awayLogo=self.png(),homeLogo=self.png())
        g=self.state()['games'][0];old=g['awayLogoId'];self.assertEqual(old,g['homeLogoId'])
        with server.db() as c:server.put_game(c,g,2025,14)
        self.assertEqual(self.edit(g,awayLogo=self.png('blue'),homeLogo=None)[0],200)
        updated=self.state()['games'][0];self.assertNotEqual(updated['awayLogoId'],old);self.assertNotIn('homeLogoId',updated)
        self.assertEqual(self.image_request(old)[0]['status'],200,'Other season still references this logo')
        self.assertEqual(self.edit(g,awayLogo=None)[0],409,'Old editor must not overwrite a newer logo')
        self.assertEqual(self.edit(updated,awayLogo=None)[0],200)
        self.assertEqual(self.image_request(updated['awayLogoId'])[0]['status'],404)
        with server.db() as c:self.assertEqual(c.execute('SELECT count(*) FROM team_logos').fetchone()[0],1)

    def test_invalid_uploads_are_atomic_and_cannot_replace_saved_logos(self):
        self.login();self.create(awayLogo=self.png());g=self.state()['games'][0]
        for value in ['https://example.com/logo.svg','data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,@@@','data:image/png;base64,'+base64.b64encode(b'<svg>bad</svg>').decode(),123,'data:image/png;base64,'+'A'*410000,self.png(size=(2048,2048))]:
            with self.subTest(value=str(value)[:40]):self.assertEqual(self.edit(g,awayLogo=value)[0],400)
        self.assertEqual(self.state()['games'][0]['awayLogoId'],g['awayLogoId'])
        before=len(self.state()['games']);self.assertEqual(self.create(awayLogo=self.png('green'),homeLogo='bad')[0],400)
        self.assertEqual(len(self.state()['games']),before)
        with server.db() as c:self.assertEqual(c.execute('SELECT count(*) FROM team_logos').fetchone()[0],1)

    def test_permissions_and_delete_cleanup(self):
        self.assertEqual(self.create(awayLogo=self.png())[0],401)
        self.login();self.create(awayLogo=self.png());g=self.state()['games'][0]
        self.assertEqual(self.call('admin/game/delete',{'season':2026,'week':14,'id':g['id']})[0],200)
        self.assertEqual(self.image_request(g['awayLogoId'])[0]['status'],404)
        self.create();g=self.state()['games'][0];code=self.call('admin/invite',{'name':'Member'})[1]['code'];self.call('register',{'email':'logos@example.com','password':'member-password-123','code':code})
        self.assertEqual(self.edit(g,awayLogo=self.png())[0],403)
