# Saturday Club

College football against-the-spread pick’em for a group of friends. Includes a responsive browser app, authenticated Python WSGI API, SQLite storage, commissioner controls, ESPN score/odds adapter, optional The Odds API adapter, Docker Compose, and automatic HTTPS. No real-money wagering.

## Preview versus shared app

The published Sites version is a **static interactive preview**. Sample games, odds, scores, member records, and season history are explicitly labeled. Its picks and admin changes persist only in the current browser. It is not a shared live league.

Running the included Python server switches the same interface to authenticated shared mode. It starts with an empty league and no fabricated results. Use the admin account to sync games, select the weekly slate, and generate single-use invitation codes. Friends register using those codes; users cannot self-assign the admin role. This release supports one league with independent competitions by season and week (regular-season weeks 1–18 plus a separate Bowls & Playoff slate).

## Run locally

Python 3.12 is recommended. Install server dependencies first with `python -m pip install -r requirements.txt`.

```sh
export ADMIN_EMAIL=you@example.com
export ADMIN_NAME=Commissioner
read -s -p 'Initial admin password (12+ characters): ' ADMIN_PASSWORD
export ADMIN_PASSWORD
export COOKIE_SECURE=false
python server.py
```

Open http://localhost:8000. In another terminal run `python sync.py` for background updates. Set the same DATABASE_PATH if overriding it. For production use Gunicorn via Docker; wsgiref is only a development server. ADMIN_PASSWORD bootstraps the first account only. Remove the bootstrap environment values after creating the admin. Keep the password in a password manager. Members can use Forgot password? once SES email is configured; see [password recovery and security](docs/security.md). Changing ADMIN_PASSWORD after bootstrap does not change an existing account password.

## Automatic AWS deployments with GitHub Actions

For the recommended EC2 + ECR + GitHub OIDC pipeline, follow [the one-time AWS setup guide](infra/README.md). Pull requests run tests; passing changes merged into `main` deploy automatically after AWS setup. It includes a CloudFormation stack, persistent encrypted storage, HTTPS, scheduled S3 backups, and health-check rollback. No AWS resources are provisioned just by committing the workflow.

## Manual deployment on Lightsail or EC2 (alternative)

1. Create an Ubuntu instance with at least 1 GB RAM; attach a static IP. Allow inbound TCP 80 and 443 and restrict SSH to your IP. Do not expose 8000. Install Docker Engine and the Compose plugin using Docker's official Ubuntu instructions.
2. Point a domain's A record at the static IP. Copy this source to the instance.
3. Copy `.env.example` to `.env`, set DOMAIN, ADMIN_EMAIL, ADMIN_NAME, and a long random ADMIN_PASSWORD. Keep COOKIE_SECURE=true. Optionally set ODDS_API_KEY. Protect `.env` with `chmod 600 .env`.
4. Run `docker compose up -d --build`. Caddy provisions HTTPS; visit `https://YOUR_DOMAIN`. Sign in with the initial admin credentials.
5. Select season/week, click **Sync public feeds**, choose games with available lines, and save the slate. Create invite codes under Commissioner tools and share them yourself. Codes expire after 7 days and work once.
6. Check `docker compose logs --tail=50 app scores`. After bootstrap, remove ADMIN_PASSWORD from `.env` and recreate the containers. SQLite users persist in the Docker volume.

This is intentionally a simple, low-cost **single-instance** AWS deployment. Use EBS-backed storage and scheduled, encrypted EBS snapshots. Do not run independent replicas with separate SQLite databases. For multi-instance operation migrate persistence and sessions to RDS/PostgreSQL and use one scheduled feed worker. No AWS resources were provisioned by this task.

For a consistent manual backup while the app runs:

```sh
docker compose exec -T app python -c "import sqlite3; s=sqlite3.connect('/data/club.db'); d=sqlite3.connect('/data/backup.db'); s.backup(d); d.close()"
docker compose cp app:/data/backup.db ./backup.db
```

Encrypt and store backups outside the instance. Test a restore before relying on them.

## Feeds and rules

