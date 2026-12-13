# squad-rush

Endless squad runner: steer through gates, grow your army, beat the bosses. Vite + TypeScript + three.js, with
accounts, coins, upgrades and a server-verified leaderboard on Vercel, Firebase Auth and MongoDB, tunable live from
Firebase Remote Config.

```sh
npm install
npm run dev      # game + API on http://localhost:5173
npm run verify   # type-check, tests, production build
```

Without Firebase config the game runs fully offline; the account strip and leaderboard simply don't appear.

## How scores are verified

The simulation is deterministic: a run is fully described by its seed, its setup (the balance numbers and the
player's upgrade levels) and the steering value on every tick.

1. On PLAY the client takes a ticket from `POST /api/runs/start` (prefetched, so there is no wait). The ticket holds
   the seed and the setup, and the server keeps a copy of both.
2. During the run it records steering per tick (`src/game/replay.ts`).
3. When the squad is lost it posts the inputs to `POST /api/runs/finish`. The server replays the run from the seed
   and the setup it stored, and only a run that ends exactly where the inputs end counts. It awards coins (1 per 100
   points, more with Bounty) and updates the best score.

Because the setup travels with the ticket, buying an upgrade or changing Remote Config mid-run can't make a fair run
fail to verify.

Each ticket pays out once, a run can't be submitted sooner than it took to play, and a player holds at most three
open tickets. This stops made-up scores, not a bot that plays in real time.

## Upgrades

Coins buy permanent upgrades from the **Upgrades** button on the menu (`POST /api/upgrades`):

| Upgrade | Each level | Levels | First level costs |
| --- | --- | --- | --- |
| Recruits | +3 soldiers at the start | 10 | 30 coins |
| Firepower | +10% damage | 10 | 40 coins |
| Bounty | +10% coins per run | 10 | 50 coins |

Each level costs 1.5× the one before; maxing all three takes about 13,600 coins, or roughly a hundred good runs. The
server charges only the price the player saw and only if nothing changed since, so a stale shop or a double tap
can't overspend. Enemies still get stronger exponentially, so a fully upgraded squad scores more but every run ends.

## Tuning with Remote Config

Every number in `DEFAULT_BALANCE` (`src/game/balance.ts`) can be changed without a redeploy. In the Firebase console,
open Remote Config and add a parameter named `balance` of type JSON. Its default value lists only the numbers to
change; everything else keeps its value from the code:

```json
{ "forwardSpeed": 10, "enemies": { "boss": { "hp": 600 } }, "upgrades": { "bounty": { "baseCost": 80 } } }
```

Publish, and new runs pick it up within a minute. Conditions and percentages are ignored: everyone plays with the
parameter's default value, since ranked runs must replay identically on the server. Unknown keys and values the game
can't run with (negative numbers, a `fireInterval` of 0, a fractional `bossEvery`) are skipped and logged in the
Vercel function logs. The world's shape (`WORLD`: road width, chunk length, squad size limits) is fixed in code.

The server reads Remote Config, not the browser, so it needs a service account (step 3 below). Without one, the
game uses the defaults.

## Setting up online play

1. **Firebase** (console.firebase.google.com): create a project and add a Web app. In Authentication > Sign-in
   method, enable **Anonymous** and **Google**. In Authentication > Settings > Authorized domains, add your Vercel
   domain. Copy the web config into `VITE_FIREBASE_*`.
2. **MongoDB Atlas**: create a free cluster and a database user, then copy the connection string into `MONGODB_URI`.
   Under Network Access allow `0.0.0.0/0`, since Vercel functions don't have fixed IPs.
3. **Remote Config** (optional): in the Google Cloud console for the same project, open IAM & Admin > Service
   Accounts, create one with only the **Firebase Remote Config Viewer** role, and add a JSON key. Put the key file's
   contents in `FIREBASE_SERVICE_ACCOUNT`. (The Firebase Admin SDK key from Project settings > Service accounts also
   works, but it can do far more than read Remote Config.)
4. **Locally**: copy `.env.example` to `.env.local` and fill it in. `npm run dev` serves `api/` too.
5. **Vercel**: import the GitHub repo (framework preset: Vite) and add the same variables under Project Settings >
   Environment Variables. The service account JSON can be pasted as is, newlines and all.

## Layout

| Path | What |
| --- | --- |
| `src/game/` | Deterministic simulation, balance numbers and upgrades, shared by the browser and the server |
| `src/render/`, `src/ui/` | three.js scene and DOM overlay |
| `src/net/` | Firebase sign-in and API client (lazy-loaded), plus the request/response types |
| `api/` | Vercel functions: one file per route, one export per HTTP method |
| `server/` | Token checks, MongoDB access, Remote Config and the game rules behind the API |

Vercel compiles `api/` file by file as Node ESM, so everything the server imports (`api/`, `server/`, `src/game/`,
`src/net/protocol.ts`) uses `.js` extensions on relative imports. A test enforces it.
