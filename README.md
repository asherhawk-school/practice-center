# Practice Center

Club standings, AP courses, timed practice exams, a Study Room, a code sandbox and Lantern Lane. It is plain files: there is no server.

**Open it: https://asherhawk-school.github.io/practice-center/**

## How it works

- `static/server/` does what a server would, in the visitor's browser: grading, review scheduling, quests, coins, Lantern
  Lane. The pages ask for `/api/…` and `static/server/api.js` answers.
- Progress is saved in the browser. The Account page can download it, restore it, or keep it in an account.
- `static/online.js` is the online part. Browsers meet on a free public message relay (HiveMQ's MQTT broker). Nothing
  connects until someone opens Standings, signs in, or goes online in Lantern Lane.
  - **Accounts:** progress is encrypted in the browser with a key made from the password, and only the encrypted copy is
    left on the relay. The password is never sent, and can't be reset. Anyone who knows a username can try passwords
    against that copy, so use a long one.
  - **Lantern Lane:** nicknames, looks, room layouts and positions are public. Each message is signed by the player it
    comes from and checked before it is drawn.
- **Standings** (`static/club.js`, `static/standings.js`): members, elo and ranks (Bronze 0, Silver 1,000, Gold 2,500,
  Platinum 4,500, Diamond 6,500, Emerald 8,500, Scholar 10,500). They start from `data/club.json`, the numbers from
  Sept 21 to Oct 15. The admin changes them from the **Admin** link at the bottom of every page. Each change is signed
  with the admin key and left on the relay, and visitors only show copies with a good signature, newest first.
  `data/admin.json` holds the public half of the key and the private half locked with the admin password.
  Members are listed by first name and last initial.
- Questions are graded here too, so the answers are readable in `data/`, and coins can be edited by anyone who knows how.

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
