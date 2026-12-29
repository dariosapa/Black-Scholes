// Independent reference values. Nothing here is copied from the calculators:
// prices use textbook formulas with a normal CDF obtained by numerical integration,
// Greeks are numerical derivatives of those prices.

const density = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

export function N(x) {
  const steps = 400; // Simpson's rule from 0 to x
  const h = x / steps;
  let sum = density(0) + density(x);
  for (let i = 1; i < steps; i++) sum += density(i * h) * (i % 2 ? 4 : 2);
  return 0.5 + sum * h / 3;
}

const d = (F, K, T, vol) => {
  const sd = vol * Math.sqrt(T);
  const d1 = Math.log(F / K) / sd + sd / 2;
  return [d1, d1 - sd];
};

// European option on an asset with forward price F
const onForward = (type, F, K, T, r, vol) => {
  const [d1, d2] = d(F, K, T, vol);
  const w = type === 'call' ? 1 : -1;
  return Math.exp(-r * T) * w * (F * N(w * d1) - K * N(w * d2));
};

export const vanilla = (type, { S, K, T, r, vol, q = 0 }) =>
  onForward(type, S * Math.exp((r - q) * T), K, T, r, vol);

export const black76 = (type, { F, K, T, r, vol }) => onForward(type, F, K, T, r, vol);

const presentValue = (dividends, r) => dividends.reduce((s, [amount, time]) => s + amount * Math.exp(-r * time), 0);

export const discreteDividends = (type, { S, dividends, ...rest }) =>
  vanilla(type, { ...rest, S: S - presentValue(dividends, rest.r) });

export const straddle = p => vanilla('call', p) + vanilla('put', p);

export function binary(kind, type, { S, K, T, r, vol, Q }) {
  const [d1, d2] = d(S * Math.exp(r * T), K, T, vol);
  const w = type === 'call' ? 1 : -1;
  return kind === 'cash' ? Q * Math.exp(-r * T) * N(w * d2) : S * N(w * d1);
}

// Pays S - x1 (call) or x1 - S (put) when S ends beyond x2
export function gap(type, { S, x1, x2, T, r, vol, q }) {
  const [d1, d2] = d(S * Math.exp((r - q) * T), x2, T, vol);
  const w = type === 'call' ? 1 : -1;
  return w * (S * Math.exp(-q * T) * N(w * d1) - x1 * Math.exp(-r * T) * N(w * d2));
}

// At T1 the holder picks a call or a put, both with strike K and expiry T2.
// By put-call parity this is a call to T2 plus a put to T1 with an adjusted strike.
export function chooser({ S, K, T1, T2, r, vol, q }) {
  const wait = T2 - T1;
  return vanilla('call', { S, K, T: T2, r, vol, q })
    + Math.exp(-q * wait) * vanilla('put', { S, K: K * Math.exp(-(r - q) * wait), T: T1, r, vol, q });
}

// The same price from its definition: the average of max(call, put) over the price at T1
export function chooserByIntegration({ S, K, T1, T2, r, vol, q }) {
  const steps = 4000;
  const h = 16 / steps;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const z = -8 + i * h;
    const s = S * Math.exp((r - q - vol * vol / 2) * T1 + vol * Math.sqrt(T1) * z);
    const p = { S: s, K, T: T2 - T1, r, vol, q };
    sum += Math.max(vanilla('call', p), vanilla('put', p)) * density(z) * h;
  }
  return Math.exp(-r * T1) * sum;
}

// The strike is set at T1 as alpha times the stock price of that day: average of the
// option prices at T1 over all the possible stock prices.
export function forwardStart(type, { S, alpha, T1, T2, r, vol, q }) {
  const steps = 200;
  const h = 16 / steps;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const z = -8 + i * h;
    const s = S * Math.exp((r - q - vol * vol / 2) * T1 + vol * Math.sqrt(T1) * z);
    sum += vanilla(type, { S: s, K: alpha * s, T: T2 - T1, r, vol, q }) * density(z) * h;
  }
  return Math.exp(-r * T1) * sum;
}

// Greeks in the units used on the site: vega and rho per percentage point, theta per year.
// "spot" and "times" name the inputs to move; all the times shrink together for theta.
export function greeks(price, p, { spot = 'S', times = ['T'] } = {}) {
  const move = changes => price({ ...p, ...changes });
  const slope = (key, h) => (move({ [key]: p[key] + h }) - move({ [key]: p[key] - h })) / (2 * h);
  const h = p[spot] * 1e-3;
  const later = t => Object.fromEntries(times.map(key => [key,
    Array.isArray(p[key]) ? p[key].map(([amount, time]) => [amount, time - t]) : p[key] - t]));
  const dt = 1e-4;
  return {
    Delta: slope(spot, h / 10),
    Gamma: (move({ [spot]: p[spot] + h }) - 2 * move({}) + move({ [spot]: p[spot] - h })) / (h * h),
    Vega: slope('vol', 1e-4) / 100,
    Theta: (move(later(dt)) - move(later(-dt))) / (2 * dt),
    Rho: slope('r', 1e-4) / 100
  };
}

// ---------- Rates and credit ----------

const interpolate = (curve, t) => {
  if (t <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [t0, r0] = curve[i - 1];
    const [t1, r1] = curve[i];
    if (t <= t1) return r0 + (r1 - r0) * (t - t0) / (t1 - t0);
  }
  return curve.at(-1)[1];
};

// Par rate = (1 - last discount factor) / annuity, zero rates compounded once a year
export function swapRate({ maturity, frequency, curve }) {
  const factor = t => (1 + interpolate(curve, t)) ** -t;
  let annuity = 0;
  for (let i = 1; i <= maturity * frequency; i++) annuity += factor(i / frequency) / frequency;
  return (1 - factor(maturity)) / annuity;
}

export function swaption(type, { notional, strike, vol, T, length, frequency, rate, curve, continuous }) {
  const factor = t => curve ? Math.exp(-interpolate(curve, t) * t)
    : continuous ? Math.exp(-rate * t) : (1 + rate / frequency) ** (-frequency * t);
  let annuity = 0;
  for (let i = 1; i <= length * frequency; i++) annuity += factor(T + i / frequency) / frequency;
  const forward = (factor(T) - factor(T + length)) / annuity;
  return notional * annuity * black76(type === 'payer' ? 'call' : 'put', { F: forward, K: strike, T, r: 0, vol });
}

// Defaults happen half way through each period. "survival" gives the probability of
// no default up to time t.
export function cdsSpread({ r, recovery, maturity, frequency, survival }) {
  let payments = 0;
  let payoff = 0;
  let accrual = 0;
  for (let i = 1; i <= maturity * frequency; i++) {
    const end = i / frequency;
    const start = end - 1 / frequency;
    const middle = Math.exp(-r * (start + end) / 2);
    const defaults = survival(start) - survival(end);
    payments += survival(end) * Math.exp(-r * end) / frequency;
    payoff += (1 - recovery) * defaults * middle;
    accrual += defaults * middle / (2 * frequency);
  }
  return payoff / (payments + accrual);
}
