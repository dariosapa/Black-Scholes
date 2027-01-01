// Runs the Python notebooks and compares them with the independent reference and with the calculators.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { openCalculator } from './calculator.mjs';
import * as ref from './reference.mjs';

const folder = new URL('../dist/notebooks/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(`${name}.ipynb`, folder), 'utf8'));
const source = cell => [cell.source].flat().join('');

function run(name, expressions) {
  const file = path => fileURLToPath(new URL(path, import.meta.url));
  const result = spawnSync('python3', [file('run_notebook.py'), file(`../dist/notebooks/${name}.ipynb`)],
    { input: JSON.stringify(expressions), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  return JSON.parse(result.stdout);
}
const python = ({ S, K, T, r, vol }) => [S, K, T, r, vol].join(', ');
const close = (actual, expected, limit, title) => assert.ok(Math.abs(actual - expected) < limit, `${title}: ${actual}, not ${expected}`);

const markets = [
  { S: 100, K: 95, T: 0.75, r: 0.05, vol: 0.25, q: 0.03 }, { S: 1.1, K: 1.2, T: 0.25, r: -0.01, vol: 0.1, q: 0.02 },
  { S: 4000, K: 5000, T: 2, r: 0.02, vol: 0.4, q: 0 }
];

const names = readdirSync(folder).map(file => file.replace('.ipynb', '')).sort();
for (const name of names) {
  test(`Notebook ${name}: the results in the file are those of its code`, () => {
    const cells = read(name).cells.filter(cell => cell.cell_type === 'code');
    const { printed } = run(name, []);
    cells.forEach((cell, i) => {
      const saved = cell.outputs.filter(x => x.output_type === 'stream').map(x => [x.text].flat().join('')).join('');
      assert.equal(printed[i], saved, source(cell).slice(0, 80));
      if (source(cell).includes('plt.show()')) assert.ok(cell.outputs.some(x => x.data?.['image/png']), 'chart missing');
    });
  });

  test(`Notebook ${name}: links and private data`, () => {
    const text = readFileSync(new URL(`${name}.ipynb`, folder), 'utf8');
    const pages = readdirSync(new URL('../dist/', import.meta.url));
    const links = read(name).cells.filter(cell => cell.cell_type === 'markdown').flatMap(cell => [...source(cell).matchAll(/\]\((.*?)\)/g)].map(m => m[1]));
    assert.ok(links.length > 0);
    for (const link of links) {
      assert.ok(link.startsWith('https://calculatorblackscholes.com/'), link);
      assert.ok(pages.includes(link.replace('https://calculatorblackscholes.com/', '') || 'index.html'), link);
    }
    assert.doesNotMatch(text, /\/home\/|\/root\/|\/Users\//, 'path of a computer');
  });
}

test('Notebook black-scholes: prices and Greeks against the reference', () => {
  const { values } = run('black-scholes', markets.flatMap(p => [`black_scholes(${python(p)}, ${p.q})`, `greeks(${python(p)}, ${p.q})`]));
  markets.forEach((p, i) => ['call', 'put'].forEach((type, side) => {
    close(values[2 * i][side], ref.vanilla(type, p), 1e-5 * p.S, `${type} price`);
    const expected = ref.greeks(x => ref.vanilla(type, x), p);
    for (const [name, value] of Object.entries(expected)) close(values[2 * i + 1][side][name], value, 2e-4, `${type} ${name}`);
  }));
});

test('Notebook implied-volatility: volatilities against the reference', () => {
  const quotes = markets.flatMap(p => ['call', 'put'].map(type => ({ p, type, price: ref.vanilla(type, p) })));
  const { values } = run('implied-volatility', [
    ...quotes.map(({ p, type, price }) => `implied_volatility("${type}", ${price}, ${p.S}, ${p.K}, ${p.T}, ${p.r}, ${p.q})`),
    'implied_volatility("call", 101, 100, 100, 1, 0.05)', 'implied_volatility("put", 0, 100, 100, 1, 0.05)'
  ]);
  quotes.forEach(({ p, type }, i) => close(values[i], p.vol, 1e-4, `${type} ${p.K}`));
  assert.deepEqual(values.slice(-2), [null, null]);
});

test('Notebook implied-volatility: the smile is the one of the guide', () => {
  const rows = [...openCalculator('implied-volatility.html').document.querySelector('.numbers').querySelectorAll('tbody tr')]
    .map(row => [...row.children].map(cell => cell.textContent));
  const { values: [quotes, smile] } = run('implied-volatility', ['quotes', 'smile']);
  assert.deepEqual(quotes.map(([K, kind, price], i) => [String(K), kind, price.toFixed(2), `${smile[i][1].toFixed(1)}%`]),
    rows.map(([K, kind, price, vol]) => [K, kind.toLowerCase(), price, vol]));
});

test('Notebook american-options: prices agree with the calculator', () => {
  const { Formulas } = openCalculator('american').window;
  const cases = [
    ['put', { S: 100, K: 100, T: 1, r: 0.05, vol: 0.2 }, []], ['call', { S: 100, K: 95, T: 1, r: 0.05, vol: 0.2 }, [[2, 0.25], [2, 0.75]]],
    ['put', { S: 100, K: 95, T: 1, r: 0.05, vol: 0.2 }, [[2, 0.25], [2, 0.75]]], ['put', { S: 50, K: 60, T: 0.5, r: 0.03, vol: 0.35 }, []],
    ['call', { S: 100, K: 90, T: 0.5, r: 0.02, vol: 0.3 }, [[4, 0.3]]]
  ];
  const { values } = run('american-options', [
    ...cases.map(([type, p, dividends]) => `option("${type}", ${python(p)}, ${JSON.stringify(dividends)})`),
    'option("put", 100, 100, 1, 0.05, 0.2, american=False)'
  ]);
  cases.forEach(([type, p, dividends], i) => {
    const { price } = Formulas.americanPrice(type, { ...p, dividends: dividends.map(([amount, time]) => ({ amount, time })) });
    close(values[i], price, 0.005, `${type} K=${p.K}, ${dividends.length} dividends`);
  });
  close(values.at(-1), ref.vanilla('put', { S: 100, K: 100, T: 1, r: 0.05, vol: 0.2 }), 0.005, 'European put');
});

test('Page of the notebooks: every notebook is there, and the code on the page works', () => {
  const { document } = new JSDOM(readFileSync(new URL('../dist/python.html', import.meta.url), 'utf8')).window;
  assert.deepEqual([...document.querySelectorAll('a[download]')].map(a => a.getAttribute('href')).sort(), names.map(name => `/notebooks/${name}.ipynb`));
  const result = spawnSync('python3', ['-c', document.querySelector('pre').textContent], { encoding: 'utf8' });
  assert.equal(result.stdout, 'Call: 10.4506\nPut:  5.5735\n', result.stderr);
  for (const price of ['10.4506', '5.5735']) assert.ok(document.querySelector('main').textContent.includes(price));
});
