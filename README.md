# Wealth tracker and goal planner

A private, phone-first wealth tracker for Indian investors. It installs on your phone like an app, works offline, and keeps your data on your own devices.

- **Net worth** with monthly history, change since last month and a chart that fills in by itself.
- **Holdings** grouped by asset class, with gain, annual return (XIRR, when the transactions are known) and a reminder when a value is getting old.
- **Live prices:** mutual fund NAVs (AMFI, through MFapi.in), gold, exchange rates, and stocks (with a free Alpha Vantage key). Adding a fund, stock or gold holding linked to a price turns its price source on, and prices refresh each time you open the app, at most hourly. Nothing updates while the app is closed, because there is no server.
- **Daily interest holdings** (for slice atom and similar savings): the balance grows by an estimate of the interest each day (rate ÷ 365, or 366 in a leap year, compounded daily). slice pays 100% of the RBI repo rate, 6% a year on Dec 18, 2026. Slice has no public way to read your balance, so correct it from the Slice app now and then.
- **Imports:** your mutual fund CAS statement (PDF, read on the phone), broker holdings CSV (Zerodha, Groww and similar), and bank statement CSV.
- **Goals:** a target, a date and the holdings that pay for it (as a % of each). It tells you whether you're on track, and if not, how much more a month it would take or when you would get there.
- **Plan:** a projection with extra savings and yearly step-up, in today's money if you like; milestones and a financial independence number; a loan prepayment calculator.
- **This month:** tick off SIPs, RDs and EMIs as you pay them. Loan ticks split the EMI into principal and interest.
- **Health checks:** emergency cover, savings rate, costly loans, money promised to two goals, stale values and more.
- **App lock** with a 6-digit PIN (offered on first open, with Skip) or a passphrase, and fingerprint or face where the phone's browser supports it. With the lock on, your data is stored encrypted on the phone, not just hidden behind a screen.
- **Sync** between phone and laptop through your own private GitHub repository, always encrypted with your sync passphrase. It refuses a public repository. **Backups** to a file, optionally encrypted. CSV export for Excel.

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
| Sync (off until you set it up) | Your own private GitHub repository | Your data, always encrypted |
| Fund NAVs (off until you turn it on) | api.mfapi.in | Fund codes, and fund names when you search |
| Exchange rates (off until you turn it on) | open.er-api.com | Your main currency |
| Gold price (off until you turn it on) | xaus.com | That you want the INR gold price |
| Stock prices (off until you turn it on) | alphavantage.co | Stock symbols and your free API key |

No amounts are ever sent to a price service. Each service also sees your IP address, as any website does. There are no accounts, ads, analytics, or fonts and scripts from other sites; the page's content security policy blocks connections to anywhere not listed above.

**Encryption:** sync needs a passphrase and never uploads plain data. The file in GitHub (and every old version in its history) is AES-GCM encrypted with a key derived from your passphrase (PBKDF2, 310,000 rounds). If you used sync without a passphrase in an older version, older versions in that repository's history are still readable; delete and recreate the repository if that matters to you. If you forget the passphrase, the synced copy can't be opened, so keep a backup.

### App lock

The app offers a 6-digit PIN the first time it opens; you can skip it and set it later under **More → App lock**, where a passphrase is also available. With it on, your holdings, goals, history, sync settings (including the GitHub token and sync passphrase) and API keys are stored AES-256-GCM encrypted in the browser. The key that opens them is stored only in wrapped form: once under your PIN or passphrase (PBKDF2-SHA256, 600,000 rounds), and, if you add it, once under a passkey that releases its secret only after a fingerprint or face check (the WebAuthn PRF extension). When it locks, the app drops its decrypted copy and the key (the browser frees that memory later, so this isn't a guarantee against someone inspecting the running browser). It locks again when you leave it, after the delay you choose (5 minutes by default; straight away, 1, 15 or 30 minutes). Within that delay a reload or a trip back from another app reopens it without the PIN: the key is held in this tab's session storage until the delay runs out, so closing the app locks it at once. Choose "Straight away" if you'd rather not keep the key there at all.

What it does and doesn't protect against:

- **Someone who picks up your unlocked phone and opens the app:** stopped by the lock screen. After 5 wrong tries, each try waits longer (30 seconds, doubling up to 15 minutes).
- **Someone who copies the browser's stored data off the phone** (a rooted phone, a forensic tool, a malicious backup): with a **6-digit PIN**, they could try all million PINs on a computer within minutes, because the waiting only happens inside the app. With a **passphrase** of four or more random words, that becomes impractical. Fingerprint unlock doesn't change this, since the PIN or passphrase can always open the data too. The PIN is the default because it's quick; choose a passphrase under More → App lock if this matters to you.
- **While the app is open and unlocked,** anything that can read the screen or run code in the page sees your numbers.
- **Backups** are encrypted only if you give the backup a passphrase. The lock covers data stored on this phone.
- **If you forget the PIN or passphrase,** the data on this phone can't be recovered. You can erase it from the lock screen and restore from sync or a backup, so check one of those works before turning the lock on.
- **Fingerprint or face** needs a browser that supports passkeys with the PRF extension (recent Chrome on Android with Google Password Manager, Safari on iOS 18 or later). The app offers it only when the browser says it can, and only keeps it if the passkey really returns a secret. Each device has its own lock.

The eye button in the top bar only blurs amounts for people looking over your shoulder; it is not a lock.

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
- `js/store.js`: storage, app lock, encryption, backup and GitHub sync
- `js/charts.js`: SVG charts
- `js/app.js`: the screens
- `vendor/pdfjs/`: Mozilla pdf.js 3.11.174 (Apache 2.0), loaded only when you import a CAS, with `isEvalSupported: false`

Run the tests with Node 18 or newer:

```
npm test
```

To try it locally, serve the folder (for example `python3 -m http.server`) and open `http://localhost:8000`. Opening `index.html` directly also works, without offline support or installing.
