# Practice Center

Club standings, AP courses, timed practice exams, a Study Room, a code sandbox and Lantern Lane. It is plain files: there is no server.

**Open it: https://asherhawk-school.github.io/practice-center/**

## How it works

- `static/server/` does what a server would, in the visitor's browser: grading, review scheduling, quests, coins, Lantern
  Lane. The pages ask for `/api/…` and `static/server/api.js` answers.
- Progress is saved in the browser. The Account page can download it, restore it, or keep it in an account.
- `static/online.js` is the online part. Browsers meet on a free public message relay (HiveMQ's MQTT broker). Nothing
  connects until someone opens Standings or Admin, signs in, or goes online in Lantern Lane.
  - **Accounts:** progress is encrypted in the browser with a key made from the password, and only the encrypted copy is
    left on the relay. The password is never sent, and can't be reset. Anyone who knows a username can try passwords
    against that copy, so use a long one.
  - **Lantern Lane:** nicknames, looks, room layouts and positions are public. Each message is signed by the player it
    comes from and checked before it is drawn.
- **Standings** (`static/club.js`, `static/standings.js`): members, elo and ranks (Bronze 0, Silver 1,000, Gold 2,500,
  Platinum 4,500, Diamond 6,500, Emerald 8,500, Scholar 10,500). The admin changes them from the **Admin** link at
  the bottom of every page. Each change is signed with the admin key and left on the relay, and visitors only show
  copies with a good signature, newest first.
  `data/admin.json` holds the public half of the key and the private half locked with the admin password.
  Members are listed by first name and last initial. They start from `data/club.json`, which has the totals through Dec 14.
  - **Claiming a name:** a signed-in member picks their name on Standings; their browser makes a claim key (kept in their
    account) and asks on the relay. The admin sees the request with a four-letter code that also shows on the member's
    screen, and approves or turns it down. Approving puts the key in the signed standings.
  - **Course coins count:** each claimed member's browser signs its course coins per day and leaves them on the relay.
    Every 12 coins is 1 elo, at most 250 a day, from the day of the claim on. They show as "Course practice".
  - **Cheat checks** (`static/server/cheat.js`): the original site's checks run in the member's browser on every course
    answer. A day that reaches the threshold becomes a report, encrypted so only the admin key can open it and signed by
    the member's claim key. Admin → Cheat reports shows the checks and that day's answers; taking coins back takes the
    elo with them, and the member's browser removes the coins the next time it is online.
- Questions are graded here too, so the answers are readable in `data/`, and coins can be edited by anyone who knows how.
  That is also why course elo is capped per day and the admin can take it back.

## Run it on your computer

It has to be served over http; opening the file directly won't work.

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Tests

```bash
node --test tests/
```

## Change the courses or exams

They are the JSON files in `data/courses/` and `data/exams/`, listed in `data/index.json`.

Pushing to `main` updates the site.
