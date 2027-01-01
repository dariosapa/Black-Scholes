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

for (const [S, K, T, r, vol, q] of [
  [100, 95, 0.75, 0.05, 0.25, 0],
  [100, 95, 0.75, 0.05, 0.25, 0.03],
  [100, 130, 2, 0.02, 0.4, 0.06],
  [1.1, 1.05, 0.25, 0.04, 0.1, 0.02]
]) {
  const p = { S, K, T, r, vol, q };
  const title = yieldName => `S=${S} K=${K} T=${T} r=${r} vol=${vol} ${yieldName}=${q}`;
  const inputs = ids => Object.fromEntries(ids.map((id, i) => [id, [S, K, T, r * 100, vol * 100, q * 100][i]]));

  const vanilla = openCalculator('theory');
  vanilla.set(inputs(['spot', 'strike', 'time', 'rate', 'vol', 'div']));
  vanilla.run('calculatePrices');
  check(`Vanilla ${title('q')}`, pairs(vanilla, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)));

  const home = openCalculator('index.html');
  home.set(inputs(['spot', 'strike', 'time', 'rate', 'vol', 'div']));
  home.run('calculateHome');
  check(`Home page ${title('q')}`, pairs(home, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)));

  const widget = openCalculator('widget.html');
  widget.set(inputs(['spot', 'strike', 'time', 'rate', 'vol', 'div']));
  widget.run('calculateWidget');
  check(`Widget ${title('q')}`, pairs(widget, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)));

  const index = openCalculator('index-options');
  index.set(inputs(['iSpot', 'iStrike', 'iTime', 'iRate', 'iVol', 'iDiv']));
  index.run('calculateIndexOptions');
  check(`Index ${title('q')}`, pairs(index, callPut(ref.vanilla, p, (t, x) => `i${t}${x}`)));

  const currency = openCalculator('currency');
  currency.set(inputs(['cSpot', 'cStrike', 'cTime', 'cRate', 'cVol', 'fcRate']));
  currency.run('calculateCurrencyPrices');
  check(`Currency ${title('rf')}`, pairs(currency, callPut(ref.vanilla, p, (t, x) => `c${t}${x}`)));

  // Delta, gamma, theta and rho of an option on futures are measured on the futures price
  const futures = openCalculator('futures-options');
  futures.set(inputs(['foSpot', 'foStrike', 'foTime', 'foRate', 'foVol', 'foDiv']));
  futures.run('calculateFuturesOptions');
  check(`Futures options ${title('q')}`,
    pairs(futures, callPut(ref.black76, { F: S * Math.exp((r - q) * T), K, T, r, vol }, (t, x) => `fo${t}${x}`), { spot: 'F' }));

  const straddle = openCalculator('straddle');
  straddle.set(inputs(['straddle-spot', 'straddle-strike', 'straddle-time', 'straddle-rate', 'straddle-vol']));
  straddle.run('calculateStraddle');
  const params = { S, K, T, r, vol };
  check(`Straddle S=${S} K=${K} T=${T} r=${r} vol=${vol}`, pairs(straddle, {
    Long: { priceId: 'straddle-long-price', prefix: 'straddleLong', params, price: ref.straddle },
    Short: { priceId: 'straddle-short-price', prefix: 'straddleShort', params, price: p => -ref.straddle(p) }
  }));
}

{
  const page = openCalculator('discrete-div');
  page.set({ dSpot: 100, dStrike: 95, dTime: 0.75, dRate: 5, dVol: 25 });
  page.document.querySelector('.dividend-row').remove(); // the page opens with two dividends
  page.document.querySelector('.dividend-amount').value = '2';
  page.document.querySelector('.dividend-time').value = '0.4';
  page.run('calculateDiscreteDividendOptions');
  const p = { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, dividends: [[2, 0.4]] };
  check('Discrete dividends S=100 K=95, dividend 2 at 0.4y',
    pairs(page, callPut(ref.discreteDividends, p, (t, x) => `d${t}${x}`), { times: ['T', 'dividends'] }));
}

{
  // The home page shows these results before any calculation, and explains them in the worked example
  const page = openCalculator('index.html');
  const p = { S: 100, K: 100, T: 1, r: 0.05, vol: 0.2, q: 0 };
  check('Home page, example already filled in', pairs(page, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)));
  test('Home page refuses a volatility of zero', () => {
    page.set({ vol: 0 });
    page.run('calculateHome');
    assert.equal(page.document.getElementById('message').hidden, false);
    assert.equal(page.document.getElementById('callPrice').textContent, '–');
  });
}

{
  // The Vanilla page opens with this example, and its text compares estimates made with the Greeks
  const page = openCalculator('theory');
  const p = { S: 100, K: 105, T: 0.5, r: 0.04, vol: 0.25, q: 0.02 };
  check('Vanilla, example already filled in', pairs(page, callPut(ref.vanilla, p, (t, x) => t.toLowerCase() + x)));
  test('Vanilla does not keep old results when an input is missing', () => {
    const other = openCalculator('theory');
    other.set({ spot: '' });
    other.run('calculatePrices');
    assert.equal(other.document.getElementById('message').hidden, false);
    assert.equal(other.document.getElementById('callPrice').textContent, '–');
    assert.equal(other.window.eval('payoffs'), null);
  });
  test('Vanilla, worked example', () => {
    const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
    const call = change => ref.vanilla('call', { ...p, ...change });
    for (const price of [call({}), call({ S: 102 }), call({ vol: 0.27 })]) assert.ok(text.includes(price.toFixed(4)), price);
    for (const price of [call({ S: 110 }), call({ T: 0.4178 })]) assert.ok(text.includes(price.toFixed(2)), price);
    const read = id => page.read(id);
    const estimates = [
      [read('callPrice') + 2 * read('callDelta') + 2 * read('callGamma'), 4],
      [read('callPrice') + 10 * read('callDelta') + 50 * read('callGamma'), 2],
      [read('callPrice') + 2 * read('callVega'), 4],
      [read('callPrice') + read('callTheta') * 30 / 365, 2]
    ];
    for (const [price, digits] of estimates) assert.ok(text.includes(price.toFixed(digits)), price);
  });
}

