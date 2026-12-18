// File import tests. Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../js/importers.js');

test('amounts in Indian formats', () => {
  assert.equal(I.parseAmount('1,23,456.78'), 123456.78);
  assert.equal(I.parseAmount('(1,234.00)'), -1234);
  assert.equal(I.parseAmount('₹ 2,500 Dr'), -2500);
  assert.equal(I.parseAmount('2,500.50 Cr'), 2500.5);
  assert.equal(I.parseAmount('-12.5'), -12.5);
  assert.equal(I.parseAmount(''), null);
  assert.equal(I.parseAmount('abc'), null);
});

test('day-first dates', () => {
  assert.equal(I.parseDate('05/02/24'), '2024-02-05');
  assert.equal(I.parseDate('05-02-2024'), '2024-02-05');
  assert.equal(I.parseDate('05-Feb-2024'), '2024-02-05');
  assert.equal(I.parseDate('5 Feb 2024'), '2024-02-05');
  assert.equal(I.parseDate('2024-02-05'), '2024-02-05');
  assert.equal(I.parseDate('31/02/2024'), null);
  assert.equal(I.parseDate('Opening balance'), null);
});

test('CSV with quotes, commas inside amounts and a BOM', () => {
  const rows = I.parseCSV('\ufeffa,b,c\r\n"1,234.50","x ""y""",z\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1,234.50', 'x "y"', 'z']]);
});

test('bank statement with withdrawal and deposit columns (HDFC style)', () => {
  const csv = `Statement of account,,,,,,
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
01/10/26,NEFT CR-ACME SALARY OCT,N123,01/10/26,,"85,000.00","1,20,000.00"
03/10/26,UPI-RENT,U1,03/10/26,"25,000.00",,"95,000.00"
01/11/26,NEFT CR-ACME SALARY NOV,N124,01/11/26,,"85,000.00","1,80,000.00"
05/11/26,UPI-GROCERY,U2,05/11/26,"10,000.00",,"1,70,000.00"
01/12/26,NEFT CR-ACME SALARY DEC,N125,01/12/26,,"85,000.00","2,55,000.00"
02/12/26,ATM,U3,02/12/26,"5,000.00",,"2,50,000.00"`;
  const b = I.bankStatement(csv);
  assert.equal(b.tx.length, 6); assert.equal(b.balance, 250000);
  assert.equal(b.income, 85000); assert.equal(b.incomeIsSalary, true);
  assert.equal(b.monthsUsed, 1); assert.equal(b.spend, 10000);
});

test('bank statement with one amount column and Dr/Cr (SBI style)', () => {
  const csv = `Txn Date\tDescription\tAmount\tDr/Cr\tBalance
01 Oct 2026\tBY TRANSFER\t50000\tCR\t60000
02 Oct 2026\tTO ATM\t2000\tDR\t58000`;
  const b = I.bankStatement(csv);
  assert.equal(b.tx[0].cr, 50000); assert.equal(b.tx[1].dr, 2000); assert.equal(b.balance, 58000);
});

test('a file that is not a statement explains itself', () => {
  assert.throws(() => I.bankStatement('hello,world\n1,2'), /column headings/);
});

test('Zerodha Console holdings export', () => {
  const csv = `Symbol,ISIN,Sector,Quantity Available,Quantity Discrepant,Quantity Long Term,Quantity Pledged (Margin),Quantity Pledged (Loan),Average Price,Previous Closing Price,Unrealized P&L,Unrealized P&L Pct.
RELIANCE,INE002A01018,Energy,10,0,10,0,0,2400.5,2950,5495,22.89
NIFTYBEES,INF204KB14I2,ETF,100,0,100,0,0,220,280.1,6010,27.32`;
  const h = I.holdingsCSV(csv);
  assert.equal(h.length, 2);
  assert.deepEqual([h[0].sym, h[0].qty, h[0].invested, h[0].value, h[0].kind], ['RELIANCE', 10, 24005, 29500, 'stock']);
});

test('Groww style stock holdings', () => {
  const csv = `Stock Name,ISIN,Quantity,Average buy price,Buy value,Closing price,Closing value,Unrealised P&L
Infosys Ltd,INE009A01021,5,1500,7500,1800,9000,1500`;
  const h = I.holdingsCSV(csv);
  assert.equal(h[0].name, 'Infosys Ltd'); assert.equal(h[0].invested, 7500); assert.equal(h[0].value, 9000);
});

test('mutual fund holdings by scheme name and units', () => {
  const csv = `Scheme Name,Folio,Units,Invested Value,Current Value
Parag Parikh Flexi Cap Fund Direct Growth,123,162.829,7600,14349
Total,,,7600,14349`;
  const h = I.holdingsCSV(csv);
  assert.equal(h.length, 1); assert.equal(h[0].kind, 'mf'); assert.equal(h[0].qty, 162.829);
});

test('CAS: schemes, folios, units, NAV, cost and transactions from a detailed statement', () => {
  const lines = require('./fixtures/cas-lines.json');
  const r = I.casText(lines);
  assert.deepEqual(r.period, { from: '2023-01-01', to: '2026-11-30' });
  assert.equal(r.schemes.length, 2);
  const [a, b] = r.schemes;
  assert.equal(a.name, 'Parag Parikh Flexi Cap Fund - Direct Plan Growth'); assert.equal(a.isin, 'INF879O01027');
  assert.equal(a.amc, 'PPFAS Mutual Fund'); assert.equal(a.folio, '12345678 / 0');
  assert.equal(a.units, 162.829); assert.equal(a.nav, 88.1234); assert.equal(a.cost, 7600); assert.equal(a.txns.length, 5);
  assert.equal(a.txns[4].amt, -2500); assert.equal(a.fullHistory, true); assert.equal(a.unitsCheck, undefined);
  assert.equal(b.name, 'HDFC Index Fund - NIFTY 50 Plan - Direct Plan - Growth Option'); assert.equal(b.isin, 'INF179K01WA6');
  assert.equal(b.value, 23797.5); assert.equal(b.cost, 19000); assert.equal(b.fullHistory, false);
  assert.equal(I.casFlows(a).reduce((s, t) => s + t.amt, 0), 7500);
});

test('CAS text with no schemes gives a clear warning', () => {
  assert.match(I.casText(['hello']).warnings[0], /Detailed/);
});
