import test from 'node:test';
import assert from 'node:assert/strict';
import { openCalculator } from './calculator.mjs';
import * as ref from './reference.mjs';

// Compares every output with its reference. Outputs listed in "known" are errors already
// planned for a later step of the roadmap. They are reported as TODO, and the test fails as
// soon as one becomes correct, so the list cannot go out of date.
function check(title, outputs, { known = {}, tolerance = 2e-4 } = {}) {
  for (const [name, [actual, expected]] of Object.entries(outputs)) {
    const step = known[name];
    const limit = typeof tolerance === 'number' ? tolerance : tolerance[name.replace(/^.* /, '')] ?? tolerance.other;
    const correct = Math.abs(actual - expected) <= limit;
    const detail = `${title}, ${name}: page ${actual}, reference ${expected.toFixed(5)}`;
    if (step) {
      test(detail, { todo: correct ? false : `known error, step ${step}` }, () => {
        assert.ok(!correct, `${detail}. Now correct: remove it from the known errors`);
      });
    } else {
      test(`${title}, ${name}`, () => assert.ok(correct, detail));
    }
  }
}

const GREEKS = ['Delta', 'Gamma', 'Vega', 'Theta', 'Rho'];
const mark = (step, names) => Object.fromEntries(names.map(name => [name, step]));
const both = (...names) => names.flatMap(n => [`Call ${n}`, `Put ${n}`]);

// Reads price and Greeks of two positions and pairs them with their references
function pairs(page, positions, options) {
  const out = {};
  for (const [label, { priceId, prefix, price, params }] of Object.entries(positions)) {
    out[`${label} Price`] = [page.read(priceId), price(params)];
    const expected = ref.greeks(price, params, options);
    for (const g of GREEKS) out[`${label} ${g}`] = [page.read(prefix + g), expected[g]];
  }
  return out;
}

const callPut = (price, params, id) => Object.fromEntries(['Call', 'Put'].map(t => [t, {
  priceId: id(t, 'Price'), prefix: id(t, ''), params, price: p => price(t.toLowerCase(), p)
}]));

// ---------- The reference itself, against published values ----------

test('Reference: normal distribution', () => {
  assert.ok(Math.abs(ref.N(1.96) - 0.9750021) < 1e-7);
  assert.ok(Math.abs(ref.N(-1) - 0.1586553) < 1e-7);
});

test('Reference: textbook option (S=42, K=40, r=10%, vol=20%, 6 months)', () => {
  const p = { S: 42, K: 40, T: 0.5, r: 0.1, vol: 0.2 };
  assert.equal(ref.vanilla('call', p).toFixed(2), '4.76');
  assert.equal(ref.vanilla('put', p).toFixed(2), '0.81');
});

test('Reference: chooser formula agrees with its definition', () => {
  const p = { S: 100, K: 100, T1: 0.5, T2: 1, r: 0.05, vol: 0.2, q: 0.03 };
  assert.ok(Math.abs(ref.chooser(p) - ref.chooserByIntegration(p)) < 1e-3);
});

// ---------- European options ----------

const VANILLA_WITH_YIELD = both('Delta', 'Gamma', 'Vega', 'Theta');

for (const q of [0, 0.03]) {
  const p = { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, q };
  const title = yieldName => `S=100 K=95 T=0.75 r=5% vol=25% ${yieldName}=${q * 100}%`;

  const vanilla = openCalculator('theory');
  vanilla.set({ spot: 100, strike: 95, time: 0.75, rate: 5, vol: 25, div: q * 100 });
  vanilla.run('calculatePrices');
  check(`Vanilla ${title('q')}`, pairs(vanilla, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)),
    { known: q ? mark('04', VANILLA_WITH_YIELD) : {} });

  const index = openCalculator('index-options');
  index.set({ iSpot: 100, iStrike: 95, iTime: 0.75, iRate: 5, iVol: 25, iDiv: q * 100 });
  index.run('calculateIndexOptions');
  check(`Index ${title('q')}`, pairs(index, callPut(ref.vanilla, p, (t, x) => `i${t}${x}`)),
    { known: q ? mark('04', VANILLA_WITH_YIELD) : {} });

  const currency = openCalculator('currency');
  currency.set({ cSpot: 100, cStrike: 95, cTime: 0.75, cRate: 5, cVol: 25, fcRate: q * 100 });
  currency.run('calculateCurrencyPrices');
  check(`Currency ${title('rf')}`, pairs(currency, callPut(ref.vanilla, p, (t, x) => `c${t}${x}`)),
    { known: mark('04', both(...GREEKS)) });

  // Delta, gamma, theta and rho of an option on futures are measured on the futures price
  const futures = openCalculator('futures-options');
  futures.set({ foSpot: 100, foStrike: 95, foTime: 0.75, foRate: 5, foVol: 25, foDiv: q * 100 });
  futures.run('calculateFuturesOptions');
  const F = 100 * Math.exp((0.05 - q) * 0.75);
  check(`Futures options ${title('q')}`,
    pairs(futures, callPut(ref.black76, { F, K: 95, T: 0.75, r: 0.05, vol: 0.25 }, (t, x) => `fo${t}${x}`), { spot: 'F' }),
    { known: mark('04', both('Theta', 'Rho')) });
}

