# Wealth tracker and goal planner

A private, single-page wealth tracker that runs in any browser on laptop or phone.
It has no server, no login and no build step. It does not depend on Claude.

## What it does
- **Your next step:** one clear action for this month, worked out from your numbers
- **This month:** tick each SIP, savings transfer or EMI as you pay it (updates balances), a monthly routine checklist, and a streak of months on plan
- Net worth, gain on money invested, monthly savings rate, emergency-fund cover
- Holdings in any currency (savings, mutual funds, stocks, EPF/PPF/NPS, gold, chit funds, loans…)
- Goals with deadline, projected finish date and the monthly amount needed
- Blunt health checks (emergency cover, savings rate, costly debt, stale values, chit risk)
- 1–30 year projection with yearly SIP step-up and an inflation-adjusted (today's money) view
- Monthly net worth history chart
- Privacy mode (hides amounts on screen), light/dark theme
- CSV export of holdings and history for Excel
- Backup to a file or text, and restore
- Works offline and can be installed to the phone home screen

## Where your data lives
1. **In the browser** (localStorage) on each device. Clearing site data wipes it.
2. **Optional sync:** a JSON file in a *separate private* GitHub repository of your own,
   read and written straight from the browser with a fine-grained token. No other service sees it.

Edits made on two devices between syncs are merged item by item; the newer change to each
item wins. Deletes are kept as tombstones so they don't come back. Device clocks should be
roughly right for this to work.

## Set up sync (once per device)
1. Create a **private** repository, e.g. `wealth-data` (leave it empty).
2. GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
   - Repository access: **Only select repositories** → `wealth-data`
   - Permissions: **Contents: Read and write** (nothing else)
   - Pick an expiry you'll remember; you'll need to paste a new token when it expires.
3. Open the app → Settings → *Sync between phone and laptop* → enter `yourname/wealth-data`
   and the token → **Save and sync now**. Repeat on each device with the same values.

The token sits in that browser's storage. Anyone who can unlock the device and open the
browser can read it, so keep a screen lock. It is never written into backups or the sync file.

## Move data from the old Claude version
Open the old tracker in Claude → Settings → Backup → **Copy backup**.
Open this app → Backup → paste → **Import** (press twice to confirm).

## Run locally
**Easiest (Windows, Mac, anything):** download the ZIP from GitHub (Code → Download ZIP), unzip it,
and double-click `index.html`. It opens in your browser and works fully, sync included.
Offline install to the home screen needs the hosted version.

Or with any static server:
```
python3 -m http.server 8000
```
then open http://localhost:8000. (Opening `index.html` directly also works, without offline mode.)

## Host it
It's plain static files, so any static host works. Pick one:
- **GitHub Pages** (free only for public repos): Settings → Pages → Deploy from branch → `main` / root.
  Making this code repo public exposes only code, never your data, which is in the separate private repo.
- **Cloudflare Pages / Netlify / Vercel** (free, work with a private repo): import this repo,
  no build command, output directory `/`.

## Files
- `index.html` – the whole app (HTML, CSS, JS)
- `sw.js` – offline cache
- `manifest.webmanifest`, `icon*` – install to home screen

For personal tracking only. Not investment advice.
