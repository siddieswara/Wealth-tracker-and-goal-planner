# Wealth tracker and goal planner

A private, phone-first wealth tracker for Indian investors. It installs on your phone like an app, works offline, and keeps your data on your own devices.

- **Net worth** with monthly history, change since last month and a chart that fills in by itself.
- **Holdings** grouped by asset class, with gain, annual return (XIRR, when the transactions are known) and a reminder when a value is getting old.
- **Live prices, if you turn them on:** mutual fund NAVs (AMFI, through MFapi.in), gold, exchange rates, and stocks (with a free Alpha Vantage key).
- **Imports:** your mutual fund CAS statement (PDF, read on the phone), broker holdings CSV (Zerodha, Groww and similar), and bank statement CSV.
- **Goals:** a target, a date and the holdings that pay for it (as a % of each). It tells you whether you're on track, and if not, how much more a month it would take or when you would get there.
- **Plan:** a projection with extra savings and yearly step-up, in today's money if you like; milestones and a financial independence number; a loan prepayment calculator.
- **This month:** tick off SIPs, RDs and EMIs as you pay them. Loan ticks split the EMI into principal and interest.
- **Health checks:** emergency cover, savings rate, costly loans, money promised to two goals, stale values and more.
- **Sync** between phone and laptop through your own private GitHub repository, encrypted with a passphrase if you set one. **Backups** to a file, optionally encrypted. CSV export for Excel.

## Install it on your phone

The app has to be served from a web address (a file opened from Downloads can't be installed). The simplest free option is GitHub Pages:

1. In this repository on GitHub, open **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
2. After a minute it is live at `https://<your-username>.github.io/<repository-name>/`.
3. **Android (Chrome):** open that address, then the ⋮ menu → **Install app** (or **Add to Home screen**). You can also use **More → Install on your phone** inside the app.
4. **iPhone (Safari):** open the address, tap **Share** → **Add to Home Screen**.

It then opens full screen from its icon and works without a connection. New versions arrive the next time you open it online.

GitHub Pages sites are public, but only the app's code is published. Your numbers are never in this repository; they live in the browser storage on your phone.

### Moving from the old version

Your data carries over by itself if you use the same address in the same browser. If you're switching phones or addresses: in the old app, download a backup; in the new one, go to **More → Backup and export → Restore from file**.

## Where your data goes

| What | Where it goes | What is sent |
|---|---|---|
| Everything you enter | This browser on this device | Nothing |
| Sync (off until you set it up) | Your own private GitHub repository | Your data, encrypted if you set a passphrase |
| Fund NAVs (off until you turn it on) | api.mfapi.in | Fund codes, and fund names when you search |
| Exchange rates (off until you turn it on) | open.er-api.com | Your main currency |
| Gold price (off until you turn it on) | xaus.com | That you want the INR gold price |
| Stock prices (off until you turn it on) | alphavantage.co | Stock symbols and your free API key |

No amounts are ever sent to a price service. Each service also sees your IP address, as any website does. There are no accounts, ads, analytics, or fonts and scripts from other sites; the page's content security policy blocks connections to anywhere not listed above.

**Encryption:** with a sync passphrase, the file in GitHub (and every old version in its history) is AES-GCM encrypted with a key derived from your passphrase (PBKDF2, 310,000 rounds). If you used sync without a passphrase before, older versions in that repository's history are still readable; delete and recreate the repository if that matters to you. If you forget the passphrase, the synced copy can't be opened, so keep a backup.

**What it doesn't protect against:** anyone who can unlock your phone and open the app sees your numbers. The eye button only blurs amounts for people looking over your shoulder.

## Honest limits

- **No automatic bank or demat linking.** India's Account Aggregator system needs an RBI-licensed entity; a personal app can't join it. Importing the CAS and CSV files every month or so is the practical substitute.
- **Gold** uses the world spot price converted to rupees plus a premium you set (default 6%) for import duty. Your jeweller's rate will differ.
- **Stocks** need a free Alpha Vantage key, limited to 25 lookups a day. Indian shares use a `.BSE` ending (for example `TCS.BSE`).
- **CAS parsing** is tested on the CAMS/KFintech "Detailed" layout. If your statement reads wrongly, add or fix those funds by hand and tell me which part was off.
- **Projections** use the expected return you type for each holding, compounded smoothly. Real markets fall 30% or more in bad years; treat the dates as a guide, not a promise.
- Not investment advice.

## For developers

No build step. Plain HTML, CSS and JavaScript:

- `js/calc.js`: all money math (net worth, projections, goals, loans, XIRR, health checks, data cleaning and sync merging)
- `js/importers.js`: CSV and CAS parsing
- `js/prices.js`: live price lookups
- `js/store.js`: storage, encryption, backup and GitHub sync
- `js/charts.js`: SVG charts
- `js/app.js`: the screens
- `vendor/pdfjs/`: Mozilla pdf.js 3.11.174 (Apache 2.0), loaded only when you import a CAS, with `isEvalSupported: false`

Run the tests with Node 18 or newer:

```
npm test
```

To try it locally, serve the folder (for example `python3 -m http.server`) and open `http://localhost:8000`. Opening `index.html` directly also works, without offline support or installing.