{
  const page = openCalculator('discrete-div');
  page.set({ dSpot: 100, dStrike: 95, dTime: 0.75, dRate: 5, dVol: 25 });
  page.document.querySelector('.dividend-amount').value = '2';
  page.document.querySelector('.dividend-time').value = '0.4';
  page.run('calculateDiscreteDividendOptions');
  const p = { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, dividends: [[2, 0.4]] };
  check('Discrete dividends S=100 K=95, dividend 2 at 0.4y',
    pairs(page, callPut(ref.discreteDividends, p, (t, x) => `d${t}${x}`), { times: ['T', 'dividends'] }),
    { known: mark('05', [...both('Theta', 'Rho'), 'Put Gamma', 'Put Vega']) });
}

{
  const page = openCalculator('straddle');
  page.set({ 'straddle-spot': 100, 'straddle-strike': 95, 'straddle-time': 0.75, 'straddle-rate': 5, 'straddle-vol': 25 });
  page.run('calculateStraddle');
  const params = { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25 };
  check('Straddle S=100 K=95', pairs(page, {
    Long: { priceId: 'straddle-long-price', prefix: 'straddleLong', params, price: ref.straddle },
    Short: { priceId: 'straddle-short-price', prefix: 'straddleShort', params, price: p => -ref.straddle(p) }
  }), { known: mark('04', ['Long Theta', 'Short Theta']) });
}

// ---------- American options ----------
// References computed outside this repository with an implicit finite-difference solver and,
// for calls with one dividend, numerical integration at the ex-dividend date.

for (const [S, K, T, r, vol, dividends, call, put] of [
  [80, 100, 1, 5, 20, [], [1.8594], [20, -1, 0]],
  [100, 100, 1, 5, 20, [], [10.4506, 0.63674, 0.01876, 0.37523, -6.41408, 0.53232], [6.0904, -0.4112, 0.02299, 0.37487, -2.23796, -0.30218]],
  [100, 105, 1, 5, 25, [[3, 0.5]], [8.46219, 0.50517, 0.01653, 0.38703, -6.96985, 0.39966], [12.01254, -0.53601, 0.01795, 0.37666, -2.00711, -0.44432]],
  [100, 90, 1, 5, 20, [[5, 0.9]], [15.86918, 0.82236, 0.01431, 0.2394, -5.91449, 0.59855], [3.47689]],
  [100, 100, 1, 5, 20, [[4, 1]], [10.15717], [7.09564]],
  [40, 40, 0.5, 9, 30, [[0.5, 0.16667], [0.5, 0.41667]], [3.71734], [2.99192]]
]) {
  const page = openCalculator('american');
  page.set({ aSpot: S, aStrike: K, aTime: T, aRate: r, aVol: vol });
  page.document.getElementById('aDividendContainer').innerHTML = '';
  for (const [amount, time] of dividends) {
    page.window.addDividendRow('aDividendContainer');
    const row = page.document.querySelector('#aDividendContainer .dividend-row:last-child');
    row.querySelector('.dividend-amount').value = String(amount);
    row.querySelector('.dividend-time').value = String(time);
  }
  page.run('calculateAmericanOptions');
  const outputs = {};
  for (const [label, values] of [['Call', call], ['Put', put]]) {
    ['Price', ...GREEKS].slice(0, values.length).forEach((name, i) => {
      outputs[`${label} ${name}`] = [page.read(`a${label}${name}`), values[i]];
    });
  }
  check(`American S=${S} K=${K} T=${T} dividends=${JSON.stringify(dividends)}`, outputs,
    { tolerance: { Price: 5e-4, Theta: 1e-2, other: 1e-3 } });
}