- ESPN public scoreboard: live scores and available bookmaker odds. No key required. This is an unofficial public endpoint with no availability guarantee; verify its usage terms before operating the app. Updates are polling, not a streaming feed.
- The Odds API: optional server-side ODDS_API_KEY; US college-football spreads from public bookmakers. An API subscription/quota may be required. Current provider team names must match ESPN names; unmatched games use ESPN odds or a manually entered line.
- The background worker polls selected weeks about every 15 seconds near game day. Visible browser tabs refresh the leaderboard every 5 seconds, including while picks or a commissioner slate are being edited. Unsaved selections are merged with server updates; started games always use the saved server-side pick. Feed failures retain the last known results and update time, and a feed without a successful check for 60 seconds is labeled delayed. Admin sync is rate-limited to once per 12 seconds per week. The optional betting feed is cached for 10 minutes independently of the score refresh, and published spreads stay fixed unless a commissioner explicitly corrects them before kickoff. No simulated live updates are used in shared mode.
- Lines freeze when a game is first included. Feed refreshes do not change a published line. Commissioners can explicitly correct it before kickoff using Edit beside the spread, with a scoring-impact confirmation and a visible correction notice. Picks and spreads lock on the server at kickoff. A game with picks cannot be removed. If no spread is available, the commissioner must enter a line before selecting it.
- Regular-season cover: 1 point; postseason covers: bowl 1.5, CFP first round/quarterfinal 2, semifinal 2.5, championship 3. Push: 0.5. Miss or no pick: 0. Final games are graded dynamically, so score corrections update standings. Canceled/postponed games are void (0 points). Commissioners can use Set result to grade a manually added game or correct a result. Feed-backed games may be overwritten by a subsequent sync. Equal points share a rank until the final championship score tiebreaker is available. Missed picks earn 0 but are not recorded as losses in W–L–P.
- Seasons are retained independently. The UI initially lists 2024–2026. Use Commissioner tools → Season & week → Open season to manage any new season from 2000–2100. Seasons with saved games appear automatically in the season selector and archive. Postseason uses the separate Bowls & Playoff selection. Multiple independent friend groups are not included.

## Security and operation

Passwords use salted scrypt, session tokens are stored as SHA-256 hashes, cookies are HttpOnly/SameSite with Secure enabled by default. All API mutations enforce authentication/roles, JSON content type, and same-origin checks. Disabled accounts lose active sessions. The API never exposes other members' unstarted-game picks. There is a bounded in-process login limiter; put AWS WAF or equivalent edge rate limits in front for broader public access. This is a small-group implementation, not a hardened high-volume service. SQLite transactions keep slate saves and pick submissions atomic.

## Checks

```sh
python -m unittest discover -s tests -v
node --check dist/app.js
```

## Team logos and appearance

The interface uses the 4th & Soul family palette: warm charcoal, cream, and antique gold. Saturday Club has its own SC badge, with shared identity rules in [the brand guide](BRAND.md). Weekly game selection uses shared grid columns for matchups, result buttons, and spreads at desktop and mobile widths. Team marks come from ESPN's public team directory/CDN; 142 logos are cached locally in `dist/assets/team-logos/`. The school directory also resolves manually entered names (for example, Texas A&M). Other schools use the CDN, with an abbreviation badge if no logo is available.

To refresh the directory and cache logos for another set of regular-season weeks:

```sh
python infra/fetch_team_logos.py --season 2026 --weeks 11 12 13
```

## Build a weekly slate

In **Commissioner tools**, choose the week at the top and click **Refresh games**. Use the search, conference selector, and ranking selector to find matchups. A conference filter includes games involving either team from that conference; **Conference matchups only** requires both teams to share a conference and excludes independents. Rankings support **Any Top 25 team** or **Top 25 vs. Top 25** (both teams ranked 1–25).

Check games individually or use **Add visible** / **Remove visible** for the filtered results. Selections survive filter changes and feed refreshes while you keep the page open. **Your slate** shows the selected games for review; **Publish weekly slate** saves only changed games, preserving selections hidden by a filter. Draft changes are held in the browser until published; publish or discard them before changing weeks or reloading the page. A missing spread must be entered before a game can be selected. Started games and games with submitted picks cannot be removed, and published spreads stay fixed unless a commissioner explicitly corrects them before kickoff.

