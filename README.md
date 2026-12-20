# Speech feedback

Live peer feedback for class speeches. The host starts a speaker, every student rates five skills out of 10, ticks quick tags (such as "Voice too low" or "Long pauses") and writes two short comments. The host closes voting, sees the average, the score for each skill, the most ticked tags and the comments, copies a summary for the speaker, then presses **Next speaker**, which deletes every review.

Nothing is kept between speakers, and no student accounts are needed.

## Run it on your computer (first test)

You need [Node.js](https://nodejs.org) version 18 or newer. There is nothing to install.

```
cd speech-feedback
npm start
```

The terminal prints the addresses:

- `http://localhost:3000` is the student page.
- `http://localhost:3000/#host` is the host page. The default password is `teacher123`.
- The "Same Wi-Fi" address lets phones on the same network join, so you can test with friends or run the real class from your laptop.

To set your own password:

- Mac or Linux: `HOST_PASSWORD=mysecret npm start`
- Windows PowerShell: `$env:HOST_PASSWORD="mysecret"; npm start`

### Quick self-check

`npm test` starts a temporary server and plays a whole round with 150 simulated students (everyone sending at the same moment, bad data, resubmitting, closing, clearing, second speaker). All checks should say PASS.

## How a session works

1. Open the host page, log in, type the speaker's name and the class size, press **Start voting**.
2. Students open the student page. The form appears by itself when voting starts.
3. Watch the counter. Press **Close voting and show results**.
4. Read the results. Press **Copy summary for the speaker** and send it to them.
5. Press **Next speaker (clears all reviews)**. Repeat.

## Put it online

### Option A: Render, Railway or Fly (recommended, simplest)

These run one Node process that stays on, so the in-memory storage just works and no database is needed.

1. Put this folder in a GitHub repository.
2. On [Render](https://render.com): New, Web Service, pick the repository.
   - Build command: `npm install`
   - Start command: `npm start`
   - Environment variable: `HOST_PASSWORD` set to your own password.
3. Open the address Render gives you. Add `#host` for the host page.

Notes: free plans on some hosts put the app to sleep when nobody uses it, so open it a minute before class. If the server restarts, the current speaker's reviews are lost, which is fine for this use.

### Option B: Vercel

Vercel runs short-lived functions that do not share memory, so it needs a small Redis database.

1. Put this folder in a GitHub repository and import it in [Vercel](https://vercel.com) (Framework preset: Other, no build command).
2. In the project, open Storage (or the Marketplace), add **Upstash Redis**, and connect it to the project. Vercel adds the database variables for you.
3. Add the environment variable `HOST_PASSWORD`.
4. Redeploy.

The Vercel route has been checked against a simulated Redis only, not on a live Vercel project, so do a trial with a few phones before the real class. Free database plans have monthly request limits (every student page checks the session every few seconds), so check your plan's numbers.

### GitHub Pages

GitHub Pages only serves static files and cannot run the server part, so it will not work for this app. Use GitHub to store the code and deploy from it with Render or Vercel.

## Settings (environment variables)

| Name | What it does |
| --- | --- |
| `HOST_PASSWORD` | Password for the host page. Default `teacher123`. Always change it online. |
| `CLASS_CODE` | Optional. If set, students must type this code to send a review. Stops outsiders who find the link. |
| `PORT` | Port to listen on. Default 3000. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Redis database for Vercel. Also accepts `KV_REST_API_URL` and `KV_REST_API_TOKEN`. |

## Capacity

Built and tested for 150 students at once, and the limits are set well above that (up to 1000 reviews per speaker). Reviews are tiny and each student can only hold one review per speaker.

## What to tell your class

- Reviews are anonymous in the results. The host never sees names or device ids.
- One review per phone for each speaker. Sending again replaces the earlier review. A student who clears their browser data or uses two devices could send twice, so use `CLASS_CODE` and trust the class.
- Speakers should skip reviewing themselves.

## Files

- `public/index.html` the whole student and host interface
- `lib/handler.js` the rules (validation, host password, results)
- `lib/store.js` memory storage, or Redis storage on Vercel
- `local-server.js` small web server for local use and Render, Railway and similar
- `api/[...path].js` entry point for Vercel
- `tests/smoke.js` the 150-student self-check