// ---------- Exotic options ----------

{
  const page = openCalculator('binary');
  page.set({ 'binary-S': 100, 'binary-K': 95, 'binary-Q': 10, 'binary-r': 5, 'binary-T': 0.75, 'binary-vol': 25 });
  page.run('calculateBinaryOption', 'calculateBinaryOptionGreeks');
  const params = { S: 100, K: 95, Q: 10, r: 0.05, T: 0.75, vol: 0.25 };
  const positions = {};
  for (const kind of ['cash', 'asset']) for (const type of ['Call', 'Put']) {
    positions[`${kind} ${type}`] = {
      priceId: `${kind}-${type.toLowerCase()}-price`, prefix: kind + type, params,
      price: p => ref.binary(kind, type.toLowerCase(), p)
    };
  }
  check('Binary S=100 K=95 Q=10', pairs(page, positions), {
    known: mark('04', [
      ...both('Vega', 'Theta', 'Rho').map(n => `cash ${n}`), 'cash Put Gamma',
      ...both(...GREEKS).map(n => `asset ${n}`)
    ])
  });
}

for (const x2 of [95, 110]) {
  const page = openCalculator('gap-options');
  page.set({ 'gap-S': 100, 'gap-x1': 95, 'gap-x2': x2, 'gap-r': 5, 'gap-q': 2, 'gap-T': 0.75, 'gap-vol': 25 });
  page.run('calculateGapOption', 'calculateGapOptionGreeks');
  const params = { S: 100, x1: 95, x2, r: 0.05, q: 0.02, T: 0.75, vol: 0.25 };
  check(`Gap S=100 x1=95 x2=${x2}`, pairs(page, {
    Call: { priceId: 'gap-call-price', prefix: 'gapCall', params, price: p => ref.gap('call', p) },
    Put: { priceId: 'gap-put-price', prefix: 'gapPut', params, price: p => ref.gap('put', p) }
  }), { known: x2 === 95 ? {} : mark('04', both(...GREEKS)) });
}

for (const q of [0, 0.03]) {
  const page = openCalculator('chooser-options');
  page.set({ 'chooser-spot': 100, 'chooser-strike': 100, 'chooser-T1': 0.5, 'chooser-T2': 1, 'chooser-rate': 5, 'chooser-vol': 20, 'chooser-div': q * 100 });
  page.run('calculateChooserOption', 'calculateChooserGreeksCalculations');
  const params = { S: 100, K: 100, T1: 0.5, T2: 1, r: 0.05, vol: 0.2, q };
  check(`Chooser S=K=100 T1=0.5 T2=1 q=${q * 100}%`, pairs(page, {
    Long: { priceId: 'chooser-price', prefix: 'chooser', params, price: ref.chooser }
  }, { times: ['T1', 'T2'] }), {
    // the page moves the spot price by 1%, which rounds the Greeks slightly
    tolerance: { Price: 2e-4, other: 1e-3 },
    known: mark('04', q ? ['Long Price', ...GREEKS.map(g => `Long ${g}`)] : ['Long Vega', 'Long Theta', 'Long Rho'])
  });
}

for (const q of [0, 0.03]) {
  const page = openCalculator('forward-start-options');
  page.set({ fsS: 100, fsX: 95, fsTime: 0.75, fsRate: 5, fsVol: 25, fsDiv: q * 100 });
  page.run('calculateForwardStartOptions');
  check(`Forward start S=100 K=95 q=${q * 100}%`,
    pairs(page, callPut(ref.vanilla, { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, q }, (t, x) => `fs${t}${x}`)),
    { known: q ? mark('05', both('Price', ...GREEKS)) : {} });
}

// ---------- Futures, swaps and credit ----------

{
  const page = openCalculator('futures');
  page.set({ 'future-spot': 100, 'future-rate': 5, 'future-time': 0.75, 'future-carry': 2 });
  page.run('calculateFuture');
  check('Futures S=100 r=5% q=2% T=0.75', { Price: [page.read('future-price'), 100 * Math.exp(0.03 * 0.75)] });
}