Players receive only published games and may pick as many or as few as they like. Clicking an already selected side again clears it before kickoff; save picks to persist the change. A skipped game earns 0 points and does not count as a loss in W–L–P. Existing season records and picks are preserved by this update.

Conference IDs are captured from the public ESPN game feed when refreshed. The local school directory supplies conference labels for manually entered games and older records that have no stored conference metadata; that directory reflects the season used to generate it. Unknown schools appear as **Other / unknown** rather than being assigned a conference by guesswork.


## Live projected standings

The leaderboard defaults to **Live projections**, with **Final results** available separately. Projections combine settled season points with the current against-the-spread outcome of each saved pick on an in-progress published game: covering earns the game’s point value (1 regular-season point or 1.5–3 postseason points), pushing earns 0.5, and trailing earns 0. Rank arrows compare that projected rank with the final-results rank. Standings and the scoreboard’s side leaderboard update automatically; changed scores, points, and ranks receive a brief highlight. Reduced-motion preferences are respected.

Only started games reported as in progress affect projections. Scheduled games never reveal another member’s picks through projected points or live-pick counts. Final games settle into official points and stop contributing live points, so they are not counted twice. Canceled/void games do not contribute. Ties share a rank, and calculations include all published games in the selected season across weeks. Only saved picks count; an unsaved selection is never used to calculate the league’s standings. If a game locks before a local change is submitted, the saved server pick wins.

Updates use polling rather than a streaming feed: roughly 15 seconds between score checks plus up to 5 seconds for the browser refresh, in addition to provider/network delay. The last successful feed-check timestamp is shown; a feed without a successful check for 60 seconds is labeled delayed, and a connection failure keeps the last standings visible. Hidden tabs pause polling and refresh when visible again. The implementation uses the existing server/database and requires no additional AWS service. Live CSV exports label final, live, and projected points separately.

## Watching games on the cards

Game cards now show larger live scores and the feed’s current quarter/clock, including halftime and overtime labels. When available in the public scoreboard feed, cards also show possession, down and distance, field position, red-zone status, timeouts, and last-play text. TV network and venue details are included when supplied. The clock is a feed snapshot, not a locally simulated countdown; optional play-by-play coverage varies by game.

Each card has a saved-pick panel showing its frozen spread, current cover/trailing/push status, projected points, and margin against the spread. Final games show settled results instead. Missing scores display a dash and await a valid score rather than inventing zero. Per-game feed-check times identify delayed cards, and an incomplete live score flags the leaderboard’s projections as incomplete. The standings page also includes **Games moving the board**, with cards for in-progress games in the selected week’s published slate.


## Scoring indicators

While the page is open, a newly received score change adds a 30-second **Score update** banner with the team and point change, a brief gold card glow, and a highlight on the scoring team. The banner survives unchanged polls and expires independently of polling; screen readers receive each update once. Reduced-motion settings disable the glow. The same indicator appears on weekly picks, the scoreboard, and live-game cards under standings.

Explicit feed-reported scoring plays receive a **Scoring play** banner even if the score totals have not arrived yet, and the latest scoring-play description is highlighted. Score decreases are labeled **Score correction** rather than celebrated. Initial loads, week/season/account changes, missing-score recovery, and a final-status change alone do not create score-change notices. Notices describe when an update was received, not the exact time a play occurred; normal polling/provider delays still apply. A point delta can include multiple plays between feed updates, so it is not interpreted as a touchdown or field goal without play data.

## Correct a published spread before kickoff

In **Commissioner tools**, choose the game’s week and click **Edit** beside its home spread. Enter the corrected home line (negative for a home favorite), optionally explain the correction, and confirm the impact before updating. This works for published manual games and feed-backed games.

Existing picks remain on the same team and use the corrected spread for scoring. A visible game-card notice shows the old/new line, correction time, and optional reason so players can review or change their selection before kickoff. Corrections record the commissioner’s name and survive feed refreshes. The server rejects edits after kickoff or once a game is live/final, rejects stale editors, and limits this action to commissioners. Ordinary bulk slate updates still cannot silently change a published line.

## Invitation links and social sign-in

