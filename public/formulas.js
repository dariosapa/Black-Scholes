// Every pricing formula of the site, used by all the calculators.
//
// Conventions
// - Times are in years; rates, volatilities and yields are decimals (0.05 for 5%).
// - Greeks: delta per 1 of the underlying price, gamma per 1 squared, vega and rho per
//   1 percentage point, theta per year.
// - Functions only calculate. They read nothing from the page and expect valid inputs:
//   each calculator checks its own fields and shows the results.
const Formulas = (() => {
  'use strict';

  // ---------- Normal distribution ----------

  // Standard normal CDF, double precision (Hart's algorithm as given by West, 2005)
  function normalCDF(x) {
    const a = Math.abs(x);
    let tail = 0;
    if (a <= 37) {
      const e = Math.exp(-a * a / 2);
      if (a < 7.07106781186547) {
        const num = ((((((3.52624965998911e-2 * a + 0.700383064443688) * a + 6.37396220353165) * a
          + 33.912866078383) * a + 112.079291497871) * a + 221.213596169931) * a + 220.206867912376);
        const den = (((((((8.83883476483184e-2 * a + 1.75566716318264) * a + 16.064177579207) * a
          + 86.7807322029461) * a + 296.564248779674) * a + 637.333633378831) * a
          + 793.826512519948) * a + 440.413735824752);
        tail = e * num / den;
      } else {
        tail = e / (a + 1 / (a + 2 / (a + 3 / (a + 4 / (a + 0.65))))) / 2.506628274631;
      }
    }
    return x > 0 ? 1 - tail : tail;
  }

  function normalPDF(x) {
    return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  }

  // ---------- European options ----------

  // Price and Greeks of a European call and put on an asset that pays a continuous yield q:
  // dividend yield for stocks and indices, foreign interest rate for currencies.
  function blackScholes({ S, K, T, r, vol, q = 0 }) {
    const sqrtT = Math.sqrt(T);
    const d1 = (Math.log(S / K) + (r - q + 0.5 * vol * vol) * T) / (vol * sqrtT);
    const d2 = d1 - vol * sqrtT;
    const discQ = Math.exp(-q * T);
    const pvS = S * discQ;
    const pvK = K * Math.exp(-r * T);
    const pdf1 = normalPDF(d1);
    const gamma = discQ * pdf1 / (S * vol * sqrtT);
    const vega = pvS * sqrtT * pdf1 * 0.01;
    const decay = -(pvS * pdf1 * vol) / (2 * sqrtT);
    return {
      d1, d2,
      call: {
        price: pvS * normalCDF(d1) - pvK * normalCDF(d2),
        delta: discQ * normalCDF(d1),
        gamma, vega,
        theta: decay - r * pvK * normalCDF(d2) + q * pvS * normalCDF(d1),
        rho: T * pvK * normalCDF(d2) * 0.01
      },
      put: {
        price: pvK * normalCDF(-d2) - pvS * normalCDF(-d1),
        delta: discQ * (normalCDF(d1) - 1),
        gamma, vega,
        theta: decay + r * pvK * normalCDF(-d2) - q * pvS * normalCDF(-d1),
        rho: -T * pvK * normalCDF(-d2) * 0.01
      }
    };
  }

  // How delta and vega change: vanna (delta) and vomma (vega) per 1 percentage point of volatility,
  // charm (delta) per calendar day that passes
  function secondOrderGreeks({ S, K, T, r, vol, q = 0 }) {
    const { d1, d2, call } = blackScholes({ S, K, T, r, vol, q });
    const sd = vol * Math.sqrt(T);
    const discQ = Math.exp(-q * T);
    const density = discQ * normalPDF(d1);
    const vanna = -density * d2 / vol * 0.01;
    const vomma = call.vega * d1 * d2 / vol * 0.01;
    const drift = density * (2 * (r - q) * T - d2 * sd) / (2 * T * sd);
    return {
      call: { vanna, vomma, charm: (q * discQ * normalCDF(d1) - drift) / 365 },
      put: { vanna, vomma, charm: (-q * discQ * normalCDF(-d1) - drift) / 365 }
    };
  }

  // Volatility that gives a European option the price seen in the market.
  // The price without its intrinsic value on the forward is the price of the out-of-the-money option
  // on the other side, which keeps its precision when the option is deep in the money. It depends
  // only on x = |ln(F/K)| and on s = vol x sqrt(T). Newton's method starts from the inflection point
  // s = sqrt(2x). Above it, it always converges. Below it, the logarithm of the price is almost a
  // straight line in 1/s^2, so a few steps on these two quantities are enough.
  // Returns "limits" (lowest and highest possible price), "vol" (null outside the limits) and "trials".
  function impliedVolatility({ type, price, S, K, T, r, q = 0 }) {
    const w = type === 'call' ? 1 : -1;
    const pvS = S * Math.exp(-q * T);
    const pvK = K * Math.exp(-r * T);
    const intrinsic = Math.max(w * (pvS - pvK), 0);
    const limits = { low: intrinsic, high: type === 'call' ? pvS : pvK };
    const scale = Math.sqrt(pvS * pvK);
    const x = Math.abs(Math.log(pvS / pvK));
    const target = (price - intrinsic) / scale;
    const trials = [];
    if (!(target > 1e-12 && target < Math.exp(-x / 2) * (1 - 1e-12))) return { limits, vol: null, trials };

    const value = s => Math.exp(-x / 2) * normalCDF(s / 2 - x / s) - Math.exp(x / 2) * normalCDF(-s / 2 - x / s);
    const slope = s => normalPDF(Math.hypot(x / s, s / 2));
    const sqrtT = Math.sqrt(T);
    let s = Math.max(Math.sqrt(2 * x), target * Math.sqrt(2 * Math.PI));
    const below = target < value(s);
    for (let i = 0; i < 50; i++) {
      const b = value(s);
      const db = slope(s);
      trials.push({ vol: s / sqrtT, price: intrinsic + b * scale, vega: db * scale * sqrtT * 0.01 });
      const next = below
        ? 1 / Math.sqrt(1 / (s * s) - 2 * Math.log(target / b) * b / (db * s ** 3))
        : s + (target - b) / db;
      const done = Math.abs(next - s) <= 1e-10 * s || Math.abs(target - b) <= 4e-16 + 1e-13 * target;
      s = next;
      if (done) break;
    }
    return { limits, vol: s / sqrtT, trials };
  }

  // Fair futures or forward price
  function futuresPrice({ S, T, r, q = 0 }) {
    return S * Math.exp((r - q) * T);
  }

  // Options on a futures price F. Greeks are measured on F: theta and rho keep it fixed.
  // With F in the place of S and a yield equal to r, Black-Scholes becomes Black-76.
  function black76({ F, K, T, r, vol }) {
    const result = blackScholes({ S: F, K, T, r, vol, q: r });
    for (const option of [result.call, result.put]) option.rho = -T * option.price * 0.01;
    return result;
  }

  // Dividends: [{ amount, time }]. Black-Scholes on the spot price net of their present value.
  function discreteDividends({ S, K, T, r, vol, dividends }) {
    const paid = dividends.map(d => ({ ...d, pv: d.amount * Math.exp(-r * d.time) }));
    const pv = paid.reduce((sum, d) => sum + d.pv, 0);
    const pvTime = paid.reduce((sum, d) => sum + d.time * d.pv, 0);
    const result = blackScholes({ S: S - pv, K, T, r, vol });
    // the present value also changes with time and with the rate
    for (const option of [result.call, result.put]) {
      option.theta -= r * pv * option.delta;
      option.rho += pvTime * option.delta * 0.01;
    }
    return { ...result, dividends: paid, pv, pvTime, adjustedSpot: S - pv };
  }

  // Long straddle: a call and a put with the same strike and maturity
  function straddle(inputs) {
    const { d1, d2, call, put } = blackScholes(inputs);
    const long = {};
    for (const name in call) long[name] = call[name] + put[name];
    return { d1, d2, call, put, long };
  }

  // ---------- Exotic options ----------

  // Derivatives of d1 and d2 with respect to T
  function timeDerivatives({ S, K, T, r, vol, q = 0 }) {
    const sqrtT = Math.sqrt(T);
    const d1Time = -Math.log(S / K) / (2 * vol * T * sqrtT) + (r - q + 0.5 * vol * vol) / (2 * vol * sqrtT);
    return { d1Time, d2Time: d1Time - vol / (2 * sqrtT) };
  }

  // Cash-or-nothing options pay Q, asset-or-nothing options pay the asset
  function binary({ S, K, T, r, vol, Q }) {
    const { d1, d2 } = blackScholes({ S, K, T, r, vol });
    const { d1Time, d2Time } = timeDerivatives({ S, K, T, r, vol });
    const sqrtT = Math.sqrt(T);
    const sd = vol * sqrtT;
    const pvQ = Q * Math.exp(-r * T);
    const pdf1 = normalPDF(d1);
    const pdf2 = normalPDF(d2);

    const cashCall = {
      price: pvQ * normalCDF(d2),
      delta: pvQ * pdf2 / (S * sd),
      gamma: -pvQ * pdf2 * d1 / (S * S * sd * sd),
      vega: -pvQ * pdf2 * d1 / vol * 0.01,
      theta: r * pvQ * normalCDF(d2) - pvQ * pdf2 * d2Time,
      rho: (-T * pvQ * normalCDF(d2) + pvQ * pdf2 * sqrtT / vol) * 0.01
    };
    // Put = Q e^(-rT) - Call
    const cashPut = {
      price: pvQ * normalCDF(-d2),
      delta: -cashCall.delta,
      gamma: -cashCall.gamma,
      vega: -cashCall.vega,
      theta: r * pvQ - cashCall.theta,
      rho: -T * pvQ * 0.01 - cashCall.rho
    };
    const assetCall = {
      price: S * normalCDF(d1),
      delta: normalCDF(d1) + pdf1 / sd,
      gamma: -pdf1 * d2 / (S * sd * sd),
      vega: -S * pdf1 * d2 / vol * 0.01,
      theta: -S * pdf1 * d1Time,
      rho: S * pdf1 * sqrtT / vol * 0.01
    };
    // Put = S - Call
    const assetPut = {
      price: S * normalCDF(-d1),
      delta: 1 - assetCall.delta,
      gamma: -assetCall.gamma,
      vega: -assetCall.vega,
      theta: -assetCall.theta,
      rho: -assetCall.rho
    };
    return { d1, d2, d1Time, d2Time, cashCall, cashPut, assetCall, assetPut };
  }

  // Pays S - x1 (call) or x1 - S (put) when S ends beyond x2. It is an option with strike
  // x2 plus (x2 - x1) cash-or-nothing options:
  //   Gap Call = Call(x2) + (x2 - x1) e^(-rT) N(d2)
  //   Gap Put  = Put(x2)  - (x2 - x1) e^(-rT) N(-d2)
  function gap({ S, x1, x2, T, r, vol, q = 0 }) {
    const { d1, d2, call, put } = blackScholes({ S, K: x2, T, r, vol, q });
    const { d2Time } = timeDerivatives({ S, K: x2, T, r, vol, q });
    const sqrtT = Math.sqrt(T);
    const pvStep = (x2 - x1) * Math.exp(-r * T);
    // derivative of the cash part with respect to d2, equal for call and put
    const jump = pvStep * normalPDF(d2);
    const add = (option, cash) => ({
      price: option.price + cash,
      delta: option.delta + jump / (S * vol * sqrtT),
      gamma: option.gamma - jump * d1 / (S * S * vol * vol * T),
      vega: option.vega - jump * d1 / vol * 0.01,
      theta: option.theta + r * cash - jump * d2Time,
      rho: option.rho + (jump * sqrtT / vol - T * cash) * 0.01
    });
    return { d1, d2, d2Time, jump, call: add(call, pvStep * normalCDF(d2)), put: add(put, -pvStep * normalCDF(-d2)) };
  }

  // The holder picks a call or a put at T1, both with strike K and maturity T2:
  // Call(K, T2) + e^(-q(T2-T1)) x Put(K e^(-(r-q)(T2-T1)), T1)
  function chooser({ S, K, T1, T2, r, vol, q = 0 }) {
    const wait = T2 - T1;
    const adjustedStrike = K * Math.exp(-(r - q) * wait);
    const call = blackScholes({ S, K, T: T2, r, vol, q });
    const put = blackScholes({ S, K: adjustedStrike, T: T1, r, vol, q });
    return {
      adjustedStrike,
      d1: call.d1, d2: call.d2, d1Star: put.d1, d2Star: put.d2,
      callPrice: call.call.price, putPrice: put.put.price,
      price: call.call.price + Math.exp(-q * wait) * put.put.price
    };
  }

  // Central differences on the chooser price. For theta, choice date and maturity move together.
  function chooserGreeks(inputs) {
    const price = changes => chooser({ ...inputs, ...changes }).price;
    const { S, T1, T2, r, vol } = inputs;
    const h = S * 0.01;
    const dVol = Math.min(0.01, vol * 0.05);
    const dr = 0.001;
    const dt = Math.min(1 / 365, T1 / 10);
    const v = {
      base: price({}),
      upS: price({ S: S + h }), downS: price({ S: S - h }),
      upVol: price({ vol: vol + dVol }), downVol: price({ vol: vol - dVol }),
      later: price({ T1: T1 - dt, T2: T2 - dt }), earlier: price({ T1: T1 + dt, T2: T2 + dt }),
      upRate: price({ r: r + dr }), downRate: price({ r: r - dr })
    };
    return {
      h, dVol, dr, dt, v,
      delta: (v.upS - v.downS) / (2 * h),
      gamma: (v.upS - 2 * v.base + v.downS) / (h * h),
      vega: (v.upVol - v.downVol) / (2 * dVol) * 0.01,
      theta: (v.later - v.earlier) / (2 * dt),
      rho: (v.upRate - v.downRate) / (2 * dr) * 0.01
    };
  }

  // Option that starts at T1 with strike alpha x S(T1) and ends at T2. On the start date it
  // is worth S(T1) times a number known today; receiving S(T1) is worth S e^(-q T1) today.
  function forwardStart({ S, alpha, T1, T2, r, vol, q = 0 }) {
    const life = T2 - T1;
    const spotStart = S * Math.exp(-q * T1);
    const unit = blackScholes({ S: 1, K: alpha, T: life, r, vol, q });
    // Until T1 the price is proportional to S and the life of the option does not shorten
    const today = option => ({
      price: spotStart * option.price,
      delta: spotStart * option.price / S,
      gamma: 0,
      vega: spotStart * option.vega,
      theta: q * spotStart * option.price,
      rho: spotStart * option.rho
    });
    return {
      d1: unit.d1, d2: unit.d2, life, spotStart,
      discQ: Math.exp(-q * life), pvStrike: alpha * Math.exp(-r * life),
      call: today(unit.call), put: today(unit.put)
    };
  }

  // ---------- Binomial tree to look at, node by node ----------

  // Fewest steps for which the probability of an up move is between 0 and 1:
  // |r - q| * dt must be smaller than one move, vol * sqrt(dt).
  function fewestSteps({ T, r, vol, q = 0 }) {
    return Math.floor(T * ((r - q) / vol) ** 2) + 1;
  }

  // Tree of Cox, Ross and Rubinstein for a European or American option. "nodes" has one list for
  // each step, from the lowest price (no up moves) to the highest. A node has the stock price, the value
  // of holding the option (null at expiry) and of exercising it, the value of the option, and
  // "early", true when exercising before expiry is worth more than holding.
  function binomialTree({ type, american, S, K, T, r, vol, q = 0, steps }) {
    const dt = T / steps;
    const u = Math.exp(vol * Math.sqrt(dt));
    const d = 1 / u;
    const p = (Math.exp((r - q) * dt) - d) / (u - d);
    const discount = Math.exp(-r * dt);
    const nodes = [];
    for (let i = steps; i >= 0; i--) {
      nodes[i] = [];
      for (let j = 0; j <= i; j++) {
        const price = S * Math.exp((2 * j - i) * vol * Math.sqrt(dt));
        const exercise = Math.max(type === 'call' ? price - K : K - price, 0);
        const hold = i === steps ? null : discount * (p * nodes[i + 1][j + 1].value + (1 - p) * nodes[i + 1][j].value);
        const early = american && hold !== null && exercise > hold + 1e-12 * K;
        nodes[i].push({ price, hold, exercise, early, value: hold === null || early ? exercise : hold });
      }
    }
    return { dt, u, d, p, discount, nodes, price: nodes[0][0].value };
  }

  // Price only, without keeping the nodes: for trees with many steps
  function binomialPrice({ type, american, S, K, T, r, vol, q = 0, steps }) {
    const dt = T / steps;
    const move = vol * Math.sqrt(dt);
    const p = (Math.exp((r - q) * dt) - Math.exp(-move)) / (Math.exp(move) - Math.exp(-move));
    const discount = Math.exp(-r * dt);
    const sign = type === 'call' ? 1 : -1;
    const values = new Float64Array(steps + 1);
    for (let j = 0; j <= steps; j++) values[j] = Math.max(sign * (S * Math.exp((2 * j - steps) * move) - K), 0);
    for (let i = steps - 1; i >= 0; i--) {
      for (let j = 0; j <= i; j++) {
        values[j] = discount * (p * values[j + 1] + (1 - p) * values[j]);
        if (american) values[j] = Math.max(values[j], sign * (S * Math.exp((2 * j - i) * move) - K));
      }
    }
    return values[0];
  }

  // ---------- Monte Carlo simulation ----------

  // Standard normal numbers that depend only on the seed: the same seed gives the same simulation in every
  // browser. Uniform numbers come from the public domain generator mulberry32, and the method of
  // Box and Muller turns each pair of them into two normal ones.
  function normalNumbers(seed) {
    let state = seed >>> 0;
    const uniform = () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; // never 0 or 1
    };
    let spare = null;
    return () => {
      if (spare !== null) {
        const z = spare;
        spare = null;
        return z;
      }
      const radius = Math.sqrt(-2 * Math.log(uniform()));
      const angle = 2 * Math.PI * uniform();
      spare = radius * Math.sin(angle);
      return radius * Math.cos(angle);
    };
  }

  // Price of a European option as the average of its discounted payoff over many random stock prices at expiry.
  // "error" is the standard error of the average. "history" has the estimate at 100 moments of the
  // simulation, "finals" every stock price at expiry, "first" the details of the first five.
  function monteCarlo({ type, S, K, T, r, vol, q = 0, simulations, seed }) {
    const next = normalNumbers(seed);
    const sign = type === 'call' ? 1 : -1;
    const drift = (r - q - vol * vol / 2) * T;
    const spread = vol * Math.sqrt(T);
    const discount = Math.exp(-r * T);
    const finals = new Float64Array(simulations);
    const first = [];
    const history = [];
    let paid = 0;
    let mean = 0;
    let squares = 0; // sum of the squared distances from the mean
    for (let i = 1; i <= simulations; i++) {
      const z = next();
      const price = S * Math.exp(drift + spread * z);
      const payoff = Math.max(sign * (price - K), 0);
      const value = discount * payoff;
      const distance = value - mean;
      mean += distance / i;
      squares += distance * (value - mean);
      finals[i - 1] = price;
      if (payoff > 0) paid++;
      if (i <= 5) first.push({ z, price, payoff, value });
      if (i === Math.round((history.length + 1) * simulations / 100)) {
        history.push({ count: i, price: mean, error: Math.sqrt(squares / (i - 1) / i) || 0 });
      }
    }
    return { price: mean, error: Math.sqrt(squares / (simulations - 1) / simulations), discount, paid, first, history, finals };
  }

  // ---------- Strategies with several options ----------

  // Options with the same expiry, and shares. Each leg has type (call, put or stock), quantity
  // (negative when sold), K, and price, or null to use the model: Black-Scholes, or the spot price for shares.
  // Everything is per share. "profit" is the result at expiry, "today" the result if the position
  // is closed now at another stock price, both after the cost. maxProfit and maxLoss can be Infinity.
  function strategy({ legs, S, T, r, vol, q = 0 }) {
    const share = { delta: 1, gamma: 0, vega: 0, theta: 0, rho: 0 };
    const model = (leg, spot) => (leg.type === 'stock' ? { ...share, price: spot }
      : blackScholes({ S: spot, K: leg.K, T, r, vol, q })[leg.type]);
    const total = value => legs.reduce((sum, leg) => sum + leg.quantity * value(leg), 0);
    const pays = (leg, x) => (leg.type === 'stock' ? x : Math.max(leg.type === 'call' ? x - leg.K : leg.K - x, 0));

    const prices = legs.map(leg => leg.price ?? model(leg, S).price);
    const cost = legs.reduce((sum, leg, i) => sum + leg.quantity * prices[i], 0);
    const payoff = x => total(leg => pays(leg, x));
    const profit = x => payoff(x) - cost;
    const today = x => total(leg => model(leg, x).price) - cost;
    const greeks = Object.fromEntries(Object.keys(share).map(name => [name, total(leg => model(leg, S)[name])]));

    // The profit is made of straight lines that meet at the strikes: its highest and lowest values are at
    // a strike, at zero, or without limit when the last line keeps rising or falling.
    const strikes = [...new Set(legs.filter(leg => leg.type !== 'stock').map(leg => leg.K))].sort((a, b) => a - b);
    const corners = [0, ...strikes];
    const values = corners.map(profit);
    const slope = total(leg => (leg.type === 'put' ? 0 : 1));
    const flat = Math.abs(slope) < 1e-9;
    const maxProfit = !flat && slope > 0 ? Infinity : Math.max(...values);
    const maxLoss = !flat && slope < 0 ? Infinity : -Math.min(...values);

    const zero = 1e-9 * S;
    const breakevens = [];
    corners.forEach((x, i) => {
      const value = values[i];
      if (Math.abs(value) < zero) {
        if (x > 0) breakevens.push(x);
      } else if (i === corners.length - 1) {
        if (!flat && value * slope < 0) breakevens.push(x - value / slope);
      } else if (Math.abs(values[i + 1]) >= zero && value * values[i + 1] < 0) {
        breakevens.push(x + (corners[i + 1] - x) * value / (value - values[i + 1]));
      }
    });
    return { prices, cost, payoff, profit, today, greeks, strikes, slope: flat ? 0 : slope, maxProfit, maxLoss, breakevens };
  }

  // ---------- American options with discrete dividends ----------

  // Black-Scholes price without dividends. Also handles a strike <= 0, which can
  // appear when a dividend paid at expiry is larger than the strike.
  function europeanPrice(type, S, K, T, r, sigma) {
    const pvK = K * Math.exp(-r * T);
    if (K <= 0) return type === 'call' ? S - pvK : 0;
    const sd = sigma * Math.sqrt(T);
    const d1 = (Math.log(S / K) + r * T) / sd + sd / 2;
    const d2 = d1 - sd;
    return type === 'call'
      ? S * normalCDF(d1) - pvK * normalCDF(d2)
      : pvK * normalCDF(-d2) - S * normalCDF(-d1);
  }

  // Present value at time t of the dividends paid at or after "from"
  function pvDividends(dividends, r, t, from) {
    return dividends.reduce((sum, d) =>
      d.time >= from - 1e-12 ? sum + d.amount * Math.exp(-r * (d.time - t)) : sum, 0);
  }

  // American option on a recombining binomial tree with N steps.
  // The tree is built on S* = spot minus the present value of the dividends; the
  // stock price at a node is S* plus the present value of the dividends still to be paid.
  // Every node compares holding the option with exercising it, either immediately or
  // right before (call) / right after (put) the dividend closest to that step.
  // The value of holding over the last step is the Black-Scholes price.
  function americanTree(type, S, K, T, r, sigma, dividends, N) {
    const isCall = type === 'call';
    const dt = T / N;
    const u = Math.exp(sigma * Math.sqrt(dt));
    const d = 1 / u;
    const p = (1 - d) / (u - d);
    const disc = Math.exp(-r * dt);
    const sStar = S - pvDividends(dividends, r, 0, 0);

    // u^k for k = -N..N
    const powers = new Float64Array(2 * N + 1);
    for (let k = -N; k <= N; k++) powers[k + N] = Math.exp(k * sigma * Math.sqrt(dt));

    // A dividend paid exactly at expiry can still be captured by exercising a call just before it
    const paidAtExpiry = dividends.reduce((s, x) => x.time >= T - 1e-12 ? s + x.amount : s, 0);
    const finalStrike = isCall ? K - paidAtExpiry : K;

    const V = new Float64Array(N + 1);
    const gaps = new Float64Array(N + 1);
    const boundaries = [];
    let root = null;

    for (let i = N - 1; i >= 0; i--) {
      const t = i * dt;
      const level = sStar * Math.exp(r * t);
      // Exercise value at this step = level*u^j*d^(i-j) + cash (call) or cash - level*u^j*d^(i-j) (put)
      let cash = isCall ? pvDividends(dividends, r, t, t) - K : K - pvDividends(dividends, r, t, t);
      const inStep = dividends.filter(x =>
        x.time < T - 1e-12 && Math.min(Math.round(x.time / dt), N - 1) === i);
      inStep.forEach(x => {
        const pvStrike = K * Math.exp(-r * (x.time - t));
        cash = Math.max(cash, isCall
          ? pvDividends(dividends, r, t, x.time) - pvStrike
          : pvStrike - pvDividends(dividends, r, t, x.time + 1e-9));
      });

      const exDividendCall = isCall && inStep.length > 0;
      for (let j = 0; j <= i; j++) {
        const s = level * powers[2 * j - i + N];
        const hold = i === N - 1
          ? europeanPrice(type, s, finalStrike, dt, r, sigma)
          : disc * (p * V[j + 1] + (1 - p) * V[j]);
        const exercise = isCall ? s + cash : cash - s;
        if (i === 0) root = { hold, exercise, up: V[1], down: V[0] };
        if (exDividendCall) gaps[j] = exercise - hold;
        V[j] = Math.max(hold, exercise);
      }

      let critical = null;
      if (exDividendCall) {
        for (let j = 0; j <= i; j++) {
          if (critical === null && gaps[j] > 0) {
            const s = level * powers[2 * j - i + N];
            critical = j === 0 ? s : s - (s - level * powers[2 * j - 2 - i + N]) * gaps[j] / (gaps[j] - gaps[j - 1]);
          }
          // The switch from holding to exercising falls between two nodes: use the average
          // gain from exercising around the node instead of its value at the node only.
          if (j > 0 && j < i) {
            const slope = Math.abs(gaps[j + 1] - gaps[j - 1]) / 2;
            if (Math.abs(gaps[j]) < slope / 2) {
              V[j] += (gaps[j] + slope / 2) ** 2 / (2 * slope) - Math.max(gaps[j], 0);
            }
          }
        }
      }
      if (isCall) inStep.forEach(x => boundaries.push({
        time: x.time,
        // stock price just before the ex-dividend date above which exercising beats holding
        price: critical === null ? null
          : critical * Math.exp(r * (x.time - t)) + pvDividends(dividends, r, x.time, x.time)
      }));
    }
    return { price: V[0], root, boundaries, dt, u, d, p, disc };
  }

  // Between 500 and 700 steps: the number that puts the ex-dividend dates closest to a
  // time step, so that prices do not jump when a date moves slightly.
  function treeSteps(T, dividends) {
    let best = 500;
    let bestGap = Infinity;
    for (let n = 500; n <= 700; n++) {
      const gap = dividends.reduce((worst, x) => {
        const position = x.time / T * n;
        return Math.max(worst, Math.abs(position - Math.round(position)));
      }, 0);
      if (gap < bestGap - 1e-9) { best = n; bestGap = gap; }
    }
    return best;
  }

  // Richardson extrapolation on two trees: 2 x Tree(2N) - Tree(N).
  // The result cannot be lower than the exercise value or the European price.
  function americanPrice(type, { S, K, T, r, vol: sigma, dividends }) {
    const steps = treeSteps(T, dividends);
    const coarse = americanTree(type, S, K, T, r, sigma, dividends, steps);
    const fine = americanTree(type, S, K, T, r, sigma, dividends, 2 * steps);
    const intrinsic = Math.max(type === 'call' ? S - K : K - S, 0);
    const european = europeanPrice(type, S - pvDividends(dividends, r, 0, 0), K, T, r, sigma);
    const extrapolated = 2 * fine.price - coarse.price;
    return { price: Math.max(extrapolated, intrinsic, european), extrapolated, intrinsic, european, steps, coarse, fine };
  }

  // Greeks: central differences on the tree price; theta moves expiry
  // and ex-dividend dates together, because both get closer as time passes.
  function americanGreeks(type, { S, K, T, r, vol: sigma, dividends }) {
    const price = (s, t, rate, vol, divs) => americanPrice(type, { S: s, K, T: t, r: rate, vol, dividends: divs }).price;
    const h = (S - pvDividends(dividends, r, 0, 0)) * Math.min(0.01, 0.1 * sigma * Math.sqrt(T));
    const dSigma = Math.min(0.01, sigma * 0.05);
    const dr = 0.001;
    const firstDividend = dividends.length ? dividends[0].time : Infinity;
    const dt = Math.min(T / 100, firstDividend / 4);
    const shifted = move => dividends.map(x => ({ amount: x.amount, time: x.time + move }));
    const v = {
      base: price(S, T, r, sigma, dividends),
      upS: price(S + h, T, r, sigma, dividends),
      downS: price(S - h, T, r, sigma, dividends),
      upVol: price(S, T, r, sigma + dSigma, dividends),
      downVol: price(S, T, r, sigma - dSigma, dividends),
      upRate: price(S, T, r + dr, sigma, dividends),
      downRate: price(S, T, r - dr, sigma, dividends),
      later: price(S, T - dt, r, sigma, shifted(-dt)),
      earlier: price(S, T + dt, r, sigma, shifted(dt))
    };
    return {
      h, dSigma, dr, dt, v,
      delta: (v.upS - v.downS) / (2 * h),
      gamma: (v.upS - 2 * v.base + v.downS) / (h * h),
      vega: (v.upVol - v.downVol) / (2 * dSigma) * 0.01,
      theta: (v.later - v.earlier) / (2 * dt),
      rho: (v.upRate - v.downRate) / (2 * dr) * 0.01
    };
  }

  // ---------- Interest rates ----------

  // Rate at time t on a curve [{ time, rate }] sorted by time: linear between two points,
  // constant before the first and after the last
  function interpolateRate(curve, t) {
    if (t <= curve[0].time) return curve[0].rate;
    for (let i = 1; i < curve.length; i++) {
      const a = curve[i - 1];
      const b = curve[i];
      if (t <= b.time) return a.rate + (b.rate - a.rate) * (t - a.time) / (b.time - a.time);
    }
    return curve[curve.length - 1].rate;
  }

  // Fixed rate that makes a swap worth zero. The curve holds zero rates compounded once a year.
  function swapRate({ maturity, frequency, curve }) {
    const delta = 1 / frequency;
    const periods = [];
    let previousGrowth = 1;
    for (let k = 1; k <= Math.round(maturity * frequency); k++) {
      const t = k * delta;
      const rate = interpolateRate(curve, t);
      const growth = Math.pow(1 + rate, t);
      periods.push({ t, rate, df: 1 / growth, forward: (growth / previousGrowth - 1) / delta });
      previousGrowth = growth;
    }
    const annuity = periods.reduce((sum, p) => sum + p.df * delta, 0);
    const floating = periods.reduce((sum, p) => sum + p.forward * p.df * delta, 0);
    return { delta, periods, annuity, floating, rate: floating / annuity };
  }

  // Black's model for a swaption that starts a swap at T. The curve holds zero rates, either
  // continuous or compounded "frequency" times a year.
  function swaption({ notional, strike, vol, T, length, frequency, curve, continuous }) {
    const discount = t => {
      const rate = interpolateRate(curve, t);
      const df = continuous ? Math.exp(-rate * t) : 1 / Math.pow(1 + rate / frequency, frequency * t);
      return { t, rate, df };
    };
    const payments = [];
    for (let i = 1; i <= Math.round(length * frequency); i++) payments.push(discount(T + i / frequency));
    const start = discount(T);
    const end = discount(T + length);
    const annuity = payments.reduce((sum, p) => sum + p.df, 0) / frequency;
    const forward = (start.df - end.df) / annuity;
    const { d1, d2, call, put } = black76({ F: forward, K: strike, T, r: 0, vol });
    return {
      payments, start, end, annuity, forward, d1, d2,
      payer: notional * annuity * call.price,
      receiver: notional * annuity * put.price
    };
  }

  // ---------- Credit ----------

  // CDS spread. "segments" lists yearly default probabilities [{ until, pd }] sorted by time,
  // each one given no earlier default. Payments fall at the end of each period, defaults half
  // way through it.
  function cdsSpread({ r, recovery, maturity, frequency, segments, continuous }) {
    // Probability of no default up to time t; the last segment also covers later years
    const survival = t => {
      let result = 1;
      let start = 0;
      segments.forEach(({ until, pd }, i) => {
        const end = i === segments.length - 1 ? t : Math.min(t, until);
        const years = Math.max(end - start, 0);
        result *= continuous ? Math.exp(-pd * years) : Math.pow(1 - pd, years);
        start = Math.max(start, end);
      });
      return result;
    };
    const delta = 1 / frequency;
    const periods = [];
    for (let i = 1; i <= Math.round(maturity * frequency); i++) {
      const end = i * delta;
      const middle = end - delta / 2;
      const alive = survival(end);
      const defaults = survival(end - delta) - alive;
      periods.push({ end, middle, alive, defaults, dfEnd: Math.exp(-r * end), dfMiddle: Math.exp(-r * middle) });
    }
    const total = amount => periods.reduce((sum, p) => sum + amount(p), 0);
    const payments = total(p => delta * p.alive * p.dfEnd);
    const accrual = total(p => delta / 2 * p.defaults * p.dfMiddle);
    const payoff = total(p => (1 - recovery) * p.defaults * p.dfMiddle);
    const spread = payoff / (payments + accrual);
    return { delta, periods, payments, accrual, payoff, spread, binarySpread: spread / (1 - recovery) };
  }

  return {
    normalCDF, normalPDF, blackScholes, secondOrderGreeks, impliedVolatility, futuresPrice, black76, discreteDividends, straddle, binary, gap,
    monteCarlo, strategy, fewestSteps, binomialTree, binomialPrice, chooser, chooserGreeks, forwardStart, pvDividends, americanPrice, americanGreeks,
    interpolateRate, swapRate, swaption, cdsSpread
  };
})();