for (const [frequency, known] of [[1, {}], [2, { Rate: '05' }], [4, { Rate: '05' }]]) {
  const page = openCalculator('swap');
  const curve = [[1, 0.03], [3, 0.04], [5, 0.045]];
  while (page.document.querySelectorAll('.variable-rate-row').length < curve.length) page.window.addVariableRateRow();
  page.document.querySelectorAll('.variable-rate-row').forEach((row, i) => {
    row.querySelector('.variable-rate-time').value = String(curve[i][0]);
    row.querySelector('.variable-rate').value = String(curve[i][1] * 100);
  });
  page.set({ notional: 1000000, maturity: 5, frequency });
  page.run('calculateSwap');
  check(`Swap 5 years, ${frequency} payments a year`,
    { Rate: [page.read('fixed-rate'), 100 * ref.swapRate({ maturity: 5, frequency, curve })] }, { known });
}

for (const type of ['payer', 'receiver']) for (const compounding of ['continuous', 'discrete']) {
  const page = openCalculator('swaption');
  page.set({
    'swaption-L': 100, 'swaption-Sk': 6.2, 'swaption-vol': 20, 'swaption-T': 5, 'swaption-n': 3, 'swaption-m': 2,
    'swaption-compounding': compounding, 'swaption-type': type, 'swaption-rate': 6
  });
  page.run('calculateSwaption');
  const value = ref.swaption(type, {
    notional: 100, strike: 0.062, vol: 0.2, T: 5, length: 3, frequency: 2, rate: 0.06, continuous: compounding === 'continuous'
  });
  check(`Swaption ${type}, ${compounding} rate`, { Price: [page.read('swaption-value'), value] });
  // published textbook value of the payer swaption with a flat 6% continuous curve
  if (type === 'payer' && compounding === 'continuous') {
    test('Swaption, textbook value 2.07', () => assert.equal(page.read('swaption-value').toFixed(2), '2.07'));
  }
}

for (const [compounding, frequency, survival, known] of [
  ['continuous', 1, t => Math.exp(-0.02 * t), {}],
  ['continuous', 4, t => Math.exp(-0.02 * t), {}],
  ['discrete', 1, t => 0.98 ** t, {}],
  // the page applies the yearly probability to every payment period
  ['discrete', 4, t => 0.98 ** t, { Spread: '05' }]
]) {
  const page = openCalculator('cds');
  page.set({
    'cds-notional': 1000000, 'cds-rfr': 5, 'cds-recovery': 40, 'cds-maturity': 5, 'cds-interval': frequency,
    'cds-compounding': compounding, 'cds-flat-dp': 2
  });
  page.run('calculateCDS');
  const spread = ref.cdsSpread({ r: 0.05, recovery: 0.4, maturity: 5, frequency, survival });
  check(`CDS flat 2% a year, ${compounding}, ${frequency} payments a year`,
    { Spread: [page.read('cds-spread'), spread] }, { tolerance: 5.1e-5, known });
}

{
  // Probabilities by year are conditional on no earlier default, as in the page's buyer table
  const yearly = [0.02, 0.05, 0.1];
  const page = openCalculator('cds');
  page.set({ 'cds-notional': 1000000, 'cds-rfr': 5, 'cds-recovery': 40, 'cds-maturity': 3, 'cds-interval': 1, 'cds-compounding': 'discrete' });
  page.window.toggleCDSMode();
  while (page.document.querySelectorAll('#cds-pd-table tbody tr').length < 3) page.window.addRow('cds-pd-table');
  page.document.querySelectorAll('#cds-pd-table tbody tr').forEach((row, i) => {
    row.querySelector('.cds-pd-T').value = String(i + 1);
    row.querySelector('.cds-pd-value').value = String(yearly[i] * 100);
  });
  page.run('calculateCDS');
  const survival = t => yearly.slice(0, Math.round(t)).reduce((s, p) => s * (1 - p), 1);
  check('CDS with probabilities by year', {
    Spread: [page.read('cds-spread'), ref.cdsSpread({ r: 0.05, recovery: 0.4, maturity: 3, frequency: 1, survival })]
  }, { tolerance: 5.1e-5, known: { Spread: '05' } });
}