Commissioner tools can create a seven-day, single-use invitation link, open a prefilled text, or send an invitation email through SES. Invitation links prefill the registration code. Google and Facebook sign-up remain invitation-only; existing members connect providers from their signed-in profile to keep their account and picks. Provider buttons appear only after configuration. Email/password sign-in remains available.

Follow [account and email setup](docs/account-setup.md) for provider callback URLs, Secrets Manager settings, SES domain verification, and the one-time infrastructure/deployer update required on existing servers. Real provider authorization and email delivery require that setup; deploying code alone does not activate them.

## Password recovery and member security

Sign in → **Forgot password?** emails a 30-minute, single-use recovery link when SES is configured. No account is created, the response does not disclose membership, and a successful reset revokes all sessions and outstanding recovery links while preserving picks and roles. See [security and recovery operations](docs/security.md) for setup, limitations, and operator recovery. The public [privacy and security page](https://4thandsoul.com/privacy.html) explains implemented controls without claiming a security certification.

## Who picked whom

Each published game card has an expandable **Who picked whom** section once the game locks. It groups saved picks under each team and its published spread, marks your own name, and lists members with no saved pick. The section keeps its open state during live refreshes and appears on picks, scoreboard and standings game cards. Existing historical/disabled members remain represented, matching season standings.

The server—not the browser clock—controls disclosure. State includes only names and IDs grouped by saved side for published games at/past a known kickoff, or confirmed live/final games. Upcoming picks, unpublished games, future canceled games and games with unknown start times are excluded. Every request is restricted to the selected season/week and requires an active signed-in account. A card can briefly show a waiting message between its local kickoff lock and the next server refresh. No game’s upcoming picks or team counts are revealed early, including to commissioners through this feature.

Phone navigation reserves its own space below the page and accounts for device safe-area insets. All five navigation targets have visible text labels and full-height tap areas; save/error toasts appear above the bar.

## Edit your display name

Open your account (bottom-left profile on desktop or the account icon in the phone header), choose **Edit name**, enter your display name or nickname, and select **Save name**. Names must contain 1–80 visible characters; extra spaces are normalized. This updates current and historical standings and revealed pick lists because those records stay attached to the same account ID. It does not change your email/password, provider connection, role or picks. Previously recorded commissioner correction names remain as audit history. Only the signed-in user’s own name can be updated.

## Slate publication emails and saving picks

Commissioners can leave **Email members when I publish this slate** checked before publishing. When SES is configured, publishing atomically records the slate and queues an individual email for each active member with a valid league email and slate emails enabled. The checkbox can be unchecked to publish quietly. For an already-published slate, use **Preview / email published slate**. A week with no upcoming published games cannot be emailed.

The email links directly to the selected season/week and explains: choose either team for any games you want to play, tap **Save picks**, and look for **All picks saved**. Selecting a team alone does not save it. Each game locks at its own kickoff; skipped games earn 0. The pick sheet repeats these instructions and shows a visible unsaved/saving/saved status, with the save bar kept above phone navigation. Week links preserve their target through sign-in, including a Google/Facebook return, and follow subsequent week selections.

Members can turn publication emails on or off in **Account → Notification preferences → Save notification preferences**. Existing and new members default to enabled. Preference changes apply to the signed-in account only. The worker checks active status and preferences again before sending; each recipient gets an individual message without exposing other members’ addresses.

A durable SQLite outbox survives container replacement. A separate email process is supervised by the existing score-worker container so SES latency does not delay score polling. The production release supplies AWS_REGION to that container and uses the same existing SES sender/instance role as invitation emails—no new AWS service or credentials are needed. If email is unconfigured, publication still succeeds and the commissioner sees setup guidance. No emails are queued just by deploying this feature.

Each exact published slate revision (game IDs, spreads and kickoff values) is emailed at most once through normal publication or repeated send requests. Feed score/clock changes do not trigger emails. Changes to the selected games/spreads/kickoffs create a new revision when the commissioner publishes or explicitly sends it. Recipient IDs are fixed when a notice is queued; members who join later can see the in-app guide and will be included in subsequent revisions. Earlier queued revisions are skipped if the slate changes before delivery.

Commissioner tools show **queued**, **accepted by email service**, **failed** and **skipped** counts. Acceptance is not proof of inbox delivery; SES bounce/complaint monitoring remains an operator responsibility. Failed notices can be explicitly retried up to three total attempts per recipient. Accepted notices are never retried by that action. If a process dies or an outcome is uncertain, the attempt becomes failed after five minutes, with no automatic resend; a manual retry may duplicate an email whose acceptance was not recorded. Review the warning and SES delivery records before retrying. Completed slates, disabled/deleted/opted-out members and obsolete revisions are skipped. Retained campaign history may contain member IDs and counts, but admin status responses do not expose recipient addresses.


Members can independently enable email and text slate reminders in **Account → Notification preferences**. Email retains its existing default (on); texts default off and require an explicit opt-in plus a mobile number with country code. Members can disable either channel or remove their number. These preferences do not suppress invitation or password-reset emails.

For texts, publish the slate, then select **Prepare text reminders** in commissioner tools. Only active members who opted in appear. Select **Text [name]** to open a private prefilled reminder in your phone’s messaging app and send it there. Consent and slate eligibility are checked again when preparing each message. Texts are not sent automatically on publication, have no server delivery tracking, and require a device with a messaging app. Avoid repeated sends; the app cannot detect whether a manually prepared message was sent. Opting out cannot recall messages already prepared in a commissioner’s phone.


### Avoiding unsaved picks

The **Save picks** bar stays fixed above mobile navigation from the first selection and follows unsaved changes across league tabs. It explicitly distinguishes selected teams from saved picks and keeps failed saves visible. Switching weeks or seasons, or signing out with changes, offers **Save picks & continue**, **Keep picking**, or **Discard changes**. Continuing after a save requires server success; failures retain the draft. Browser refresh/close uses the browser’s unsaved-changes warning where supported (mobile app termination cannot be intercepted reliably). Picks still require an explicit save before kickoff; drafts do not count toward standings.


### Commissioner pick submissions

Select the season/week in **Commissioner tools → Pick submissions** to see active members’ saved-pick counts, latest successful save time, and the first kickoff. Filter **No saved picks** to identify members who may need a reminder. This panel refreshes with the existing five-second live polling without disturbing slate edits. Any number of picks is allowed, so counts below the full slate are not labeled incomplete. A successful save of an empty pick sheet is distinguished from no recorded save; save times for older picks are unavailable. Counts exclude unpublished/void games and other weeks/seasons. Unsaved browser drafts cannot be observed. Status is commissioner-only, reveals no team choices, and does not itself send messages.


## Default season and week

Opening the site without a season/week link selects ESPN's current college-football regular-season context instead of a fixed sample week. The server caches this public context for 15 minutes. If the provider is unavailable, the calendar fallback rolls weeks over on Tuesday in America/Chicago, with Week 1 starting 13 days before Labor Day. Preseason defaults to Week 1; postseason opens the Bowls & Playoff slate. January belongs to the previous season. Explicit season/week links, manual navigation, and the selected week through social sign-in are preserved. The static sample preview retains its labeled example week. This selection does not publish games or change saved picks.


## Weekly and overall standings

Standings shows the selected week's table followed by the overall season table. The week selector also lets you review earlier weeks. Both tables show final W–L–P and Win %, including in Live projections mode. Win % is wins divided by wins plus losses, rounded to one decimal; pushes, skipped games, void games and unfinished games do not count in that denominator. A dash means no decided picks. Rankings remain based on points (pushes earn half a point), with shared ranks for ties. Live projections are separate from final records and percentages. CSV exports include both scopes, season/week, records and percentages. Regular-season covers earn 1 point. Postseason scoring is described below.


## Manual game controls

In Commissioner tools, unpublished manually added games with no saved picks have a **Delete game** action beneath the matchup. Confirm to remove the game and its local draft selection. Published games, feed games and games with saved picks cannot be deleted; the server rechecks eligibility on confirmation. Existing manual games remain supported.

When adding a game on a phone, enter the spread and use the **− / +** button beside Home spread to change its sign. Negative favors the home team; positive favors the away team. Spreads must be finite numbers from −100 to +100.


### Edit manual game details

Use **Edit game details** beneath a manually added matchup to change kickoff, each team's league/conference label, venue/stadium and city/state. The optional labels and location can also be set when adding a game. Kickoff uses the device's local time and is stored with a time zone. Published kickoff changes require confirmation; saved picks stay attached and a visible kickoff-update notice appears on game cards. Kickoff cannot change after a game locks. Labels and location can still be corrected afterward. Feed games are excluded; stale editors must reopen before saving. Existing spreads, results and picks are preserved.


### Manually update a live game

After a published manual game's kickoff, commissioners can select **Update score / clock** in Commissioner tools or on the Weekly picks / Scoreboard game card. Enter both scores, choose quarter, halftime or overtime, and enter minutes/seconds remaining. The clock is a snapshot and does not count down automatically. Saved updates appear through the existing live polling and drive weekly/season projections. Cards identify the time of the manual update; manual games are not treated as delayed automatic feeds.

Choose **Final** and confirm to settle the result, or **Void** to remove it from scoring. Final score corrections remain possible, but the live editor cannot reopen a final or void game. The server checks commissioner role, manual origin, publication, kickoff, valid scores/clock and stale editors. Picks/spreads are preserved. No external feed or additional service is required.


### Upload manual team logos

The add-game form and Edit game details offer separate away/home logo uploads, previews and Remove logo controls. Choose PNG, JPEG or WebP files up to 10 MB; the browser resizes them to a maximum of 256 pixels before upload. The server validates and re-encodes them as PNG, strips image metadata, and stores them in SQLite. Uploaded logos override automatic school matches on picks, scoreboard, standings cards and the slate builder. Removing one restores the normal fallback. Changes take effect on Save game details; cancel leaves saved logos unchanged.

Images are kept with the league database, survive deployments and are included in normal SQLite backups. Replacing/removing a logo or deleting a manual game cleans up images that no other game references. No separate storage service is required.


### Edit manual team rankings and records

The add-game form and Edit game details include separate rankings and records for each team. Leave ranking blank for unranked, or enter a whole number from 1–999. Records use wins-losses or wins-losses-ties, such as 12-0 or 12-0-1; blank clears the record. Rankings/records can be corrected after kickoff without changing picks, scores or spreads. Game cards show manual rankings beyond 25, while Top 25 filters still require a rank of 1–25. League/conference labels remain visible when a record is set.


## Bowl and playoff games

Choose **Bowls & Playoff** in the week picker, then **Refresh games** in Commissioner tools. This loads ESPN postseason bowls and CFP sections together, including January games belonging to the selected season, without putting them into a regular-season week. Select games, supply any missing spreads, and publish as usual. Future matchups/lines may be unavailable until the provider supplies them; refreshing adds updates.

The postseason slate uses period 19 internally for links and storage. Existing regular-season weeks, picks and scores retain their original keys. Postseason points count toward overall season standings and its separate period standings. Live score polling, lock times, saved picks and published spreads use the existing rules. Current-season navigation recognizes postseason; the calendar fallback uses December 15 through January when ESPN is unavailable.


Postseason covers earn **1.5 points for bowls**, **2 for CFP first round / quarterfinals**, **2.5 for CFP semifinals**, and **3 for the national championship**. A CFP game played in a named bowl uses its playoff round, not ordinary bowl points. ESPN round labels populate automatically; commissioners can select a round in the slate builder before publication (including manually added games). Round values freeze at publication and survive feed refreshes. Pushes remain 0.5 points; losses, skipped and void games earn 0. W–L–P and winning percentages still count individual results without weighting. Live projected points use the same values as final results.

Once the national championship game is published, members can **Set score prediction** on Weekly picks or Standings. This is a separate save from team selections. Each member predicts both teams’ final scores and can edit until championship kickoff. Predictions are private; each member sees their own saved entry. Once the championship is final, tied postseason and overall point totals use the **sum of the absolute errors for both teams’ scores** (lowest wins). Equal errors remain tied; members without a prediction follow members with a prediction at equal points. Regular weekly standings never use this tiebreaker. Score corrections recalculate errors automatically; live championship scores do not settle the tiebreaker. Only one national championship can be published per postseason slate.