{
  // Currency page: the foreign interest rate takes the place of the dividend yield
  const page = openCalculator('currency');
  const guide = openCalculator('currency.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { S: 1.10, K: 1.12, T: 0.5, r: 0.04, vol: 0.08, q: 0.025 };
  const price = (type, change) => ref.vanilla(type, { ...p, ...change });
  const forward = q => 1.10 * Math.exp((0.04 - q) * 0.5);
  const whole = x => Math.round(x).toLocaleString('en-US');

  check('Currency, example already filled in', pairs(page, callPut(ref.vanilla, p, (t, x) => `c${t}${x}`)),
    { tolerance: { Price: 1e-6, Vega: 1e-6, Theta: 1e-6, Rho: 1e-6, Gamma: 1e-3, other: 1e-4 } });

  test('Currency, the same contract seen from the other currency', () => {
    // A call on one euro in dollars is K puts on one dollar in euros
    const other = ref.vanilla('put', { S: 1 / p.S, K: 1 / p.K, T: p.T, r: p.q, q: p.r, vol: p.vol }) * p.S * p.K;
    assert.ok(Math.abs(page.read('cCallPrice') - other) < 1e-6);
  });

  test('Currency, cost of the contract, forward rate and foreign rho', () => {
    page.run('calculateCurrencyPrices');
    const note = page.document.getElementById('cNote').textContent;
    const amount = type => (1e5 * price(type)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    for (const number of [`call costs ${amount('call')}`, `put ${amount('put')}`, `Forward rate: ${forward(0.025).toFixed(4)}`]) assert.ok(note.includes(number), number);
    const steps = page.document.getElementById('currencyGreeksCalculationsContent').textContent;
    for (const type of ['call', 'put']) {
      const rho = (price(type, { q: 0.025 + 1e-5 }) - price(type, { q: 0.025 - 1e-5 })) / 2e-5 * 0.01;
      assert.ok(steps.includes(rho.toFixed(6)), `foreign rho of the ${type}`);
    }
  });

  test('Currency does not keep old results when an input is missing', () => {
    const other = openCalculator('currency');
    other.set({ cSpot: '' });
    other.run('calculateCurrencyPrices');
    assert.equal(other.document.getElementById('message').hidden, false);
    assert.equal(other.document.getElementById('cCallPrice').textContent, '–');
    assert.equal(other.window.eval('payoffs'), null);
  });

  test('Currency, worked example', () => {
    const [call, put] = [price('call'), price('put')];
    const sd = 0.08 * Math.sqrt(0.5);
    const d1 = Math.log(forward(0.025) / 1.12) / sd + sd / 2;
    const n = x => x.toFixed(4).replace('-', '−');
    for (const number of [
      `= ${n(forward(0.025))}`,
      `d1 = ${n(d1)} and d2 = ${n(d1 - sd)}`,
      `N(d1) = ${n(ref.N(d1))} and N(d2) = ${n(ref.N(d1 - sd))}`,
      `worth ${n(call)} dollars`,
      `cost is ${whole(1e5 * call)} dollars, or ${whole(1e5 * call)} / 1.10 = ${whole(1e5 * call / 1.1)} euros`,
      `(1.1083 − 1.12) = ${n(Math.exp(-0.02) * (forward(0.025) - 1.12))}`,
      `${n(call)} − ${n(put)} = ${n(call - put)}`
    ]) assert.ok(text(page).includes(number), number);
  });

  test('Currency guide: cost of the hedge and effect of the foreign rate', () => {
    const [hedges, rates] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
    const premium = 1e5 * price('call');
    for (const [S, ...row] of hedges) {
      assert.deepEqual(row, [1e5 * S, 1e5 * forward(0.025), 1e5 * Math.min(S, 1.12) + premium].map(whole));
    }
    for (const [rate, ...row] of rates) {
      const q = parseFloat(rate) / 100;
      assert.deepEqual(row, [forward(q).toFixed(4), whole(1e5 * price('call', { q })), whole(1e5 * price('put', { q }))]);
    }
    for (const number of [`costs ${whole(premium)} dollars`, `more than ${whole(112000 + premium)} dollars`]) assert.ok(text(guide).includes(number), number);
  });
}

// ---------- Greeks of a position ----------

{
  const NAMES = ['Delta', 'Gamma', 'Vega', 'Theta', 'Rho', 'Vanna', 'Charm', 'Vomma'];
  // Second-order Greeks as differences of the numerical Greeks of the reference
  const reference = (type, p) => {
    const price = change => ref.vanilla(type, { ...p, ...change });
    const h = p.S * 1e-4;
    const delta = change => (price({ S: p.S + h, ...change }) - price({ S: p.S - h, ...change })) / (2 * h);
    const dv = 1e-3;
    const dt = p.T * 1e-3;
    const first = ref.greeks(x => ref.vanilla(type, x), p);
    return {
      ...first, Theta: first.Theta / 365,
      Vanna: (delta({ vol: p.vol + dv }) - delta({ vol: p.vol - dv })) / (2 * dv) / 100,
      Charm: (delta({ T: p.T - dt }) - delta({ T: p.T + dt })) / (2 * dt) / 365,
      Vomma: (price({ vol: p.vol + dv }) - 2 * price({}) + price({ vol: p.vol - dv })) / dv ** 2 / 1e4
    };
  };
  const open = ({ type, side, contracts, size, S, K, T, vol, r, q }) => {
    const page = openCalculator('greeks');
    page.set({
      'gk-type': type, 'gk-side': side, 'gk-contracts': contracts, 'gk-size': size, 'gk-spot': S, 'gk-strike': K,
      'gk-time': T, 'gk-vol': vol * 100, 'gk-rate': r * 100, 'gk-div': q * 100
    });
    page.run('calculatePositionGreeks');
    return page;
  };
  const compare = (title, page, type, quantity, p) => {
    const expected = reference(type, p);
    check(title, Object.fromEntries(NAMES.flatMap(name => [
      [`One ${name}`, [page.read(`gkOne${name}`), expected[name]]],
      // the position column is rounded to cents
      [`All ${name}`, [page.read(`gkAll${name}`) / Math.abs(quantity), quantity / Math.abs(quantity) * expected[name]]]
    ])), { tolerance: { Vanna: 1e-5, Charm: 1e-5, Vomma: 1e-5, other: 1e-4 } });
  };

  for (const [type, side, contracts, size, S, K, T, vol, r, q] of [
    ['call', 1, 10, 100, 100, 95, 0.75, 0.25, 0.05, 0.03], ['put', -1, 7, 100, 100, 120, 2, 0.4, -0.01, 0],
    ['call', -1, 20, 50, 100, 100, 0.1, 0.15, 0.02, 0.06], ['put', 1, 10, 100, 100, 80, 0.5, 0.3, 0.04, 0.01]
  ]) {
    const p = { S, K, T, vol, r, q };
    const page = open({ type, side, contracts, size, ...p });
    compare(`Position, ${side > 0 ? 'bought' : 'sold'} ${type} ${JSON.stringify(p)}`, page, type, side * contracts * size, p);
    const quantity = side * contracts * size;
    check(`Position value, ${side > 0 ? 'bought' : 'sold'} ${type} K=${K}`, {
      One: [page.read('gk-price'), ref.vanilla(type, p)], Total: [page.read('gk-value'), quantity * ref.vanilla(type, p)]
    }, { tolerance: 0.006 });
    test(`Position, hedge of a ${side > 0 ? 'bought' : 'sold'} ${type}`, () => {
      const shares = quantity * reference(type, p).Delta;
      const note = page.document.getElementById('gk-note').textContent;
      assert.ok(note.includes(`${shares > 0 ? 'sell' : 'buy'} ${Math.abs(shares).toFixed(2)} shares`), note);
    });
  }

  const example = { S: 100, K: 105, T: 0.25, vol: 0.24, r: 0.04, q: 0.01 };
  compare('Position, example already filled in', openCalculator('greeks'), 'call', 1000, example);

  test('Position, worked example', () => {
    const text = openCalculator('greeks').document.querySelector('main').textContent.replace(/\s+/g, ' ');
    const g = reference('call', example);
    const money = x => (1000 * x).toFixed(2).replace('-', '−');
    const parts = [2 * g.Delta, 2 * g.Gamma, g.Theta, -g.Vega];
    const sum = parts.reduce((a, b) => a + b);
    const real = ref.vanilla('call', { ...example, S: 102, vol: 0.23, T: 0.25 - 1 / 365 }) - ref.vanilla('call', example);
    for (const number of [
      `2 × ${money(g.Delta)} = ${money(parts[0])}`, `× ${money(g.Gamma)} = ${money(parts[1])}`, `One day: ${money(parts[2])}`,
      `One point less: ${money(parts[3])}`, `The sum is ${money(sum)}`, `a gain of ${money(real)}`,
      `(−1) × ${money(g.Vanna)} = ${money(-2 * g.Vanna)}`, `the estimate to ${money(sum - 2 * g.Vanna)}`
    ]) assert.ok(text.includes(number), number);
    assert.ok(g.Vega / parts[0] > 0.22 && g.Vega / parts[0] < 0.25, 'almost a quarter');
  });

  test('Position, charts of the Greeks', () => {
    const p = { S: 100, K: 95, T: 0.75, vol: 0.25, r: 0.05, q: 0.03 };
    const charts = open({ type: 'put', side: -1, contracts: 1, size: 100, ...p }).window.eval('payoffs');
    assert.deepEqual([...charts].map(chart => chart.yTitle), ['Delta', 'Gamma', 'Vega', 'Theta per day', 'Rho']);
    charts.forEach((chart, i) => {
      assert.ok(chart.grid.values.includes(95));
      for (const x of [60, 95, 100, 140]) for (const [line, T] of [[0, 0.75], [1, 0.075]]) {
        const expected = reference('put', { ...p, S: x, T })[NAMES[i]];
        assert.ok(Math.abs(chart.lines[line].value(x) - expected) < 2e-4, `${chart.lines[line].label} at ${x}`);
      }
    });
  });

  test('Position does not keep old results when an input is missing', () => {
    const page = openCalculator('greeks');
    page.set({ 'gk-contracts': '' });
    page.run('calculatePositionGreeks');
    assert.equal(page.document.getElementById('message').hidden, false);
    for (const id of ['gk-price', 'gkOneDelta', 'gkAllVomma']) assert.equal(page.document.getElementById(id).textContent, '–');
    assert.equal(page.window.eval('payoffs'), null);
  });
}

// ---------- Monte Carlo ----------

{
  const open = ({ type, S, K, T, vol, r, q, simulations, seed }) => {
    const page = openCalculator('monte-carlo');
    page.set({
      'mc-type': type, 'mc-spot': S, 'mc-strike': K, 'mc-time': T, 'mc-vol': vol * 100, 'mc-rate': r * 100, 'mc-div': q * 100,
      'mc-count': simulations, 'mc-seed': seed
    });
    page.run('calculateMonteCarlo');
    return page;
  };
  const example = { type: 'call', S: 100, K: 105, T: 1, vol: 0.2, r: 0.05, q: 0, simulations: 10000, seed: 1 };
  const { Formulas } = openCalculator('monte-carlo').window;

  // With a correct standard error, four errors are exceeded less than once in 15,000 simulations
  for (const p of [
    example, { ...example, type: 'put', K: 90, T: 2, r: -0.01, q: 0.04, vol: 0.35 },
    { type: 'call', S: 1.1, K: 1.05, T: 0.5, vol: 0.1, r: 0.03, q: 0.01 }, { type: 'put', S: 4000, K: 4200, T: 0.1, vol: 0.18, r: 0.04, q: 0.015 }
  ]) {
    test(`Monte Carlo, ${p.type} S=${p.S} K=${p.K}: a million simulations against the reference`, () => {
      const page = open({ ...p, simulations: 1000000, seed: 11 });
      const exact = ref.vanilla(p.type, p);
      const [low, high] = page.document.getElementById('mc-note').textContent.match(/\d+\.\d+/g).map(Number);
      const error = (high - low) / 3.92;
      assert.ok(Math.abs(page.read('mc-price') - exact) < 4 * error, `${page.read('mc-price')} and ${exact}`);
      assert.ok(error < exact * 0.01);
      assert.ok(Math.abs(page.read('mc-exact') - exact) < 1e-4);
    });
  }

  test('Monte Carlo, the 95% range contains the exact price about 95 times out of 100', () => {
    const exact = ref.vanilla('call', example);
    let inside = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const { price, error } = Formulas.monteCarlo({ ...example, simulations: 2000, seed });
      if (Math.abs(price - exact) < 1.96 * error) inside++;
    }
    assert.ok(inside > 925 && inside < 972, `${inside} out of 1000`);
  });

  test('Monte Carlo, average, error and history recalculated from the simulated prices', () => {
    for (const simulations of [100, 250, 12345]) {
      const { finals, price, error, history, first, paid } = Formulas.monteCarlo({ ...example, simulations, seed: 3 });
      const values = [...finals].map(s => (s > 105 ? s - 105 : 0) * Math.exp(-0.05));
      const average = list => list.reduce((a, b) => a + b, 0) / list.length;
      const errorOf = list => Math.sqrt(list.reduce((sum, v) => sum + (v - average(list)) ** 2, 0) / (list.length - 1) / list.length);
      assert.equal(values.length, simulations);
      assert.ok(Math.abs(price - average(values)) < 1e-9 && Math.abs(error - errorOf(values)) < 1e-9);
      assert.equal(paid, values.filter(Boolean).length);
      assert.equal(history.length, 100);
      assert.equal(history.at(-1).count, simulations);
      for (const { count, price: then, error: size } of history.filter(x => x.count > 1)) {
        assert.ok(Math.abs(then - average(values.slice(0, count))) < 1e-9 && Math.abs(size - errorOf(values.slice(0, count))) < 1e-9);
      }
      first.forEach((x, i) => {
        assert.ok(Math.abs(x.price - 100 * Math.exp(0.05 - 0.02 + 0.2 * x.z)) < 1e-9);
        assert.ok(Math.abs(x.value - values[i]) < 1e-9);
      });
    }
  });

  test('Monte Carlo, the random numbers follow the normal distribution', () => {
    // logarithm of the final price, brought back to the random number it comes from
    const { finals } = Formulas.monteCarlo({ ...example, simulations: 400000, seed: 21 });
    const z = [...finals].map(s => (Math.log(s / 100) - 0.03) / 0.2);
    const moment = k => z.reduce((sum, x) => sum + x ** k, 0) / z.length;
    for (const [k, expected, limit] of [[1, 0, 0.007], [2, 1, 0.01], [3, 0, 0.025], [4, 3, 0.065]]) {
      assert.ok(Math.abs(moment(k) - expected) < limit, `moment ${k}: ${moment(k)}`);
    }
    for (const x of [-2, -1, 0, 0.5, 1.5, 2.5]) {
      assert.ok(Math.abs(z.filter(y => y < x).length / z.length - ref.N(x)) < 0.0035, `share below ${x}`);
    }
    const together = z.slice(1).reduce((sum, x, i) => sum + x * z[i], 0) / (z.length - 1);
    assert.ok(Math.abs(together) < 0.007, `correlation ${together}`);
  });

  test('Monte Carlo, charts', () => {
    const [estimate, prices] = open({ ...example, simulations: 200000 }).window.eval('payoffs');
    assert.equal(estimate.grid.values.length, 100);
    assert.ok(Math.abs(estimate.lines[1].value(2000) - ref.vanilla('call', example)) < 1e-6);
    assert.ok(estimate.lines[2].value(2000) < estimate.lines[0].value(2000) && estimate.lines[3].value(2000) > estimate.lines[0].value(2000));
    const [simulated, exact] = prices.lines.map(line => [...prices.grid.values].map(line.value));
    const width = prices.grid.values[1] - prices.grid.values[0];
    exact.forEach((share, i) => {
      const z = s => (s > 0 ? (Math.log(s / 100) - 0.03) / 0.2 : -9);
      const x = prices.grid.values[i];
      assert.ok(Math.abs(share - 100 * (ref.N(z(x + width / 2)) - ref.N(z(x - width / 2)))) < 1e-6);
      assert.ok(Math.abs(simulated[i] - share) < 0.35, `prices around ${x}`);
    });
    for (const line of [simulated, exact]) {
      const total = line.reduce((a, b) => a + b, 0);
      assert.ok(total > 99.5 && total < 100.0001, total);
    }
  });

  test('Monte Carlo, worked example and static values', () => {
    const page = openCalculator('monte-carlo');
    const rows = [...page.document.querySelectorAll('.page-text tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
    assert.equal(rows.length, 5);
    for (const [count, price, range] of rows) {
      const result = Formulas.monteCarlo({ ...example, simulations: Number(count.replaceAll(',', '')) });
      assert.deepEqual([price, range], [result.price.toFixed(4), `± ${(1.96 * result.error).toFixed(4)}`]);
    }
    const text = page.document.querySelector('.page-text').textContent;
    const exact = ref.vanilla('call', example);
    assert.ok(text.includes(`exact price is ${exact.toFixed(4)}`));
    assert.ok(text.includes(`only ${(rows[2][1] - exact).toFixed(4)} from the exact price`));
    assert.equal(page.document.getElementById('mc-price').textContent, rows[2][1]);
  });

  test('Monte Carlo, same seed same result, new seed new result', () => {
    const page = open(example);
    const price = page.read('mc-price');
    page.run('simulateAgain');
    assert.equal(page.document.getElementById('mc-seed').value, '2');
    assert.notEqual(page.read('mc-price'), price);
    page.set({ 'mc-seed': 1 });
    page.run('calculateMonteCarlo');
    assert.equal(page.read('mc-price'), price);
  });

  test('Monte Carlo, wrong values are explained', () => {
    const refused = (values, words) => {
      const page = open({ ...example, ...values });
      assert.equal(page.document.getElementById('message').hidden, false);
      assert.match(page.document.getElementById('message').textContent, words);
      assert.equal(page.document.getElementById('mc-price').textContent, '–');
    };
    refused({ S: 0 }, /greater than zero/);
    for (const simulations of ['', 99, 1000001, 150.5]) refused({ simulations }, /from 100 to 1000000/);
    for (const seed of ['', -1, 1.5]) refused({ seed }, /whole number/);
    assert.match(open({ ...example, K: 1000 }).document.getElementById('mc-note').textContent, /did not pay in any simulation/);
  });
}

// ---------- Strategies ----------

{
  const market = { S: 100, T: 0.25, vol: 0.25, r: 0.04, q: 0 };
  const leg = (type, quantity, K, price) => ({ type, quantity, K, price });
  const open = (legs, p = market) => {
    const page = openCalculator('option-strategy');
    const values = { 'st-spot': p.S, 'st-time': p.T, 'st-vol': p.vol * 100, 'st-rate': p.r * 100, 'st-div': p.q * 100 };
    for (const n of [1, 2, 3, 4]) {
      const { type = '', quantity = 1, K = '', price = '' } = legs[n - 1] || {};
      Object.assign(values, { [`st-type${n}`]: type, [`st-side${n}`]: Math.sign(quantity), [`st-qty${n}`]: Math.abs(quantity), [`st-strike${n}`]: K, [`st-price${n}`]: price });
    }
    page.set(values);
    page.run('calculateStrategy');
    return page;
  };
  // Independent reference: results at expiry read from a fine grid of prices, one leg at a time
  const value = (type, K, x) => ({ call: x > K ? x - K : 0, put: x < K ? K - x : 0, stock: x })[type];
  const cases = {
    'bull call spread': [leg('call', 1, 100), leg('call', -1, 110)], 'bear put spread': [leg('put', 1, 100), leg('put', -1, 90)],
    straddle: [leg('call', 1, 100), leg('put', 1, 100)], 'short strangle': [leg('put', -1, 95), leg('call', -1, 105)],
    butterfly: [leg('call', 1, 90), leg('call', -2, 100), leg('call', 1, 110)],
    'iron condor': [leg('put', 1, 85), leg('put', -1, 95), leg('call', -1, 105), leg('call', 1, 115)],
    'covered call': [leg('stock', 1), leg('call', -1, 105)], collar: [leg('stock', 1), leg('put', 1, 95), leg('call', -1, 105)],
    'ratio with market prices': [leg('call', 1, 100, 5.1), leg('call', -3, 112, 1.75)], 'short stock and call': [leg('stock', -1, undefined, 99), leg('call', 1, 104, 3.2)]
  };
  for (const [name, legs] of Object.entries(cases)) for (const p of [market, { ...market, r: -0.01, q: 0.03, T: 1 }]) {
    test(`Strategy, ${name}, T=${p.T}`, () => {
      const page = open(legs, p);
      const sum = f => legs.reduce((total, x) => total + x.quantity * f(x), 0);
      const model = (x, m) => (x.type === 'stock' ? m.S : ref.vanilla(x.type, { ...m, K: x.K }));
      const cost = sum(x => x.price ?? model(x, p));
      const profit = s => sum(x => value(x.type, x.K, s)) - cost;
      const grid = Array.from({ length: 100001 }, (_, i) => i / 100).map(profit); // from 0 to 1000
      const rising = grid.at(-1) - grid.at(-2);
      const near = (id, expected) => {
        const text = page.document.getElementById(id).textContent;
        if (expected === Infinity) assert.equal(text, 'Unlimited', id);
        else assert.ok(Math.abs(text - expected) < 2e-4, `${id}: ${text}, not ${expected}`);
      };
      near('st-cost', cost);
      near('st-profit', rising > 1e-6 ? Infinity : Math.max(...grid));
      near('st-loss', rising < -1e-6 ? Infinity : -Math.min(...grid));
      const crossings = grid.flatMap((y, i) => (i && Math.sign(y + 1e-9) !== Math.sign(grid[i - 1] + 1e-9) ? [i / 100] : []));
      const written = (page.document.getElementById('st-note').textContent.match(/expiry: ([^A-Z]*)\. /)?.[1] || '').split(/ and |, /).filter(Boolean).map(Number);
      assert.equal(written.length, crossings.length, `breakevens ${written}, not ${crossings}`);
      crossings.forEach((x, i) => assert.ok(Math.abs(written[i] - x) < 0.0102, `${written[i]}, not ${x}`));

      const greeks = legs.map(x => (x.type === 'stock' ? { Delta: 1, Gamma: 0, Vega: 0, Theta: 0, Rho: 0 } : ref.greeks(m => ref.vanilla(x.type, m), { ...p, K: x.K })));
      for (const g of GREEKS) near(`st${g}`, legs.reduce((total, x, i) => total + x.quantity * greeks[i][g], 0) / (g === 'Theta' ? 365 : 1));

      const [chart] = page.window.eval('payoffs');
      for (const s of [70, 95, 100, 111]) {
        assert.ok(Math.abs(chart.lines[0].value(s) - profit(s)) < 1e-6);
        assert.ok(Math.abs(chart.lines[1].value(s) - (sum(x => model(x, { ...p, S: s })) - cost)) < 1e-6);
      }
      legs.forEach(x => assert.ok(!x.K || chart.grid.values.includes(x.K)));
    });
  }

  test('Strategy, the list fills in legs around the spot price', () => {
    const page = openCalculator('option-strategy');
    const choose = (strategy, spot) => {
      page.set({ 'st-spot': spot, 'st-strategy': strategy });
      page.run('fillStrategy');
      return [1, 2, 3, 4].map(n => ['type', 'side', 'qty', 'strike'].map(x => page.document.getElementById(`st-${x}${n}`).value).join(' ')).filter(x => !x.startsWith(' '));
    };
    assert.deepEqual(choose('butterfly', 4030), ['call 1 1 3600', 'call -1 2 4000', 'call 1 1 4400']);
    assert.deepEqual(choose('collar', 37), ['stock 1 1 ', 'put 1 1 36', 'call -1 1 40']);
    assert.deepEqual(choose('strangle', 1.1), ['put 1 1 1.05', 'call 1 1 1.15']);
    for (const option of page.document.getElementById('st-strategy').options) {
      if (option.value === 'custom') continue;
      choose(option.value, 100);
      assert.equal(page.document.getElementById('message').hidden, true, option.value);
    }
  });

  test('Strategy, worked example and static values', () => {
    const page = openCalculator('option-strategy');
    const [a, b] = [100, 110].map(K => ref.vanilla('call', { ...market, K }));
    const n = x => x.toFixed(2);
    const text = page.document.querySelector('.page-text').textContent.replace(/\s+/g, ' ');
    for (const part of [
      `strike 100 costs ${n(a)}`, `brings in ${n(b)}`, `${n(a)} − ${n(b)} = ${n(a - b)}`, `10 − ${n(a - b)} = ${n(10 - a + b)}`,
      `100 + ${n(a - b)} = ${n(100 + a - b)}`, `breakeven would be ${n(100 + a)}`, `risk about ${Math.round(100 * (a - b))} to gain at most ${Math.round(100 * (10 - a + b))}`
    ]) assert.ok(text.includes(part), part);
    assert.equal(page.document.getElementById('st-cost').textContent, (a - b).toFixed(4));
  });

  test('Strategy, wrong or missing values are explained', () => {
    const refused = (legs, words, p) => {
      const page = open(legs, p);
      assert.match(page.document.getElementById('message').textContent, words);
      assert.equal(page.document.getElementById('message').hidden, false);
      assert.equal(page.document.getElementById('st-cost').textContent, '–');
      assert.equal(page.window.eval('payoffs'), null);
    };
    refused([], /at least one leg/);
    refused([leg('call', 1, '')], /strike greater than zero in leg 1/);
    refused([leg('call', 1, 100), { ...leg('put', 1, 90), quantity: 0 }], /quantity greater than zero in leg 2/);
    refused([leg('call', 1, 100, -2)], /cannot be negative/);
    refused([leg('call', 1, 100)], /volatility greater than zero/, { ...market, vol: 0 });
    assert.match(open([leg('call', 1, 100, 1), leg('call', -1, 110, 12)]).document.getElementById('st-note').textContent, /never loses/);
  });
}

// ---------- Binomial tree ----------

{
  // Independent reference: the price of a node from the definition, following every path (no memory of the
  // nodes already calculated), with the probability found from the average growth of the stock.
  const byPaths = (p, s, left) => {
    const pays = Math.max(p.type === 'call' ? s - p.K : p.K - s, 0);
    if (!left) return pays;
    const dt = p.T / p.steps;
    const u = Math.E ** (p.vol * dt ** 0.5);
    const up = (Math.E ** ((p.r - p.q) * dt) - 1 / u) / (u - 1 / u);
    const hold = (up * byPaths(p, s * u, left - 1) + (1 - up) * byPaths(p, s / u, left - 1)) / Math.E ** (p.r * dt);
    return p.american ? Math.max(hold, pays) : hold;
  };
  const open = ({ type, american, S, K, T, vol, r, q, steps }) => {
    const page = openCalculator('binomial-tree');
    page.set({
      'bt-type': type, 'bt-style': american ? 'american' : 'european', 'bt-spot': S, 'bt-strike': K, 'bt-time': T,
      'bt-vol': vol * 100, 'bt-rate': r * 100, 'bt-div': q * 100, 'bt-steps': steps
    });
    page.run('calculateTree');
    return page;
  };
  const base = { S: 100, K: 100, T: 1, vol: 0.2, r: 0.05, q: 0, steps: 3 };

  test('Tree, published example (Hull: American put, S=50, K=52, r=5%, vol=30%, two steps of one year)', () => {
    const page = open({ type: 'put', american: true, S: 50, K: 52, T: 2, vol: 0.3, r: 0.05, q: 0, steps: 2 });
    assert.equal(page.read('bt-price').toFixed(2), '7.43');
  });

  for (const p of [
    { ...base, type: 'put', american: true }, { ...base, type: 'put', american: false },
    { ...base, type: 'call', american: true, q: 0.08, steps: 10 }, { ...base, type: 'call', american: false, K: 130, T: 2, r: -0.01, steps: 7 },
    { type: 'put', american: true, S: 1.1, K: 1.2, T: 0.5, vol: 0.1, r: 0.04, q: 0.02, steps: 5 }, { ...base, type: 'put', american: true, steps: 1 }
  ]) {
    const name = `Tree, ${p.american ? 'American' : 'European'} ${p.type}, ${p.steps} steps, K=${p.K}`;
    test(`${name}: every box`, () => {
      const page = open(p);
      const u = Math.exp(p.vol * Math.sqrt(p.T / p.steps));
      const rows = [...page.document.querySelectorAll('.auto-table tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
      assert.equal(rows.length, (p.steps + 1) * (p.steps + 2) / 2);
      for (const [step, ups, stock, hold, , value, choice] of rows) {
        const s = p.S * u ** (2 * ups - step);
        const expected = byPaths(p, s, p.steps - step);
        assert.ok(Math.abs(stock - s) < 1e-4 && Math.abs(value - expected) < 1e-4, `step ${step}, ups ${ups}: ${value}, not ${expected}`);
        const pays = Math.max(p.type === 'call' ? s - p.K : p.K - s, 0);
        const node = page.document.querySelector(`[data-node="${step}-${ups}"]`);
        const early = p.american && Number(step) < p.steps && pays > 0 && Math.abs(expected - pays) < 1e-9 && Number(hold) < pays;
        assert.equal(node.classList.contains('early'), early);
        if (p.american) assert.equal(choice === 'Exercise', early);
        assert.ok(Math.abs(node.querySelector('.value').textContent - expected) < 0.0051);
      }
      assert.ok(Math.abs(page.read('bt-price') - byPaths(p, p.S, p.steps)) < 1e-4);
    });
    test(`${name}: chart`, () => {
      const [chart] = open(p).window.eval('payoffs');
      const [tree, limit] = chart.lines;
      for (const steps of [1, 2, 9, 12]) assert.ok(Math.abs(tree.value(steps) - byPaths({ ...p, steps }, p.S, steps)) < 1e-9);
      if (!p.american) assert.ok(Math.abs(limit.value() - ref.vanilla(p.type, p)) < 0.01);
    });
  }

  test('Tree, 1,000 steps agree with the American options calculator', () => {
    const american = openCalculator('american');
    american.set({ aSpot: 100, aStrike: 100, aTime: 1, aRate: 5, aVol: 20 });
    american.run('calculateAmericanOptions');
    const price = american.document.querySelectorAll('.results .price')[1].textContent;
    assert.ok(Math.abs(open({ ...base, type: 'put', american: true }).read('bt-limit') - price) < 0.002);
  });

  test('Tree, delta copies the option over the first step', () => {
    const text = open({ ...base, type: 'put', american: true }).document.getElementById('btCalculationsContent').textContent;
    const p = { ...base, type: 'put', american: true };
    const u = Math.exp(0.2 * Math.sqrt(1 / 3));
    const delta = (byPaths(p, 100 * u, 2) - byPaths(p, 100 / u, 2)) / (100 * u - 100 / u);
    assert.ok(text.includes(`= ${delta.toFixed(4)}`), delta);
  });

  test('Tree, worked example and static values', () => {
    const page = openCalculator('binomial-tree');
    const text = page.document.querySelector('.page-text').textContent.replace(/\s+/g, ' ');
    const p = { ...base, type: 'put', american: true };
    const u = Math.exp(0.2 * Math.sqrt(1 / 3));
    const m = x => x.toFixed(2);
    const european = byPaths({ ...p, american: false }, 100, 3);
    for (const part of [
      `= ${u.toFixed(4)} and d = 1 / u = ${(1 / u).toFixed(4)}`, `ends at ${m(100 * u ** 3)}, ${m(100 * u)}, ${m(100 / u)} or ${m(100 / u ** 3)}`,
      `pays 0, 0, ${m(100 - 100 / u)} or ${m(100 - 100 / u ** 3)}`, `= ${m(byPaths({ ...p, american: false }, 100 / u ** 2, 1))}. Exercising pays 100 − ${m(100 / u ** 2)} = ${m(100 - 100 / u ** 2)}`,
      `Holding is worth ${m(byPaths(p, 100 / u, 2))} and exercising pays ${m(100 - 100 / u)}`,
      `× ${m(byPaths(p, 100 * u, 2))} + 0.4562 × ${m(byPaths(p, 100 / u, 2))}) = ${m(byPaths(p, 100, 3))}`,
      `gives ${m(european)}`, `adds ${m(byPaths(p, 100, 3) - european)}`, `the price is ${m(page.read('bt-limit'))}`
    ]) assert.ok(text.includes(part), part);
  });

  test('Tree refuses values it cannot use, and says how many steps are needed', () => {
    const page = open({ ...base, type: 'put', american: true });
    const refuse = (values, words) => {
      page.set({ 'bt-spot': 100, 'bt-vol': 20, 'bt-steps': 3, ...values });
      page.run('calculateTree');
      const message = page.document.getElementById('message');
      assert.equal(message.hidden, false);
      assert.match(message.textContent, words);
      assert.equal(page.document.getElementById('bt-price').textContent, '–');
      assert.equal(page.document.querySelectorAll('.tree-node').length, 0);
    };
    refuse({ 'bt-spot': '' }, /greater than zero/);
    for (const steps of ['', 0, 11, 2.5]) refuse({ 'bt-steps': steps }, /from 1 to 10/);
    refuse({ 'bt-vol': 2 }, /at least 7 steps/); // 5% ÷ 2% squared is 6.25
    refuse({ 'bt-vol': 1 }, /too low/);
    page.set({ 'bt-vol': 2, 'bt-steps': 7 });
    page.run('calculateTree');
    assert.equal(page.document.getElementById('message').hidden, true);
  });
}

// ---------- Exercises of the learning path ----------

{
  const learn = openCalculator('learn.html').document;
  const answers = [...learn.querySelectorAll('details p')].map(p => p.textContent);
  const questions = [...learn.querySelectorAll('.exercise > p')].map(p => p.textContent);
  const says = (step, ...parts) => parts.forEach(part => assert.ok(answers[step - 1].includes(part), `step ${step}: ${part}`));
  const text = (page, id) => page.document.getElementById(id).textContent;

  test('Learning path: the answers are what the calculators show', () => {
    assert.equal(answers.length, 7);
    says(1, '112 − 100 = 12', 'gain 7');

    const home = openCalculator('index.html');
    says(2, `from ${text(home, 'callPrice')}`);
    home.set({ vol: 30 });
    home.run('calculateHome');
    says(2, `to ${text(home, 'callPrice')}`);

    home.set({ vol: 20 });
    home.run('calculateHome');
    const [price, delta] = [text(home, 'callPrice'), text(home, 'callDelta')];
    assert.ok(questions[2].includes(delta) && questions[3].includes(price));
    home.set({ spot: 101 });
    home.run('calculateHome');
    says(3, `${price} + ${delta} = ${(Number(price) + Number(delta)).toFixed(4)}`, `gives ${text(home, 'callPrice')}`);

    const implied = openCalculator('implied-volatility');
    implied.set({ 'iv-price': 12, 'iv-strike': 100, 'iv-time': 1, 'iv-rate': 5, 'iv-div': 0 });
    implied.run('calculateImpliedVolatility');
    says(4, `${implied.read('iv-result').toFixed(2)}%`);

    const tree = openCalculator('binomial-tree');
    tree.run('calculateTree');
    assert.equal(tree.document.querySelectorAll('.tree-node.early').length, 1);
    tree.set({ 'bt-rate': 0 });
    tree.run('calculateTree');
    assert.equal(tree.document.querySelectorAll('.tree-node.early').length, 0);

    const monteCarlo = openCalculator('monte-carlo');
    const range = count => {
      monteCarlo.set({ 'mc-count': count });
      monteCarlo.run('calculateMonteCarlo');
      const [low, high] = text(monteCarlo, 'mc-note').match(/\d+\.\d+/g).map(Number);
      return (high - low) / 2;
    };
    assert.equal(range(10000).toFixed(2), '0.26');
    assert.equal(range(1000000).toFixed(3), '0.026');

    const strategy = openCalculator('option-strategy');
    strategy.set({ 'st-strategy': 'iron-condor' });
    strategy.run('fillStrategy');
    says(7, `gain ${text(strategy, 'st-profit')}`, `lose ${text(strategy, 'st-loss')}`, `between ${strategy.document.getElementById('st-strike2').value} and ${strategy.document.getElementById('st-strike3').value}`);
  });

  test('Learning path: every guide of the site is there', () => {
    const links = [...learn.querySelectorAll('main a')].map(a => a.getAttribute('href'));
    const guides = [...openCalculator('calculators.html').document.querySelectorAll('.guide-link')].map(a => a.getAttribute('href'));
    assert.ok(guides.length > 10);
    for (const guide of guides) assert.ok(links.includes(guide), guide);
  });
}

// ---------- Pages in other languages ----------

{
  const number = text => Number(text.trim().replace(',', '.'));
  const numbers = (document, selector) => [...document.querySelectorAll(selector)]
    .map(section => section.textContent.replace(/(\d),(?=\d)/g, '$1.').match(/\d+(\.\d+)?/g) || []).map(list => list.map(Number).filter(x => x !== 1).sort((a, b) => a - b)); // "1" is often a word
  for (const [translated, english, calculate] of [
    ['de.html', 'index.html', 'calculateHome'], ['de/optionsrechner.html', 'theory-calculator.html', 'calculatePrices'],
    ['es.html', 'index.html', 'calculateHome'], ['es/calculadora-de-opciones.html', 'theory-calculator.html', 'calculatePrices']
  ]) {
    test(`Translation, ${translated}: results against the reference, with the decimal comma`, () => {
      const page = openCalculator(translated);
      const fixed = [...page.document.querySelectorAll('.price, .greeks-table td')].map(el => el.textContent);
      page.run(calculate);
      assert.deepEqual([...page.document.querySelectorAll('.price, .greeks-table td')].map(el => el.textContent), fixed, 'static values');
      const p = { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, q: 0.03 };
      page.set({ spot: 100, strike: 95, time: 0.75, rate: 5, vol: 25, div: 3 });
      page.run(calculate);
      for (const type of ['call', 'put']) {
        const value = name => page.document.getElementById(type + name).textContent;
        assert.match(value('Price'), /^\d+,\d{4}$/);
        assert.ok(Math.abs(number(value('Price')) - ref.vanilla(type, p)) < 2e-4);
        const expected = ref.greeks(x => ref.vanilla(type, x), p);
        for (const name of GREEKS) assert.ok(Math.abs(number(value(name)) - expected[name]) < 2e-4, `${type} ${name}`);
      }
      page.document.querySelectorAll('.calculator script').forEach(script => script.remove());
      assert.doesNotMatch(page.document.querySelector('.calculator').textContent, /\d\.\d/, 'decimal point');
    });

    test(`Translation, ${translated}: the same numbers as the English page`, () => {
      const [a, b] = [translated, english].map(file => openCalculator(file).document);
      // sections with examples and formulas
      const sections = document => numbers(document, '.text').filter(list => list.length > 6);
      assert.deepEqual(sections(a), sections(b));
    });
  }
}

test('Widget: the static values are those of the calculation', () => {
  const page = openCalculator('widget.html');
  const read = () => [...page.document.querySelectorAll('.price, td')].map(el => el.textContent);
  const before = read();
  page.run('calculateWidget');
  assert.deepEqual(read(), before);
});

// ---------- Guide to implied volatility ----------

{
  const page = openCalculator('implied-volatility.html');
  const market = { S: 100, T: 0.5, r: 0.04, q: 0.01 };
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const rows = n => [...page.document.querySelectorAll('.numbers')[n].querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
  // the volatility found by halving an interval, with the prices of the reference
  const implied = (type, K, price) => {
    let [low, high] = [0.01, 2];
    for (let i = 0; i < 60; i++) {
      const vol = (low + high) / 2;
      if (ref.vanilla(type, { ...market, K, vol }) < price) low = vol; else high = vol;
    }
    return low;
  };

  test('Smile guide: volatilities and prices of the example', () => {
    assert.equal(rows(0).length, 7);
    for (const [strike, option, price, vol, flat] of rows(0)) {
      const [type, K] = [option.toLowerCase(), Number(strike)];
      assert.equal(vol, `${(100 * implied(type, K, Number(price))).toFixed(1)}%`, `strike ${K}`);
      assert.equal(flat, ref.vanilla(type, { ...market, K, vol: 0.24 }).toFixed(2), `strike ${K} with 24%`);
      assert.ok(type === (K < 100 ? 'put' : 'call'));
    }
    const points = [...page.document.querySelectorAll('.smile .value')].map(label => `${label.textContent}%`);
    assert.deepEqual(points, rows(0).map(row => row[3]));
    const label = page.document.querySelector('.smile svg').getAttribute('aria-label');
    for (const i of [0, 5, 6]) assert.ok(label.includes(`${rows(0)[i][3]} at strike ${rows(0)[i][0]}`));
  });

  test('Smile guide: expiries around an event', () => {
    for (const [expiry, vol] of rows(1)) {
      const days = parseInt(expiry, 10);
      assert.equal(vol, `${(100 * Math.sqrt((0.04 * (days - 1) / 365 + 0.0025) / (days / 365))).toFixed(1)}%`, expiry);
    }
  });

  test('Smile guide: numbers in the text', () => {
    const put = (K, vol) => ({ ...market, K, vol });
    const delta = vol => ref.greeks(p => ref.vanilla('put', p), put(80, vol)).Delta;
    const [own, flat] = [delta(implied('put', 80, 1.36)), delta(0.24)];
    assert.ok(text.includes(`a delta of −${Math.abs(own).toFixed(2)} with its own volatility and of −${Math.abs(flat).toFixed(2)} with 24%`), `${own} ${flat}`);
    assert.ok(text.includes(`${Math.round(-100 * own)} shares to buy instead of ${Math.round(-100 * flat)}`));
    assert.ok(text.includes(`would be ${(0.67 - ref.vanilla('put', put(70, 0.24))).toFixed(2)} on a price of 0.67`));
    assert.ok(Math.abs(1.36 / ref.vanilla('put', put(80, 0.24)) - 2.5) < 0.05);
  });
}

// ---------- Implied volatility ----------

{
  // Volatility found by halving an interval, with the prices of the reference
  const search = (type, price, p) => {
    let [low, high] = [1e-4, 5];
    for (let i = 0; i < 60; i++) {
      const vol = (low + high) / 2;
      if (ref.vanilla(type, { ...p, vol }) < price) low = vol; else high = vol;
    }
    return low;
  };
  const open = ({ type, price, S, K, T, r, q }) => {
    const page = openCalculator('implied-volatility');
    page.set({
      'iv-type': type, 'iv-price': price, 'iv-spot': S, 'iv-strike': K, 'iv-time': T, 'iv-rate': r * 100, 'iv-div': q * 100
    });
    page.run('calculateImpliedVolatility');
    return page;
  };

  for (const [type, price, S, K, T, r, q] of [
    ['call', 3, 100, 105, 0.25, 0.04, 0.01], ['put', 3, 100, 105, 0.25, 0.04, 0.09], ['put', 14, 100, 90, 2, -0.01, 0.03],
    ['call', 45, 100, 60, 1, 0.03, 0], ['call', 0.0193, 1.1, 1.12, 0.5, 0.04, 0.025], ['put', 0.05, 100, 70, 0.1, 0.05, 0]
  ]) {
    const p = { S, K, T, r, q };
    const lowest = Math.max((type === 'call' ? 1 : -1) * (S * Math.exp(-q * T) - K * Math.exp(-r * T)), 0);
    if (price <= lowest) continue;
    const page = open({ type, price, ...p });
    const vol = search(type, price, p);
    check(`Implied volatility, ${type} at ${price} S=${S} K=${K} T=${T} r=${r} q=${q}`, {
      Volatility: [page.read('iv-result'), 100 * vol], Move: [page.read('iv-move'), S * vol * Math.sqrt(T)]
    });
  }

  test('Implied volatility, from the price back to the volatility', () => {
    const { impliedVolatility, blackScholes } = openCalculator('implied-volatility').window.Formulas;
    let checked = 0;
    for (const type of ['call', 'put']) for (const vol of [0.02, 0.1, 0.3, 1, 3]) for (const K of [40, 80, 100, 100.001, 125, 250]) {
      for (const T of [0.01, 0.25, 1, 5]) for (const [r, q] of [[0.05, 0], [0, 0], [-0.01, 0.03]]) {
        const p = { S: 100, K, T, r, q };
        const price = blackScholes({ ...p, vol })[type].price;
        const result = impliedVolatility({ ...p, type, price });
        if (result.vol === null) continue; // no time value left: the price says nothing about volatility
        checked++;
        assert.ok(result.trials.length < 30, `${result.trials.length} attempts for ${type} ${vol} ${JSON.stringify(p)}`);
        assert.ok(Math.abs(blackScholes({ ...p, vol: result.vol })[type].price - price) < 1e-10, `${type} ${vol} ${JSON.stringify(p)}`);
      }
    }
    assert.ok(checked > 400, `only ${checked} cases`);
  });

  test('Implied volatility refuses impossible prices', () => {
    const p = { S: 100, K: 60, T: 0.25, r: 0.04, q: 0.01 };
    for (const [change, message] of [
      [{ type: 'call', price: 40 }, /too low.* more than 40\.3473/], [{ type: 'call', price: 99.8 }, /too high.* less than 99\.7503/],
      [{ type: 'put', price: 59.9 }, /too high.* less than 59\.4030/], [{ type: 'put', price: 45, K: 150 }, /too low.* more than 48\.7572/],
      [{ type: 'call', price: '' }, /greater than zero/], [{ type: 'call', price: 50, T: 0 }, /greater than zero/]
    ]) {
      const page = open({ ...p, ...change });
      assert.equal(page.document.getElementById('message').hidden, false);
      assert.match(page.document.getElementById('message').textContent, message);
      assert.equal(page.document.getElementById('iv-result').textContent, '–');
      assert.equal(page.window.eval('payoffs'), null);
    }
  });

  test('Implied volatility, example, table and answers', () => {
    const page = openCalculator('implied-volatility');
    const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
    const p = { S: 100, K: 105, T: 0.25, r: 0.04, q: 0.01 };
    const vol = search('call', 3, p);
    const price = v => ref.vanilla('call', { ...p, vol: v });
    const vega = ref.greeks(x => ref.vanilla('call', x), { ...p, vol: 0.2 }).Vega;
    const missing = 3 - price(0.2);
    const second = 0.2 + missing / vega / 100;
    assert.equal(page.document.getElementById('iv-result').textContent, `${(100 * vol).toFixed(4)}%`);
    assert.equal(page.document.getElementById('iv-move').textContent, (100 * vol * 0.5).toFixed(4));
    for (const number of [
      `price 0.01 higher, the implied volatility would be ${(100 * search('call', 3.01, p)).toFixed(2)}%`,
      `The model gives ${price(0.2).toFixed(4)}, less than 3`,
      `Vega is ${vega.toFixed(4)}`,
      `${missing.toFixed(4)} / ${vega.toFixed(4)} = ${(missing / vega).toFixed(2)} points`,
      `Second attempt: ${(100 * second).toFixed(2)}%. The model gives ${price(second).toFixed(4)}`,
      `leads to ${(100 * vol).toFixed(2)}%`,
      `= ${(100 * vol * 0.5).toFixed(2)}. You can`,
      `volatility of ${(100 * vol).toFixed(4)}% gives a call price of 3`,
      `at least ${(100 * Math.exp(-0.0025) - 60 * Math.exp(-0.01)).toFixed(2)}`
    ]) assert.ok(text.includes(number), number);
    const rows = [...page.document.querySelectorAll('.iv-table tbody tr')];
    assert.equal(rows.length, 5);
    for (const row of rows) {
      const [cost, shown] = [...row.children].map(cell => cell.textContent);
      assert.equal(shown, `${(100 * search('call', Number(cost), p)).toFixed(2)}%`);
    }
  });

  test('Implied volatility, chart: the model meets the market price at the result', () => {
    const page = open({ type: 'put', price: 6.25, S: 100, K: 95, T: 0.5, r: -0.01, q: 0.02 });
    const [chart] = page.window.eval('payoffs');
    assert.ok(chart.grid.values.includes(chart.mark));
    assert.ok(Math.abs(chart.lines[0].value(chart.mark) - 6.25) < 1e-9);
    for (const x of chart.grid.values) {
      const expected = ref.vanilla('put', { S: 100, K: 95, T: 0.5, r: -0.01, q: 0.02, vol: x / 100 });
      assert.ok(Math.abs(chart.lines[0].value(x) - expected) < 1e-4, `price at ${x}%`);
      assert.equal(chart.lines[1].value(x), 6.25);
    }
  });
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
    page.window.addDividendRow();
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

{
  // The page opens with this example. The reference for the American put is a finite-difference solution.
  const page = openCalculator('american');
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  test('American calculator, example already filled in', () => {
    assert.ok(Math.abs(page.read('aCallPrice') - 10.4506) < 2e-4);
    assert.ok(Math.abs(page.read('aPutPrice') - 6.0904) < 2e-4);
    const before = page.document.getElementById('aPremium').textContent;
    page.run('calculateAmericanOptions');
    assert.equal(page.document.getElementById('aPremium').textContent, before);
  });
  test('American calculator, worked example with two steps', () => {
    const u = Math.exp(0.2 * Math.sqrt(0.5));
    const down = 1 - (1 - 1 / u) / (u - 1 / u);
    const discount = Math.exp(-0.025);
    const low = 100 / discount / u;
    const payoff = 100 - low / discount / u;
    const hold = discount * down * payoff;
    const exercise = 100 - low;
    for (const x of [u, 1 / u, 1 - down]) assert.ok(text.includes(x.toFixed(4)), x);
    for (const x of [low, payoff, hold, exercise, discount * down * Math.max(hold, exercise), discount * down * hold]) {
      assert.ok(text.includes(x.toFixed(2)), x);
    }
  });
}

// ---------- Exotic options ----------

for (const [S, K, Q, r, T, vol] of [[100, 95, 10, 0.05, 0.75, 0.25], [100, 120, 50, 0.02, 2, 0.4], [100, 100, 1, 0, 0.1, 0.15]]) {
  const page = openCalculator('binary');
  page.set({ 'binary-S': S, 'binary-K': K, 'binary-Q': Q, 'binary-r': r * 100, 'binary-T': T, 'binary-vol': vol * 100 });
  page.run('calculateBinaryOption');
  const params = { S, K, Q, r, T, vol };
  const positions = {};
  for (const kind of ['cash', 'asset']) for (const type of ['Call', 'Put']) {
    positions[`${kind} ${type}`] = {
      priceId: `${kind}-${type.toLowerCase()}-price`, prefix: kind + type, params,
      price: p => ref.binary(kind, type.toLowerCase(), p)
    };
  }
  check(`Binary S=${S} K=${K} Q=${Q} r=${r} T=${T} vol=${vol}`, pairs(page, positions));
}

{
  const page = openCalculator('binary');
  const guide = openCalculator('binary.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { S: 100, K: 105, Q: 10, r: 0.04, T: 0.5, vol: 0.25 };
  const cash = (type, change) => ref.binary('cash', type, { ...p, ...change });
  const normal = K => ref.vanilla('call', { S: 100, K, T: 0.5, r: 0.04, vol: 0.25, q: 0 });
  const delta = change => ref.greeks(x => ref.binary('cash', 'call', x), { ...p, ...change }).Delta;
  const discount = Math.exp(-0.02);
  const chance = cash('call') / 10 / discount;

  const positions = {};
  for (const kind of ['cash', 'asset']) for (const type of ['Call', 'Put']) {
    positions[`${kind} ${type}`] = {
      priceId: `${kind}-${type.toLowerCase()}-price`, prefix: kind + type, params: p, price: x => ref.binary(kind, type.toLowerCase(), x)
    };
  }
  check('Binary, example already filled in', pairs(page, positions));

  test('Binary, probability agrees with counting the outcomes', () => {
    let above = 0;
    const steps = 400000;
    for (let i = 0; i < steps; i++) {
      const z = -8 + 16 * (i + 0.5) / steps;
      if (100 * Math.exp((0.04 - 0.25 ** 2 / 2) * 0.5 + 0.25 * Math.sqrt(0.5) * z) > 105) above += Math.exp(-z * z / 2);
    }
    above *= 16 / steps / Math.sqrt(2 * Math.PI);
    assert.ok(page.document.getElementById('binary-note').textContent.includes(`probability of ${(100 * above).toFixed(2)}%`));
  });

  test('Binary does not keep old results when an input is missing', () => {
    const other = openCalculator('binary');
    other.set({ 'binary-Q': '' });
    other.run('calculateBinaryOption');
    assert.equal(other.document.getElementById('message').hidden, false);
    assert.equal(other.document.getElementById('cash-call-price').textContent, '–');
    assert.equal(other.window.eval('payoffs'), null);
  });

  test('Binary, worked example and answers', () => {
    const [call, put] = [cash('call'), cash('put')];
    const asset = ref.binary('asset', 'call', p);
    for (const number of [
      `N(d2) = ${chance.toFixed(4)}`,
      `= ${discount.toFixed(4)} of its amount`,
      `10 × ${discount.toFixed(4)} × ${chance.toFixed(4)} = ${call.toFixed(2)}`,
      `(1 − ${chance.toFixed(4)}) = ${put.toFixed(2)}`,
      `add up to ${(call + put).toFixed(2)}`,
      `${asset.toFixed(2)} − 105 × ${(call / 10).toFixed(4)} = ${normal(105).toFixed(2)}`,
      `enter ${(100 * Math.exp(-0.01)).toFixed(4)}`,
      `falls from ${call.toFixed(2)} to ${(ref.gap('call', { S: 100, x1: 95, x2: 105, T: 0.5, r: 0.04, vol: 0.25, q: 0.02 })
        - ref.vanilla('call', { S: 100, K: 105, T: 0.5, r: 0.04, vol: 0.25, q: 0.02 })).toFixed(2)}`
    ]) assert.ok(text(page).includes(number), number);
  });

  test('Binary guide: payoffs, prices, spreads and deltas', () => {
    const [payoffs, prices, spreads, deltas] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
    for (const [S, ...row] of payoffs) {
      const x = Number(S);
      assert.deepEqual(row.map(Number), [x > 105 ? 10 : 0, x < 105 ? 10 : 0, x > 105 ? x : 0, Math.max(x - 105, 0)]);
    }
    for (const [S, ...row] of prices) assert.deepEqual(row, ['call', 'put'].map(type => cash(type, { S: Number(S) }).toFixed(2)));
    for (const [strikes, number, cost] of spreads) {
      const [low, high] = strikes.split(' and ').map(Number);
      assert.equal(low + high, 210);
      assert.equal(Number(number), 10 / (high - low));
      assert.equal(cost, (number * (normal(low) - normal(high))).toFixed(3));
    }
    const times = [1 / 2, 1 / 12, 1 / 52, 1 / 365];
    deltas.forEach(([, ...row], i) => assert.deepEqual(row, [95, 105, 115].map(S => delta({ S, T: times[i] }).toFixed(2))));
    for (const number of [
      `exact price of ${cash('call').toFixed(3)}`,
      `from ${cash('call', { S: 95 }).toFixed(2)} to ${cash('call', { S: 95, vol: 0.5 }).toFixed(2)}`,
      `from ${cash('call', { S: 115 }).toFixed(2)} to ${cash('call', { S: 115, vol: 0.5 }).toFixed(2)}`,
      `${(100 * 100 / 180).toFixed(1)}% of the time`
    ]) assert.ok(text(guide).includes(number), number);
  });
}

for (const [S, x1, x2, r, q, T, vol] of [
  [100, 95, 95, 0.05, 0.02, 0.75, 0.25], [100, 95, 110, 0.05, 0.02, 0.75, 0.25], [100, 110, 90, 0.03, 0, 1.5, 0.35],
  [100, 95, 110, -0.01, -0.02, 0.75, 0.25]
]) {
  const page = openCalculator('gap-options');
  page.set({ 'gap-S': S, 'gap-x1': x1, 'gap-x2': x2, 'gap-r': r * 100, 'gap-q': q * 100, 'gap-T': T, 'gap-vol': vol * 100 });
  page.run('calculateGapOption');
  const params = { S, x1, x2, r, q, T, vol };
  check(`Gap S=${S} x1=${x1} x2=${x2} r=${r} q=${q} T=${T} vol=${vol}`, pairs(page, {
    Call: { priceId: 'gap-call-price', prefix: 'gapCall', params, price: p => ref.gap('call', p) },
    Put: { priceId: 'gap-put-price', prefix: 'gapPut', params, price: p => ref.gap('put', p) }
  }));
}

{
  const page = openCalculator('gap-options');
  const guide = openCalculator('gap-options.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { S: 100, x1: 100, x2: 110, T: 0.5, r: 0.04, q: 0, vol: 0.25 };
  const normal = (type, K) => ref.vanilla(type, { ...p, K });
  // Price from the definition: average of the discounted payoff over the stock price at expiry
  const average = (type, { S, x1, x2, T, r, q, vol }) => {
    let sum = 0;
    const steps = 200000;
    for (let i = 0; i < steps; i++) {
      const z = -8 + 16 * (i + 0.5) / steps;
      const end = S * Math.exp((r - q - vol * vol / 2) * T + vol * Math.sqrt(T) * z);
      const pays = type === 'call' ? end > x2 : end < x2;
      if (pays) sum += (type === 'call' ? end - x1 : x1 - end) * Math.exp(-z * z / 2);
    }
    return Math.exp(-r * T) * sum * 16 / steps / Math.sqrt(2 * Math.PI);
  };
  check('Gap, example already filled in', pairs(page, {
    Call: { priceId: 'gap-call-price', prefix: 'gapCall', params: p, price: x => ref.gap('call', x) },
    Put: { priceId: 'gap-put-price', prefix: 'gapPut', params: p, price: x => ref.gap('put', x) }
  }));
  check('Gap, example against the average payoff', {
    Call: [page.read('gap-call-price'), average('call', p)], Put: [page.read('gap-put-price'), average('put', p)]
  }, { tolerance: 1e-3 });

  test('Gap, who has to pay between the strikes', () => {
    for (const [x1, x2, expected] of [[100, 110, /between 100.00 and 110.00, .* put has to pay/], [100, 90, /between 90.00 and 100.00, .* call has to pay/], [100, 100, /a normal call and a normal put/]]) {
      const other = openCalculator('gap-options');
      other.set({ 'gap-x1': x1, 'gap-x2': x2 });
      other.run('calculateGapOption');
      assert.match(other.document.getElementById('gap-note').textContent, expected);
    }
  });

  test('Gap does not keep old results when an input is missing', () => {
    const other = openCalculator('gap-options');
    other.set({ 'gap-x2': '' });
    other.run('calculateGapOption');
    assert.equal(other.document.getElementById('message').hidden, false);
    assert.equal(other.document.getElementById('gap-call-price').textContent, '–');
    assert.equal(other.window.eval('payoffs'), null);
  });

  test('Gap, worked example', () => {
    const call = ref.gap('call', p);
    const binary = ref.binary('cash', 'call', { S: 100, K: 110, Q: 10, r: 0.04, T: 0.5, vol: 0.25 });
    for (const number of [
      `Its price is ${normal('call', 110).toFixed(2)}`,
      `N(d2) = ${(binary / 10 * Math.exp(0.02)).toFixed(4)}`,
      `= ${binary.toFixed(2)}`,
      `${normal('call', 110).toFixed(2)} + ${binary.toFixed(2)} = ${call.toFixed(2)}`,
      `strike 100 costs ${normal('call', 100).toFixed(2)}`,
      `costs ${(normal('call', 100) - call).toFixed(2)} less`,
      `worth ${ref.gap('put', p).toFixed(2)}, less than the ${normal('put', 100).toFixed(2)}`
    ]) assert.ok(text(page).includes(number), number);
    assert.ok(text(page).includes('about 123.65'));
    assert.ok(Math.abs(ref.gap('call', { ...p, x1: 123.65 })) < 2e-3);
  });

  test('Gap guide: payoffs, prices by trigger and deltas', () => {
    const value = cell => parseFloat(cell.textContent.replace('−', '-'));
    const [payoffs, prices, deltas] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(value)));
    for (const [S, ...row] of payoffs) {
      assert.deepEqual(row, [S > 110 ? S - 100 : 0, Math.max(S - 100, 0), S < 110 ? 100 - S : 0, Math.max(100 - S, 0)]);
    }
    for (const [x2, ...row] of prices) {
      assert.deepEqual(row, ['call', 'put'].map(type => Number(ref.gap(type, { ...p, x2 }).toFixed(2))));
    }
    const times = [1 / 2, 1 / 12, 1 / 52, 1 / 365];
    deltas.forEach(([, ...row], i) => {
      const expected = [100, 110, 120].map(S => {
        const price = x => ref.gap('call', { ...p, S: x, T: times[i] });
        return Number(((price(S + 0.001) - price(S - 0.001)) / 0.002).toFixed(2));
      });
      assert.deepEqual(row, expected);
    });
  });
}

for (const [S, K, T1, T2, r, vol, q] of [
  [100, 100, 0.5, 1, 0.05, 0.2, 0], [100, 100, 0.5, 1, 0.05, 0.2, 0.03], [100, 115, 0.25, 2, 0.02, 0.35, 0.05]
]) {
  const page = openCalculator('chooser-options');
  page.set({
    'chooser-spot': S, 'chooser-strike': K, 'chooser-T1': T1, 'chooser-T2': T2, 'chooser-rate': r * 100,
    'chooser-vol': vol * 100, 'chooser-div': q * 100
  });
  page.run('calculateChooserOption');
  const params = { S, K, T1, T2, r, vol, q };
  const outputs = pairs(page, { Long: { priceId: 'chooser-price', prefix: 'chooser', params, price: ref.chooser } }, { times: ['T1', 'T2'] });
  for (const g of GREEKS) outputs[`Short ${g}`] = [page.read(`chooserShort${g}`), -outputs[`Long ${g}`][1]];
  check(`Chooser S=${S} K=${K} T1=${T1} T2=${T2} r=${r} vol=${vol} q=${q}`, outputs, {
    // the page moves the spot price by 1%, which rounds the Greeks slightly
    tolerance: { Price: 2e-4, Theta: 2e-3, other: 1e-3 }
  });
}

{
  const page = openCalculator('chooser-options');
  const guide = openCalculator('chooser-options.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { S: 100, K: 100, T1: 0.25, T2: 1, r: 0.04, vol: 0.25, q: 0 };
  const normal = (type, change) => ref.vanilla(type, { S: 100, K: 100, T: 1, r: 0.04, vol: 0.25, q: 0, ...change });
  const straddle = normal('call') + normal('put');
  // Stock price where the call and the put are worth the same on the choice date, found by bisection
  const turningPoint = ({ K, T1, T2, r, vol, q }) => {
    let [low, high] = [K / 10, K * 10];
    for (let i = 0; i < 80; i++) {
      const S = (low + high) / 2;
      const o = { S, K, T: T2 - T1, r, vol, q };
      if (ref.vanilla('call', o) > ref.vanilla('put', o)) high = S; else low = S;
    }
    return low;
  };

  check('Chooser, example already filled in', pairs(page, { Long: { priceId: 'chooser-price', prefix: 'chooser', params: p, price: ref.chooser } },
    { times: ['T1', 'T2'] }), { tolerance: { Price: 2e-4, Theta: 2e-3, other: 1e-3 } });
  check('Chooser, example against its definition and the straddle', {
    Price: [page.read('chooser-price'), ref.chooserByIntegration(p)], Straddle: [page.read('chooser-straddle'), straddle]
  });

  test('Chooser, price where the choice changes', () => {
    for (const change of [{}, { r: 0.01, q: 0.05 }, { r: -0.01, T1: 0.6 }]) {
      const o = { ...p, ...change };
      const other = openCalculator('chooser-options');
      other.set({ 'chooser-T1': o.T1, 'chooser-rate': o.r * 100, 'chooser-div': o.q * 100 });
      other.run('calculateChooserOption');
      assert.ok(other.document.getElementById('chooser-note').textContent.includes(`above ${turningPoint(o).toFixed(2)} and`));
    }
  });

  test('Chooser does not keep old results when an input is missing or the dates are not in order', () => {
    for (const [wrong, message] of [[{ 'chooser-spot': '' }, /greater than zero/], [{ 'chooser-T1': 1 }, /earlier than the maturity/]]) {
      const other = openCalculator('chooser-options');
      other.set(wrong);
      other.run('calculateChooserOption');
      assert.equal(other.document.getElementById('message').hidden, false);
      assert.match(other.document.getElementById('message').textContent, message);
      assert.equal(other.document.getElementById('chooser-price').textContent, '–');
      assert.equal(other.window.eval('payoffs'), null);
    }
  });

  test('Chooser, worked example', () => {
    const K = turningPoint(p);
    const price = ref.chooserByIntegration(p);
    const [call, put] = [normal('call'), normal('put', { K, T: 0.25 })];
    for (const number of [
      `one year to expiry is worth ${call.toFixed(2)}`,
      `= ${K.toFixed(2)}. Put until`,
      `three months to expiry is worth ${put.toFixed(2)}`,
      `${call.toFixed(2)} + ${put.toFixed(2)} = ${price.toFixed(2)}`,
      `maturity costs ${straddle.toFixed(2)}`,
      `saves ${(straddle - price).toFixed(2)}`,
      `below ${(100 - price).toFixed(2)} if`,
      `above ${(100 + price).toFixed(2)} if`
    ]) assert.ok(text(page).replace(/\.(?=[A-Z])/g, '. ').includes(number), number);
  });

  test('Chooser guide: choices, prices by choice date and deltas', () => {
    const [choices, prices] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
    for (const [S, call, put, choice] of choices) {
      const values = ['call', 'put'].map(type => normal(type, { S: choice === 'Equal' ? turningPoint(p) : Number(S), T: 0.75 }).toFixed(2));
      if (choice === 'Equal') assert.equal(S, turningPoint(p).toFixed(2));
      assert.deepEqual([call, put], values);
      assert.equal(choice, values[0] === values[1] ? 'Equal' : Number(call) > Number(put) ? 'Call' : 'Put');
    }
    for (const [months, price] of prices) {
      const T1 = parseInt(months) / 12;
      const expected = T1 === 0 ? Math.max(normal('call'), normal('put')) : T1 === 1 ? straddle : ref.chooserByIntegration({ ...p, T1 });
      assert.equal(price, expected.toFixed(2), months);
    }
    const [low, middle, high] = [90, 100, 110].map(S =>
      ((ref.chooser({ ...p, S: S + 0.01 }) - ref.chooser({ ...p, S: S - 0.01 })) / 0.02).toFixed(2).replace('-', '−'));
    assert.ok(text(guide).includes(`delta today is ${low} with the stock at 90, ${middle} at 100 and ${high} at 110`));
  });
}

for (const [S, alpha, T1, T2, r, vol, q] of [
  [100, 1, 0.5, 1, 0.05, 0.2, 0], [60, 1.1, 0.25, 1, 0.08, 0.3, 0.04], [100, 0.8, 2, 3, 0.02, 0.35, 0.06]
]) {
  const page = openCalculator('forward-start-options');
  page.set({ fsS: S, fsX: alpha * 100, fsStart: T1, fsTime: T2, fsRate: r * 100, fsVol: vol * 100, fsDiv: q * 100 });
  page.run('calculateForwardStartOptions');
  check(`Forward start S=${S} strike=${alpha * 100}% T1=${T1} T2=${T2} r=${r} vol=${vol} q=${q}`,
    pairs(page, callPut(ref.forwardStart, { S, alpha, T1, T2, r, vol, q }, (t, x) => `fs${t}${x}`), { times: ['T1', 'T2'] }));
}

{
  const page = openCalculator('forward-start-options');
  const guide = openCalculator('forward-start-options.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { S: 100, alpha: 1, T1: 0.5, T2: 1.5, r: 0.04, vol: 0.25, q: 0.02 };
  const normal = (type, change) => ref.vanilla(type, { S: 100, K: 100, T: 1, r: 0.04, vol: 0.25, q: 0.02, ...change });

  check('Forward start, example already filled in',
    pairs(page, callPut(ref.forwardStart, p, (t, x) => `fs${t}${x}`), { times: ['T1', 'T2'] }));

  test('Forward start, price of the same option starting today', () => {
    const note = open => open.document.getElementById('fs-note').textContent;
    const expected = o => ['call', 'put'].map(type => ref.vanilla(type, { S: o.S, K: o.alpha * o.S, T: o.T2 - o.T1, r: o.r, vol: o.vol, q: o.q }).toFixed(4));
    const [call, put] = expected(p);
    assert.ok(note(page).includes(`call would cost ${call} and the put ${put}`), note(page));
    const other = openCalculator('forward-start-options');
    other.set({ fsS: 60, fsX: 110, fsStart: 0.25, fsTime: 1 });
    other.run('calculateForwardStartOptions');
    const [call2, put2] = expected({ ...p, S: 60, alpha: 1.1, T1: 0.25, T2: 1 });
    assert.ok(note(other).includes(`call would cost ${call2} and the put ${put2}`), note(other));
  });

  test('Forward start does not keep old results when an input is missing or the dates are not in order', () => {
    for (const [wrong, message] of [[{ fsS: '' }, /greater than zero/], [{ fsTime: 0.5 }, /later than the option start/]]) {
      const other = openCalculator('forward-start-options');
      other.set(wrong);
      other.run('calculateForwardStartOptions');
      assert.equal(other.document.getElementById('message').hidden, false);
      assert.match(other.document.getElementById('message').textContent, message);
      assert.equal(other.document.getElementById('fsCallPrice').textContent, '–');
      assert.equal(other.window.eval('payoffs'), null);
    }
  });

  test('Forward start, worked example and answers', () => {
    const call = normal('call');
    for (const number of [
      `one year to expiry is worth ${call.toFixed(4)}`,
      `= ${Math.exp(-0.01).toFixed(4)}`,
      `${call.toFixed(4)} × ${Math.exp(-0.01).toFixed(4)} = ${ref.forwardStart('call', p).toFixed(2)}`,
      `one year and a half, costs ${normal('call', { T: 1.5 }).toFixed(2)}`,
      `strike is 125 and the call is worth ${normal('call', { S: 125, K: 125 }).toFixed(2)}`,
      `strike is 80 and the call is worth ${normal('call', { S: 80, K: 80 }).toFixed(2)}`,
      `this is ${call.toFixed(2)}% of the stock price`,
      `= ${(100 * Math.sqrt(0.25 ** 2 * 1.5 - 0.2 ** 2 * 0.5)).toFixed(2)}%`
    ]) assert.ok(text(page).includes(number), number);
  });

  test('Forward start guide: strikes, Greeks and series of options', () => {
    const [strikes, sensitivities, series] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent.replace('−', '-'))));
    for (const [S, strike, call, share] of strikes) {
      const value = normal('call', { S: Number(S), K: Number(S) });
      assert.deepEqual([strike, call, share], [S, value.toFixed(2), `${(100 * value / S).toFixed(2)}%`]);
    }
    const forward = ref.greeks(x => ref.forwardStart('call', x), p, { times: ['T1', 'T2'] });
    const vanilla = ref.greeks(x => ref.vanilla('call', x), { S: 100, K: 100, T: 1.5, r: 0.04, vol: 0.25, q: 0.02 });
    assert.equal(sensitivities.length, 5);
    for (const [name, a, b] of sensitivities) {
      assert.ok(Math.abs(a - forward[name]) < 6e-5 && Math.abs(b - vanilla[name]) < 6e-5, name);
    }
    const prices = [0, 0.25, 0.5, 0.75].map(T1 => T1 ? ref.forwardStart('call', { ...p, T1, T2: T1 + 0.25 }) : normal('call', { T: 0.25 }));
    const total = prices.reduce((sum, x) => sum + x);
    assert.deepEqual(series.map(row => row[1]), [...prices, total].map(x => x.toFixed(2)));
    assert.ok(text(guide).includes(`single call for the whole year costs ${normal('call').toFixed(2)}`));
  });
}

test('Forward start, textbook value 4.4064 (S=60, strike 110%, T1=0.25, T2=1, r=8%, vol=30%, q=4%)', () => {
  const p = { S: 60, alpha: 1.1, T1: 0.25, T2: 1, r: 0.08, vol: 0.3, q: 0.04 };
  assert.ok(Math.abs(ref.forwardStart('call', p) - 4.4064) < 1e-4);
});

// ---------- Futures, swaps and credit ----------

{
  const page = openCalculator('futures');
  page.set({ 'future-spot': 100, 'future-rate': 5, 'future-time': 0.75, 'future-carry': 2 });
  page.run('calculateFuture');
  check('Futures S=100 r=5% q=2% T=0.75', { Price: [page.read('future-price'), 100 * Math.exp(0.03 * 0.75)] });
}

{
  const page = openCalculator('futures');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  // The fair price as the cost of a loan that buys the asset, compounded in many small steps
  const steps = 1e6;
  const fair = ({ S = 100, r = 0.05, q = 0.02, T = 1 }) => S * ((1 + r * T / steps) / (1 + q * T / steps)) ** steps;
  check('Futures, example already filled in', { Price: [page.read('future-price'), fair({})] });

  test('Futures, difference from the spot price', () => {
    const other = openCalculator('futures');
    for (const [rate, expected] of [[5, '3.0455 above the spot price'], [2, 'Equal to the spot price'], [-1, '2.9554 below the spot price']]) {
      other.set({ 'future-rate': rate });
      other.run('calculateFuture');
      assert.equal(other.document.getElementById('future-basis').textContent, expected);
    }
  });

  test('Futures does not keep old results when an input is missing or too large', () => {
    for (const wrong of [{ 'future-spot': '' }, { 'future-time': 0 }, { 'future-rate': 1e6 }]) {
      const other = openCalculator('futures');
      other.set(wrong);
      other.run('calculateFuture');
      assert.equal(other.document.getElementById('message').hidden, false);
      assert.equal(other.document.getElementById('future-price').textContent, '–');
      assert.equal(other.window.eval('payoffs'), null);
    }
  });

  test('Futures, worked example and answers', () => {
    const units = 1 / fair({ S: 1, r: 0.02, q: 0 });
    const loan = fair({ S: 100 * units, q: 0 });
    const dividend = 2 / fair({ S: 1, q: 0, T: 0.5 });
    for (const number of [
      `Borrow ${(100 * units).toFixed(2)} and buy ${units.toFixed(4)} units`,
      `e0.05 = ${loan.toFixed(2)}`,
      `105 − ${loan.toFixed(2)} = ${(105 - loan).toFixed(2)}`,
      `${loan.toFixed(2)} − 101 = ${(loan - 101).toFixed(2)}`,
      `enter ${(100 - dividend).toFixed(4)} as the spot price`,
      `for one year is ${fair({ S: 100 - dividend, q: 0 }).toFixed(4)}`,
      `becomes ${(100 * Math.log(1.05)).toFixed(3)}%`
    ]) assert.ok(text(page).includes(number), number);
  });

  test('Futures vs forwards guide: the daily settlement adds up', () => {
    const guide = openCalculator('futures.html');
    const value = cell => parseFloat(cell.textContent.replace('−', '-').replace(',', ''));
    const rows = [...guide.document.querySelectorAll('.numbers tbody tr')].map(row => [...row.querySelectorAll('td')].map(value));
    let [price, , , account] = rows[0];
    let [gains, paid] = [0, rows[0][2]];
    assert.equal(account, paid);
    for (const [newPrice, gain, payment, newAccount] of rows.slice(1)) {
      assert.equal(gain, Math.round((newPrice - price) * 1000));
      const before = account + gain;
      assert.equal(payment, before < 4000 ? 5000 - before : 0);
      assert.equal(newAccount, before + payment);
      [price, account] = [newPrice, newAccount];
      gains += gain;
      paid += payment;
    }
    assert.equal(gains, 1000);
    assert.equal(account - paid, gains);
    assert.ok(text(guide).includes(`paid in ${paid.toLocaleString('en')} and the account holds ${account.toLocaleString('en')}`));
    assert.ok(text(guide).includes(`= ${fair({}).toFixed(2)} for both contracts`));
  });
}

for (const frequency of [1, 2, 4]) {
  const page = openCalculator('swap');
  const curve = [[1, 0.03], [3, 0.04], [5, 0.045]];
  while (page.document.querySelectorAll('.variable-rate-row').length < curve.length) page.window.addRateRow();
  page.document.querySelectorAll('.variable-rate-row').forEach((row, i) => {
    row.querySelector('.variable-rate-time').value = String(curve[i][0]);
    row.querySelector('.variable-rate').value = String(curve[i][1] * 100);
  });
  page.set({ notional: 1000000, maturity: 5, frequency });
  page.run('calculateSwap');
  check(`Swap 5 years, ${frequency} payments a year`,
    { Rate: [page.read('fixed-rate'), 100 * ref.swapRate({ maturity: 5, frequency, curve })] });
}

for (const compounding of ['continuous', 'discrete']) {
  const page = openCalculator('swaption');
  page.set({
    'swaption-L': 100, 'swaption-Sk': 6.2, 'swaption-vol': 20, 'swaption-T': 5, 'swaption-n': 3, 'swaption-m': 2,
    'swaption-compounding': compounding, 'swaption-rate': 6
  });
  page.run('calculateSwaption');
  const value = type => ref.swaption(type, {
    notional: 100, strike: 0.062, vol: 0.2, T: 5, length: 3, frequency: 2, rate: 0.06, continuous: compounding === 'continuous'
  });
  check(`Swaption, ${compounding} rate`, {
    Payer: [page.read('swaption-payer'), value('payer')], Receiver: [page.read('swaption-receiver'), value('receiver')]
  });
  // published textbook value of the payer swaption with a flat 6% continuous curve
  if (compounding === 'continuous') {
    test('Swaption, textbook value 2.07', () => assert.equal(page.read('swaption-payer').toFixed(2), '2.07'));
  }
}

{
  const page = openCalculator('swaption');
  const guide = openCalculator('swaption.html');
  const text = open => open.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const p = { notional: 1e6, strike: 0.045, vol: 0.25, T: 1, length: 5, frequency: 1, rate: 0.04, continuous: false };
  const value = (type, change) => ref.swaption(type, { ...p, ...change });
  const annuity = [2, 3, 4, 5, 6].reduce((sum, t) => sum + 1.04 ** -t, 0);
  const whole = x => Math.round(x).toLocaleString('en-US');
  const both = change => ['payer', 'receiver'].map(type => whole(value(type, change)));

  check('Swaption, example already filled in', {
    Payer: [page.read('swaption-payer'), value('payer')], Receiver: [page.read('swaption-receiver'), value('receiver')]
  }, { tolerance: 0.011 });

  test('Swaption, average gain over all the rates at expiry', () => {
    let sum = 0;
    const steps = 200000;
    for (let i = 0; i < steps; i++) {
      const z = -8 + 16 * (i + 0.5) / steps;
      sum += Math.max(0.04 * Math.exp(0.25 * z - 0.25 ** 2 / 2) - 0.045, 0) * Math.exp(-z * z / 2);
    }
    const payer = 1e6 * annuity * sum * 16 / steps / Math.sqrt(2 * Math.PI);
    assert.ok(Math.abs(page.read('swaption-payer') - payer) < 0.02, `page ${page.read('swaption-payer')}, average ${payer}`);
  });

  test('Swaption, worked example and answers', () => {
    const d1 = (Math.log(0.04 / 0.045) + 0.25 ** 2 / 2) / 0.25;
    const n = (x, digits = 4) => x.toFixed(digits).replace('-', '−');
    const [payer, receiver] = both({});
    for (const number of [
      `for these dates is ${n(annuity)}`,
      `d1 = ${n(d1)} and d2 = ${n(d1 - 0.25)}`,
      `N(d1) = ${n(ref.N(d1), 6)} and N(d2) = ${n(ref.N(d1 - 0.25), 6)}`,
      `× (0.04 × ${n(ref.N(d1), 6)} − 0.045 × ${n(ref.N(d1 - 0.25), 6)}) = ${payer}`,
      `(0.04 − 0.045) = −${whole(1e6 * annuity * 0.005)}`,
      `${payer} − ${receiver} = −${whole(1e6 * annuity * 0.005)}`,
      `both are worth about ${whole(value('payer', { strike: 0.04 }))}`
    ]) assert.ok(text(page).includes(number), number);
    assert.ok(Math.abs((1 / 1.04 - 1.04 ** -6) / annuity - 0.04) < 1e-12);
    assert.ok(page.document.getElementById('swaption-note').textContent
      .includes(`payer costs ${(value('payer') / 1e4).toFixed(2)}% of the principal and the receiver ${(value('receiver') / 1e4).toFixed(2)}%`));
  });

  test('Swaption does not show results when an input is wrong', () => {
    for (const [wrong, message] of [
      [{ 'swaption-L': '' }, /greater than zero/], [{ 'swaption-rate': '' }, /rate of the yield curve/],
      [{ 'swaption-rate': -1 }, /positive/], [{ 'swaption-rate': 0 }, /positive/], [{ 'swaption-n': 1.3 }, /whole number of payment periods/]
    ]) {
      const other = openCalculator('swaption');
      other.set(wrong);
      other.run('calculateSwaption');
      assert.equal(other.document.getElementById('message').hidden, false);
      assert.match(other.document.getElementById('message').textContent, message);
      assert.equal(other.document.getElementById('swaption-payer').textContent, '–');
    }
  });

  test('Swaption guide: cost of the loan and prices', () => {
    const [loan, strikes, rates] = [...guide.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
    const yearly = 100 * value('payer') / 1e6 / annuity;
    for (const [rate, without, use, total] of loan) {
      const x = parseFloat(rate);
      assert.deepEqual([without, use, total], [`${x.toFixed(2)}%`, x > 4.5 ? 'Yes' : 'No', `${(Math.min(x, 4.5) + yearly).toFixed(2)}%`]);
    }
    for (const [strike, ...row] of strikes) assert.deepEqual(row, both({ strike: parseFloat(strike) / 100 }));
    for (const [vol, ...row] of rates) assert.deepEqual(row, both({ vol: parseFloat(vol) / 100 }));
    for (const number of [`costs ${whole(value('payer'))}`, `about ${yearly.toFixed(2)}% a year`]) assert.ok(text(guide).includes(number), number);
  });
}

for (const [compounding, frequency, survival] of [
  ['continuous', 1, t => Math.exp(-0.02 * t)],
  ['continuous', 4, t => Math.exp(-0.02 * t)],
  ['discrete', 1, t => 0.98 ** t],
  ['discrete', 4, t => 0.98 ** t]
]) {
  const page = openCalculator('cds');
  page.set({
    'cds-notional': 1000000, 'cds-rfr': 5, 'cds-recovery': 40, 'cds-maturity': 5, 'cds-interval': frequency,
    'cds-compounding': compounding, 'cds-flat-dp': 2
  });
  page.run('calculateCDS');
  const spread = ref.cdsSpread({ r: 0.05, recovery: 0.4, maturity: 5, frequency, survival });
  check(`CDS flat 2% a year, ${compounding}, ${frequency} payments a year`,
    { Spread: [page.read('cds-spread'), spread] }, { tolerance: 5.1e-5 });
}

test('CDS, textbook spread 0.0124 (2% a year, r=5%, recovery 40%, 5 years)', () => {
  const spread = ref.cdsSpread({ r: 0.05, recovery: 0.4, maturity: 5, frequency: 1, survival: t => 0.98 ** t });
  assert.equal(spread.toFixed(4), '0.0124');
});

for (const frequency of [1, 4]) {
  // Each yearly probability is conditional on no earlier default, whatever the payment frequency
  const yearly = [0.02, 0.05, 0.1];
  const page = openCalculator('cds');
  page.set({ 'cds-notional': 1000000, 'cds-rfr': 5, 'cds-recovery': 40, 'cds-maturity': 4, 'cds-interval': frequency, 'cds-compounding': 'discrete' });
  page.window.toggleCDSMode();
  while (page.document.querySelectorAll('#cds-pd-table tbody tr').length < 3) page.window.addRow('cds-pd-table');
  page.document.querySelectorAll('#cds-pd-table tbody tr').forEach((row, i) => {
    row.querySelector('.cds-pd-T').value = String(i + 1);
    row.querySelector('.cds-pd-value').value = String(yearly[i] * 100);
  });
  page.run('calculateCDS');
  const survival = t => 0.98 ** Math.min(t, 1) * 0.95 ** Math.min(Math.max(t - 1, 0), 1) * 0.9 ** Math.max(t - 2, 0);
  check(`CDS with probabilities by year, ${frequency} payments a year`, {
    Spread: [page.read('cds-spread'), ref.cdsSpread({ r: 0.05, recovery: 0.4, maturity: 4, frequency, survival })]
  }, { tolerance: 5.1e-5 });
}

{
  const curve = [[1, 0.03], [5, 0.04], [10, 0.05]];
  const page = openCalculator('swaption');
  page.document.getElementById('flat-yield-curve').style.display = 'none';
  while (page.document.querySelectorAll('#customRatesContainer .variable-rate-row').length < 3) page.window.addRateRow();
  page.document.querySelectorAll('#customRatesContainer .variable-rate-row').forEach((row, i) => {
    row.querySelector('.variable-rate-time').value = String(curve[i][0]);
    row.querySelector('.variable-rate').value = String(curve[i][1] * 100);
  });
  page.set({
    'swaption-L': 100, 'swaption-Sk': 5, 'swaption-vol': 25, 'swaption-T': 2, 'swaption-n': 5, 'swaption-m': 2,
    'swaption-compounding': 'continuous'
  });
  page.run('calculateSwaption');
  check('Swaption with a custom curve', { Price: [page.read('swaption-payer'), ref.swaption('payer', {
    notional: 100, strike: 0.05, vol: 0.25, T: 2, length: 5, frequency: 2, curve, continuous: true
  })] });
}

// ---------- Payoff charts ----------
// Profit of the long position at expiry, from the definition of each contract and the price shown on the page.

const callProfit = (x, K, premium) => (x > K ? x - K : 0) - premium;
const putProfit = (x, K, premium) => (x < K ? K - x : 0) - premium;

for (const [name, run, fields, prices, profits] of [
  ['theory', 'calculatePrices', ['spot', 'strike', 'time', 'rate', 'vol', 'div'], ['callPrice', 'putPrice'], [callProfit, putProfit]],
  ['index-options', 'calculateIndexOptions', ['iSpot', 'iStrike', 'iTime', 'iRate', 'iVol', 'iDiv'], ['iCallPrice', 'iPutPrice'], [callProfit, putProfit]],
  ['currency', 'calculateCurrencyPrices', ['cSpot', 'cStrike', 'cTime', 'cRate', 'cVol', 'fcRate'], ['cCallPrice', 'cPutPrice'], [callProfit, putProfit]],
  ['futures-options', 'calculateFuturesOptions', ['foSpot', 'foStrike', 'foTime', 'foRate', 'foVol', 'foDiv'], ['foCallPrice', 'foPutPrice'], [callProfit, putProfit]],
  ['discrete-div', 'calculateDiscreteDividendOptions', ['dSpot', 'dStrike', 'dTime', 'dRate', 'dVol'], ['dCallPrice', 'dPutPrice'], [callProfit, putProfit]],
  ['american', 'calculateAmericanOptions', ['aSpot', 'aStrike', 'aTime', 'aRate', 'aVol'], ['aCallPrice', 'aPutPrice'], [callProfit, putProfit]],
  ['straddle', 'calculateStraddle', ['straddle-spot', 'straddle-strike', 'straddle-time', 'straddle-rate', 'straddle-vol'], ['straddle-long-price'],
    [(x, K, premium) => Math.abs(x - K) - premium]],
  // both charts store the profit of the buyer: the second one is drawn with the opposite sign
  ['futures', 'calculateFuture', ['future-spot', null, 'future-time', 'future-rate', null, 'future-carry'], ['future-price', 'future-price'],
    [(x, K, price) => x - price, (x, K, price) => x - price]]
]) {
  test(`${name}: payoff charts`, () => {
    const page = openCalculator(name);
    page.set(Object.fromEntries(fields.map((id, i) => [id, [100, 93, 0.75, 5, 25, 2][i]]).filter(([id]) => id)));
    page.run(run);
    const charts = page.window.eval('payoffs');
    assert.equal(charts.length, profits.length);
    charts.forEach((chart, i) => {
      const price = page.read(prices[i]);
      assert.ok(chart.grid.values.includes(chart.mark), 'the dashed line is a point of the chart');
      for (const x of chart.grid.values) assert.ok(Math.abs(chart.payoff(x) - profits[i](x, 93, price)) < 1e-4, `payoff at ${x}`);
    });
  });
}

{
  const calculate = (name, run, values) => {
    const page = openCalculator(name);
    page.set(values);
    page.run(run);
    return { page, charts: page.window.eval('payoffs') };
  };
  const compare = (chart, line, expected, tolerance = 1e-4) => {
    for (const x of chart.grid.values) assert.ok(Math.abs(line(x) - expected(x)) < tolerance, `${chart.title} at ${x}`);
  };

  test('binary: payoff charts, with the jump on the strike', () => {
    const { page, charts } = calculate('binary', 'calculateBinaryOption',
      { 'binary-S': 100, 'binary-K': 93, 'binary-Q': 10, 'binary-r': 5, 'binary-T': 0.75, 'binary-vol': 25 });
    const premium = id => page.read(`${id}-price`);
    [x => (x < 93 ? 0 : 10) - premium('cash-call'), x => (x > 93 ? 0 : 10) - premium('cash-put'),
      x => (x < 93 ? 0 : x) - premium('asset-call'), x => (x > 93 ? 0 : x) - premium('asset-put')]
      .forEach((expected, i) => compare(charts[i], charts[i].payoff, expected));
    for (const x of [93 * (1 - 1e-6), 93, 93 * (1 + 1e-6)]) assert.ok(charts[0].grid.values.includes(x));
  });

  test('gap-options: payoff charts, with the jump on the trigger strike', () => {
    const { page, charts } = calculate('gap-options', 'calculateGapOption',
      { 'gap-S': 100, 'gap-x1': 93, 'gap-x2': 105, 'gap-r': 5, 'gap-q': 2, 'gap-T': 0.75, 'gap-vol': 25 });
    compare(charts[0], charts[0].payoff, x => (x > 105 ? x - 93 : 0) - page.read('gap-call-price'));
    compare(charts[1], charts[1].payoff, x => (x < 105 ? 93 - x : 0) - page.read('gap-put-price'));
    for (const x of [93, 105 * (1 - 1e-6), 105, 105 * (1 + 1e-6)]) assert.ok(charts[0].grid.values.includes(x));
  });

  test('chooser-options: chart of the value today', () => {
    const { charts } = calculate('chooser-options', 'calculateChooserOption', {
      'chooser-spot': 100, 'chooser-strike': 93, 'chooser-T1': 0.5, 'chooser-T2': 1, 'chooser-rate': 5, 'chooser-vol': 25, 'chooser-div': 2
    });
    compare(charts[0], charts[0].payoff, S => ref.chooser({ S, K: 93, T1: 0.5, T2: 1, r: 0.05, vol: 0.25, q: 0.02 }), 5e-4);
  });

  test('forward-start-options: chart of the price by strike', () => {
    const { charts: [chart] } = calculate('forward-start-options', 'calculateForwardStartOptions',
      { fsS: 100, fsX: 93, fsStart: 0.5, fsTime: 1, fsRate: 5, fsVol: 25, fsDiv: 2 });
    ['call', 'put'].forEach((type, i) => compare(chart, chart.lines[i].value,
      x => ref.forwardStart(type, { S: 100, alpha: x / 100, T1: 0.5, T2: 1, r: 0.05, vol: 0.25, q: 0.02 }), 5e-4));
  });
}

// ---------- Inputs the calculators must refuse ----------

const EXAMPLE = { S: 100, K: 95, T: 1, r: 5, vol: 20 };
const fill = (prefix, p = EXAMPLE) => Object.fromEntries(Object.entries({ Spot: p.S, Strike: p.K, Time: p.T, Rate: p.r, Vol: p.vol })
  .map(([name, value]) => [prefix + (prefix.endsWith('-') ? name.toLowerCase() : name), value]));
const CDS = { 'cds-rfr': 5, 'cds-recovery': 40, 'cds-maturity': 5, 'cds-interval': 1, 'cds-flat-dp': 2 };

// The page explains the problem, without a message box, and the results of the calculation before disappear
for (const [name, run, good, wrong, message] of [
  ['index-options', 'calculateIndexOptions', fill('i'), { iVol: '' }, /volatility greater than zero/],
  ['futures-options', 'calculateFuturesOptions', fill('fo'), { foSpot: -1 }, /spot price/],
  ['discrete-div', 'calculateDiscreteDividendOptions', fill('d'), { dTime: 0 }, /maturity/],
  ['straddle', 'calculateStraddle', fill('straddle-'), { 'straddle-strike': '' }, /strike/],
  ['swap', 'calculateSwap', { maturity: 3, frequency: 2 }, { maturity: 1.3 }, /whole number of payment periods/],
  ['swap', 'calculateSwap', { maturity: 3, frequency: 2 }, { maturity: '' }, /maturity greater than zero/],
  ['cds', 'calculateCDS', CDS, { 'cds-recovery': 100 }, /recovery rate/],
  ['cds', 'calculateCDS', CDS, { 'cds-flat-dp': '' }, /default probabilities/]
]) {
  test(`${name} refuses ${JSON.stringify(wrong)}`, () => {
    const page = openCalculator(name);
    const box = page.document.getElementById('message');
    const prices = () => [...page.document.querySelectorAll('.results .price')].map(el => el.textContent);
    page.set(good);
    if (name === 'swap') {
      page.document.querySelector('.variable-rate-time').value = '1';
      page.document.querySelector('.variable-rate').value = '4';
    }
    page.run(run);
    assert.equal(box.hidden, true);
    assert.ok(prices().every(text => parseFloat(text) !== 0 && /\d/.test(text)), prices().join());
    page.set(wrong);
    page.run(run);
    assert.equal(box.hidden, false);
    assert.match(box.textContent, message);
    assert.ok([...page.document.querySelectorAll('.calculator .price')].every(el => el.textContent === '–'));
    assert.ok([...page.document.querySelectorAll('.calculations .empty-note')].length > 0);
    if (['straddle', 'index-options', 'futures-options', 'discrete-div'].includes(name)) assert.equal(page.window.eval('payoffs'), null);
    page.set(good);
    page.run(run);
    assert.equal(box.hidden, true);
  });
}

test('CDS, the last row of the probabilities is emptied, not removed', () => {
  const page = openCalculator('cds');
  const rows = () => page.document.querySelectorAll('#cds-pd-table tbody tr');
  page.window.addRow('cds-pd-table');
  rows().forEach(row => row.querySelectorAll('input').forEach(input => { input.value = '1'; }));
  page.window.removeRow(rows()[0].querySelector('button'));
  assert.equal(rows().length, 1);
  page.window.removeRow(rows()[0].querySelector('button'));
  assert.equal(rows().length, 1);
  assert.deepEqual([...rows()[0].querySelectorAll('input')].map(input => input.value), ['', '']);
});

// The straddle with a rate of zero or below, which the other calculators already accept
for (const rate of [0, -1]) {
  const page = openCalculator('straddle');
  page.set(fill('straddle-', { ...EXAMPLE, r: rate }));
  page.run('calculateStraddle');
  const params = { S: 100, K: 95, T: 1, r: rate / 100, vol: 0.2, q: 0 };
  const price = p => ref.vanilla('call', p) + ref.vanilla('put', p);
  check(`Straddle with a rate of ${rate}%`, pairs(page, {
    Long: { priceId: 'straddle-long-price', prefix: 'straddleLong', params, price },
    Short: { priceId: 'straddle-short-price', prefix: 'straddleShort', params, price: p => -price(p) }
  }));
}

{
  // The straddle page opens with this example, and its text explains it
  const page = openCalculator('straddle');
  const p = { S: 100, K: 100, T: 0.25, r: 0.04, vol: 0.3, q: 0 };
  const price = changes => ref.straddle({ ...p, ...changes });
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const two = x => x.toFixed(2).replace('-', '−');
  const premium = price();
  const example = open => pairs(open, {
    Long: { priceId: 'straddle-long-price', prefix: 'straddleLong', params: p, price: ref.straddle },
    Short: { priceId: 'straddle-short-price', prefix: 'straddleShort', params: p, price: x => -ref.straddle(x) }
  });
  check('Straddle, example already filled in', example(page));
  test('Straddle, the static values are those of the calculation', () => {
    const shown = () => ['.calculator .price', '#straddle-note'].flatMap(s => [...page.document.querySelectorAll(s)]).map(el => el.textContent);
    const before = shown();
    page.run('calculateStraddle');
    assert.deepEqual(shown(), before);
    assert.doesNotMatch(page.document.getElementById('straddleCalculationsContent').textContent, /−-|--/); // no double minus signs
  });

  test('Straddle, worked example and answers', () => {
    // probability of ending outside the breakevens, from the distribution of the price at expiry
    const above = x => ref.N((Math.log(p.S / x) + (p.r - p.vol ** 2 / 2) * p.T) / (p.vol * Math.sqrt(p.T)));
    const call = ref.vanilla('call', p);
    const put = ref.vanilla('put', p);
    const theta = ref.greeks(ref.straddle, p).Theta;
    for (const phrase of [
      `The call costs ${two(call)} and the put ${two(put)}`, `${two(call)} + ${two(put)} = ${two(premium)}`,
      `100 − ${two(premium)} = ${two(100 - premium)} and 100 + ${two(premium)} = ${two(100 + premium)}`,
      `20 − ${two(premium)} = ${two(20 - premium)}`, `5 − ${two(premium)} = ${two(5 - premium)}`,
      `probability of ${(100 * (above(100 + premium) + 1 - above(100 - premium))).toFixed(0)}%`,
      `= ${two(0.8 * 100 * 0.3 * Math.sqrt(0.25))}, near the exact ${two(premium)}`,
      `Theta is ${two(theta)} per year, about ${two(-theta / 365)} per day`,
      `below ${two(100 - premium)} or above ${two(100 + premium)}`,
      `at 105 at expiry, the example loses ${two(premium - 5)}`,
      `is worth ${two(price({ S: 105, vol: 0.2 }))}, less than the ${two(premium)} paid`,
      `has a delta of ${two(ref.greeks(ref.straddle, p).Delta)}`
    ]) assert.ok(text.includes(phrase), phrase);
    assert.ok(text.includes('about 102.15 in the example'));
    assert.ok(Math.abs(ref.greeks(ref.straddle, { ...p, K: 102.15 }).Delta) < 1e-3);
  });

  test('Straddle, table of the changes before expiry', () => {
    const rows = [...page.document.querySelectorAll('.numbers tbody tr')].map(row => [...row.children].slice(1).map(cell => cell.textContent));
    const expected = [{ T: 2 / 12 }, { vol: 0.25 }, { S: 110 }, { S: 110, vol: 0.25 }].map(price)
      .map(value => [two(value), (value > premium ? '+' : '') + two(value - premium)]);
    assert.deepEqual(rows, expected);
  });

  test('Straddle, breakevens in the note', () => {
    const note = values => {
      const other = openCalculator('straddle');
      other.set(values);
      other.run('calculateStraddle');
      return other.document.getElementById('straddle-note').textContent;
    };
    const far = ref.straddle({ S: 100, K: 50, T: 5, r: 0.04, vol: 0.6, q: 0 });
    assert.ok(far > 50);
    assert.match(note({ 'straddle-strike': 50, 'straddle-time': 5, 'straddle-vol': 60 }), new RegExp(`ends above ${(50 + far).toFixed(2)}\\.$`));
    assert.equal(note({ 'straddle-vol': '' }), '');
  });
}

{
  // The index options page opens with this example, and its text explains it
  const page = openCalculator('index-options');
  const p = { S: 5000, K: 4750, T: 0.5, r: 0.04, vol: 0.18, q: 0.015 };
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const points = x => x.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = x => Math.round(x).toLocaleString('en');
  const call = ref.vanilla('call', p);
  const put = ref.vanilla('put', p);
  const forward = p.S * Math.exp((p.r - p.q) * p.T);
  check('Index options, example already filled in', pairs(page, callPut(ref.vanilla, p, (t, x) => `i${t}${x}`)),
    { tolerance: { Theta: 2e-3, other: 2e-4 } });
  test('Index options, the static values are those of the calculation', () => {
    const shown = () => ['.calculator .price', '#index-note'].flatMap(s => [...page.document.querySelectorAll(s)]).map(el => el.textContent);
    const before = shown();
    page.run('calculateIndexOptions');
    assert.deepEqual(shown(), before);
    assert.ok(before.at(-1).includes(forward.toFixed(2)));
    // no double minus signs in the steps, also with negative rates
    page.set({ iRate: -1, iDiv: -2, iSpot: 4000 });
    page.run('calculateIndexOptions');
    assert.doesNotMatch(page.document.getElementById('indexCalculationsContent').textContent, /−-|--/);
  });

  test('Index options, worked example and answers', () => {
    const cost = 200 * put;
    for (const phrase of [
      `One put costs ${points(put)} points, so two cost 2 × 100 × ${points(put)} = ${whole(cost)}`,
      `This is ${(cost / 1e4).toFixed(1)}% of the portfolio`, `the loss stops at ${(5 + cost / 1e4).toFixed(1)}%`,
      `${points(call)} − ${points(put)} = ${points(call - put)}`,
      `${points(p.S * Math.exp(-p.q * p.T))} − ${points(p.K * Math.exp(-p.r * p.T))} = ${points(call - put)}`,
      `= ${points(forward)}. It is above`, `${points(put)} × 100 = ${whole(100 * put)}`
    ]) assert.ok(text.includes(phrase), phrase);
  });

  test('Index options, tables of the portfolio and of the dividends', () => {
    const [portfolio, dividends] = [...page.document.querySelectorAll('.numbers')]
      .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
    assert.deepEqual(portfolio, [4000, 4500, 5000, 5500]
      .map(S => [whole(S), whole(200 * S), whole(200 * (S + Math.max(4750 - S, 0) - put))]));
    assert.deepEqual(dividends, [0, 0.015, 0.03]
      .map(q => [`${100 * q}%`, points(ref.vanilla('call', { ...p, q })), points(ref.vanilla('put', { ...p, q }))]));
  });
}

{
  // The futures options page opens with this example, and its text explains it
  const page = openCalculator('futures-options');
  const p = { K: 80, T: 0.5, r: 0.04, vol: 0.35 };
  const F = 75 * Math.exp((0.04 - 0.02) * 0.5);
  const price = (type, future = F) => ref.black76(type, { ...p, F: future });
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const two = x => x.toFixed(2).replace('-', '−');
  const whole = x => Math.round(x).toLocaleString('en');
  check('Futures options, example already filled in',
    pairs(page, callPut(ref.black76, { ...p, F }, (t, x) => `fo${t}${x}`), { spot: 'F' }));
  check('Futures options, same price as an option on the spot with the same expiry', Object.fromEntries(['call', 'put']
    .map(type => [type, [page.read(type === 'call' ? 'foCallPrice' : 'foPutPrice'), ref.vanilla(type, { ...p, S: 75, q: 0.02 })]])));
  test('Futures options, the static values are those of the calculation', () => {
    const shown = () => ['.calculator .price', '#fo-note'].flatMap(s => [...page.document.querySelectorAll(s)]).map(el => el.textContent);
    const before = shown();
    page.run('calculateFuturesOptions');
    assert.deepEqual(shown(), before);
    assert.ok(before.at(-1).includes(F.toFixed(4)));
  });

  test('Futures options, worked example', () => {
    const call = price('call');
    const delta = ref.greeks(x => ref.black76('call', x), { ...p, F }, { spot: 'F' }).Delta;
    for (const phrase of [
      `= ${two(F)}. Cost of the protection`, `costs ${two(call)} a barrel, so ${whole(1e4 * call)} for 10,000`, `80 + ${two(call)} = ${two(80 + call)}`,
      `would pay ${two(F)} in every case`, `The delta of the call is ${delta.toFixed(4)}`, `futures on ${whole(1e4 * delta)} barrels`,
      `the call costs ${two(price('call', 75))} and the put ${two(price('put', 75))}`,
      `${two(price('call', 75))} − ${two(price('put', 75))} = ${two(price('call', 75) - price('put', 75))}`,
      `(75 − 80) × ${Math.exp(-0.02).toFixed(4)} = ${two(-5 * Math.exp(-0.02))}`
    ]) assert.ok(text.includes(phrase), phrase);
    const rows = [...page.document.querySelectorAll('.numbers tbody tr')].map(row => [...row.children].map(cell => cell.textContent));
    assert.deepEqual(rows, [60, 70, 80, 90, 100].map(X => [String(X), two(X), two(Math.min(X, 80) + call)]));
  });

  test('Futures options, the futures price entered directly', () => {
    page.set({ foSpot: 75, foRate: 4, foDiv: 4 });
    page.run('calculateFuturesOptions');
    assert.match(page.document.getElementById('fo-note').textContent, / 75\.0000\.$/);
    assert.equal(page.read('foCallPrice').toFixed(4), price('call', 75).toFixed(4));
    assert.equal(page.read('foPutPrice').toFixed(4), price('put', 75).toFixed(4));
  });
}

{
  // The discrete dividend page opens with this example, and its text explains it
  const page = openCalculator('discrete-div');
  const p = { S: 100, K: 95, T: 1, r: 0.04, vol: 0.25, dividends: [[2, 0.25], [2, 0.75]] };
  const price = (type, dividends = p.dividends) => ref.discreteDividends(type, { ...p, dividends });
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const values = p.dividends.map(([amount, time]) => amount * Math.exp(-p.r * time));
  const adjusted = p.S - values[0] - values[1];
  check('Discrete dividends, example already filled in',
    pairs(page, callPut(ref.discreteDividends, p, (t, x) => `d${t}${x}`), { times: ['T', 'dividends'] }));
  test('Discrete dividends, the static values are those of the calculation', () => {
    const shown = () => ['.calculator .price', '#d-note'].flatMap(s => [...page.document.querySelectorAll(s)]).map(el => el.textContent);
    const before = shown();
    page.run('calculateDiscreteDividendOptions');
    assert.deepEqual(shown(), before);
    assert.ok(before.at(-1).endsWith(`${adjusted.toFixed(4)}.`));
    assert.doesNotMatch(page.document.getElementById('discreteCalculationsContent').textContent, /−-|--/); // no double minus signs
  });

  test('Discrete dividends, worked example and answers', () => {
    const [call, put] = ['call', 'put'].map(type => price(type));
    const strike = p.K * Math.exp(-p.r);
    const more = [[3, 0.25], [2, 0.75]];
    for (const phrase of [
      `= ${values[0].toFixed(4)}. Second`, `= ${values[1].toFixed(4)}. Price`,
      `100 − ${values[0].toFixed(4)} − ${values[1].toFixed(4)} = ${adjusted.toFixed(4)}`,
      `the call costs ${call.toFixed(2)} and the put ${put.toFixed(2)}`,
      `${call.toFixed(4)} − ${put.toFixed(4)} = ${(call - put).toFixed(4)}`, `${adjusted.toFixed(4)} − ${strike.toFixed(4)} = ${(adjusted - strike).toFixed(4)}`,
      `worth ${price('call', []).toFixed(2)} instead of ${call.toFixed(2)}`,
      `falls from ${call.toFixed(2)} to ${price('call', more).toFixed(2)} and the put rises from ${put.toFixed(2)} to ${price('put', more).toFixed(2)}`
    ]) assert.ok(text.includes(phrase), phrase);
    // a yield of 4% gives almost the same prices
    for (const type of ['call', 'put']) assert.ok(Math.abs(ref.vanilla(type, { ...p, q: 0.04 }) - price(type)) < 1e-3);
  });

  test('Discrete dividends, table of amounts and dates', () => {
    const rows = [...page.document.querySelectorAll('.numbers tbody tr')].map(row => [...row.children].slice(1).map(cell => cell.textContent));
    assert.deepEqual(rows, [[], p.dividends, [[4, 0.25]], [[4, 0.75]]]
      .map(dividends => ['call', 'put'].map(type => price(type, dividends).toFixed(2))));
  });

  test('Discrete dividends, the page says when a dividend is ignored', () => {
    const other = openCalculator('discrete-div');
    other.document.querySelectorAll('.dividend-time')[1].value = '1.5';
    other.run('calculateDiscreteDividendOptions');
    assert.match(other.document.getElementById('d-note').textContent, /: 98\.0199\. 1 dividend was ignored: /);
    assert.equal(other.read('dCallPrice').toFixed(4), price('call', [[2, 0.25]]).toFixed(4));
    other.window.addDividendRow(); // an empty row is not a dividend
    other.run('calculateDiscreteDividendOptions');
    assert.match(other.document.getElementById('d-note').textContent, / 1 dividend was ignored: /);
  });
}

{
  // The swap page opens with this example, and its text explains it
  const page = openCalculator('swap');
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const curve = [[1, 0.03], [2, 0.035], [3, 0.04]];
  const swap = { maturity: 3, frequency: 1, curve };
  const rate = ref.swapRate(swap);
  const factors = curve.map(([t, r]) => (1 + r) ** -t);
  const annuity = factors.reduce((sum, df) => sum + df);
  const whole = x => Math.round(x).toLocaleString('en').replace('-', '−');
  const percent = x => `${(100 * x).toFixed(4)}%`;
  const tables = [...page.document.querySelectorAll('.numbers')]
    .map(table => [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent)));
  check('Swap, example already filled in', { Rate: [page.read('fixed-rate'), 100 * rate] }, { tolerance: 5.1e-5 });
  test('Swap, the static values are those of the calculation', () => {
    const shown = () => ['#fixed-rate', '#swap-note'].map(s => page.document.querySelector(s).textContent);
    const before = shown();
    page.run('calculateSwap');
    assert.deepEqual(shown(), before);
    assert.ok(before[1].includes((1e6 * rate).toFixed(2)));
  });

  test('Swap, worked example', () => {
    for (const phrase of [
      `1 / 1.03 = ${factors[0].toFixed(6)}`, `= ${factors[1].toFixed(6)} and`, `= ${factors[2].toFixed(6)}. Their sum is ${annuity.toFixed(6)}`,
      `(1 − ${factors[2].toFixed(6)}) / ${annuity.toFixed(6)} = ${percent(rate)}`, `× ${percent(rate)} = ${whole(1e6 * rate)} a year`
    ]) assert.ok(text.includes(phrase), phrase);
    // the floating payments of the curve, from the ratio of two discount factors
    const payments = factors.map((df, i) => 1e6 * ((factors[i - 1] ?? 1) / df - 1));
    const values = payments.map((payment, i) => (payment - 1e6 * rate) * factors[i]);
    assert.ok(Math.abs(values.reduce((sum, value) => sum + value)) < 1e-6);
    assert.deepEqual(tables[0], payments.map((payment, i) => [String(i + 1), whole(payment), whole(1e6 * rate), whole(values[i])]));
  });

  test('Swap, one point more on the curve, other lengths and frequencies', () => {
    const higher = curve.map(([t, r]) => [t, r + 0.01]);
    const newRate = ref.swapRate({ ...swap, curve: higher });
    const gain = 1e6 * (newRate - rate) * higher.reduce((sum, [t, r]) => sum + (1 + r) ** -t, 0);
    for (const phrase of [`fixed rate of ${percent(newRate)}`, `saves ${percent(newRate - rate)} a year`, `is ${whole(gain)}, the gain`]) assert.ok(text.includes(phrase), phrase);
    assert.deepEqual(tables[1].map(row => row[1]), [[1, 1], [2, 1], [3, 1], [3, 2], [3, 4]]
      .map(([maturity, frequency]) => percent(ref.swapRate({ maturity, frequency, curve }))));
  });

  test('Swap, the payment follows notional and frequency', () => {
    page.set({ notional: 500, frequency: 2 });
    page.run('calculateSwap');
    assert.ok(page.document.getElementById('swap-note').textContent.includes(` ${(250 * ref.swapRate({ ...swap, frequency: 2 })).toFixed(2)}.`));
    page.set({ notional: '' }); // the rate does not need it
    page.run('calculateSwap');
    assert.equal(page.document.getElementById('swap-note').textContent, '');
    assert.equal(page.document.getElementById('message').hidden, true);
  });
}

{
  // The CDS page opens with this example, and its text explains it
  const page = openCalculator('cds');
  const text = page.document.querySelector('main').textContent.replace(/\s+/g, ' ');
  const spread = (pd, changes) => ref.cdsSpread({ r: 0.04, recovery: 0.4, maturity: 5, frequency: 1, survival: t => (1 - pd) ** t, ...changes });
  const points = x => (1e4 * x).toFixed(2);
  const whole = x => Math.round(x).toLocaleString('en');
  // the three values of the example, added up year by year
  const values = pd => [1, 2, 3, 4, 5].reduce(([payments, accrual, payoff], year) => {
    const defaults = pd * (1 - pd) ** (year - 1);
    const middle = Math.exp(-0.04 * (year - 0.5));
    return [payments + (1 - pd) ** year * Math.exp(-0.04 * year), accrual + defaults / 2 * middle, payoff + 0.6 * defaults * middle];
  }, [0, 0, 0]);
  const fair = spread(0.015);
  check('CDS, example already filled in', {
    Spread: [page.read('cds-spread'), fair], Binary: [page.read('cds-binary-spread'), fair / 0.6]
  }, { tolerance: 5.1e-5 });
  test('CDS, the static values are those of the calculation', () => {
    const shown = () => ['#cds-spread', '#cds-binary-spread', '#cds-note'].map(s => page.document.querySelector(s).textContent);
    const before = shown();
    page.run('calculateCDS');
    assert.deepEqual(shown(), before);
    assert.ok(before[2].includes(` ${points(fair)} basis points, or ${(1e7 * fair).toFixed(2)} a year`));
  });

  test('CDS, worked example', () => {
    const [payments, accrual, payoff] = values(0.015);
    assert.ok(Math.abs(payoff / (payments + accrual) - fair) < 1e-12);
    const [newPayments, newAccrual] = values(0.025);
    const gain = 1e7 * (spread(0.025) - fair) * (newPayments + newAccrual);
    for (const phrase of [
      `= ${(100 * 0.985 ** 5).toFixed(2)}%`, `is ${payments.toFixed(4)}. The accrual adds ${accrual.toFixed(4)}`, `this is ${payoff.toFixed(6)}`,
      `${payoff.toFixed(6)} / (${payments.toFixed(4)} + ${accrual.toFixed(4)}) = ${fair.toFixed(4)}, or ${points(fair)} basis points`,
      `pays ${whole(1e7 * fair)} a year`, `costs ${points(spread(0.025))} basis points. Whoever bought at ${points(fair)} has a gain worth ${whole(gain)} today`
    ]) assert.ok(text.includes(phrase), phrase);
    assert.ok(text.includes(`with 1% instead of 4% the spread of the example is ${points(spread(0.015, { r: 0.01 }))}.`));
  });

  test('CDS, table of probabilities and recoveries', () => {
    const rows = [...page.document.querySelectorAll('.numbers tbody tr')].map(row => [...row.children].slice(1).map(cell => cell.textContent));
    assert.deepEqual(rows, [0.005, 0.015, 0.03, 0.05]
      .map(pd => [0.2, 0.4, 0.6].map(recovery => (1e4 * spread(pd, { recovery })).toFixed(1))));
  });

  test('CDS, example with a probability for each year', () => {
    const other = openCalculator('cds');
    other.window.toggleCDSMode();
    other.window.addRow('cds-pd-table');
    other.window.addRow('cds-pd-table');
    other.document.querySelectorAll('#cds-pd-table tbody tr').forEach((row, i) => {
      [row.querySelector('.cds-pd-T').value, row.querySelector('.cds-pd-value').value] = [['1', '1'], ['3', '2'], ['5', '3']][i];
    });
    other.run('calculateCDS');
    const expected = points(spread(0, { survival: t => 0.99 ** Math.min(t, 1) * 0.98 ** Math.min(Math.max(t - 1, 0), 2) * 0.97 ** Math.max(t - 3, 0) }));
    assert.ok(other.document.getElementById('cds-note').textContent.includes(` ${expected} basis points`));
    assert.ok(text.includes(`up to year 5 the spread is ${expected} basis points`));
  });

  test('CDS, the note without a notional', () => {
    page.set({ 'cds-notional': '' });
    page.run('calculateCDS');
    assert.equal(page.document.getElementById('cds-note').textContent, `The CDS spread is ${points(fair)} basis points.`);
  });
}
