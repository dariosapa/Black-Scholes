// Opens every page at every screen size, fills in the calculators and checks the layout.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const pages = readdirSync(fileURLToPath(new URL('../dist/', import.meta.url)), { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.html'))
  .filter(f => f !== 'widget.html').sort(); // the widget has no menu and no banner: it has its own tests

// Pages with a calculator, in every language
const TRANSLATED = ['de.html', 'de/optionsrechner.html', 'es.html', 'es/calculadora-de-opciones.html'];
const isCalculator = file => file.endsWith('-calculator.html') || file === 'index.html' || TRANSLATED.includes(file);
// A number as it is written in the files and in the code, from a page with the decimal comma
const plain = text => text.trim().replace(/^(-?\d+),(\d+)$/, '$1.$2');

const SIZES = {
  touch: [[320, 568], [360, 800], [390, 844], [430, 932], [844, 390], [768, 1024]],
  // 640x400 is a 1280x800 window zoomed to 200%
  desktop: [[610, 500], [640, 400], [1024, 768], [1280, 800], [1920, 1080]]
};

// Example inputs, chosen from the label of each field
const EXAMPLES = [
  [/aktienkurs/i, 100], [/basispreis/i, 93], [/laufzeit/i, 1], [/zins/i, 5], [/dividende/i, 2],
  [/precio de la acción/i, 100], [/ejercicio/i, 93], [/vencimiento/i, 1], [/tasa/i, 5], [/dividendo/i, 2],
  [/simulations/i, 5000], [/seed/i, 7],
  [/^leg 1 market/i, 9.5], [/^leg 1 strike/i, 93], [/^leg 2 market/i, 2], [/^leg 2 strike/i, 110], [/^leg \d quantity/i, 1],
  [/number of steps/i, 10],   [/shares/i, 50], [/contracts/i, 3], [/market price/i, 14], [/trigger/i, 105], [/strike/i, 93], [/option start/i, 0.5], [/spot|underlying/i, 100], [/choice/i, 0.5], [/recovery/i, 40],
  [/notional|principal/i, 1000000], [/volat/i, 20], [/length/i, 5], [/time to maturity|maturity/i, 1],
  [/dividend yield/i, 2], [/dividend amount/i, 2], [/years to dividend/i, 0.5], [/cash payoff/i, 10],
  [/rate|probability/i, 5], [/years|time/i, 1]
];

const PAYOFF_PAGES = {
  'theory-calculator.html': 93, 'de/optionsrechner.html': 93, 'es/calculadora-de-opciones.html': 93, 'index-options-calculator.html': 93, 'currency-calculator.html': 93,
  'discrete-div-calculator.html': 93, 'futures-options-calculator.html': 93, 'straddle-calculator.html': 93,
  'binary-calculator.html': 93, 'american-calculator.html': 93, 'gap-options-calculator.html': 105,
  'greeks-calculator.html': 93, 'option-strategy-calculator.html': 93
};

// Everything a page needs comes from the site itself. Requests to other servers are stopped and reported.
async function stayLocal(context, outside, hosts = ['127.0.0.1']) {
  await context.route(url => !hosts.includes(url.hostname), route => {
    outside.push(route.request().url());
    return route.abort();
  });
}

// Everything that is wrong with the layout at the current size, as readable sentences
function findProblems({ touch }) {
  const problems = [];
  const all = selector => [...document.querySelectorAll(selector)];
  const box = el => el.getBoundingClientRect();
  const visible = el => box(el).width > 0 && box(el).height > 0 && getComputedStyle(el).visibility !== 'hidden';
  const name = el => el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30) || el.className || el.tagName;
  const width = document.documentElement.clientWidth;

  const extra = document.documentElement.scrollWidth - width;
  if (extra > 0) problems.push(`page scrolls sideways by ${extra}px`);

  const insideScroller = el => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(p).overflowX)) return true;
    }
    return false;
  };
  all('body *').filter(el => visible(el) && !insideScroller(el) && (box(el).right > width + 1 || box(el).left < -1))
    .slice(0, 5).forEach(el => problems.push(`"${name(el)}" crosses the edge of the screen`));

  const bar = box(document.querySelector('.navbar'));
  const items = all('.navbar a, .navbar select').filter(visible);
  items.forEach((el, i) => {
    const a = box(el);
    if (a.top < bar.top - 1 || a.bottom > bar.bottom + 1 || a.right > bar.right + 1) {
      problems.push(`menu item "${name(el)}" is outside the top bar`);
    }
    items.slice(i + 1).forEach(other => {
      const b = box(other);
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
        problems.push(`menu items "${name(el)}" and "${name(other)}" overlap`);
      }
    });
  });

  all('th, td').filter(cell => visible(cell) && cell.scrollWidth > cell.clientWidth + 1)
    .slice(0, 5).forEach(cell => problems.push(`the text of the table cell "${name(cell)}" overflows it`));

  if (touch) {
    all('button, summary, select, input:not([type=checkbox]), .navbar a, .site-footer a, .cta-button, .outline-button, .theory-btn')
      .filter(visible).filter(el => box(el).height < 43.5)
      .forEach(el => problems.push(`"${name(el)}" is only ${Math.round(box(el).height)}px high`));
  }
  all('select, input:not([type=checkbox])').filter(visible)
    .filter(el => parseFloat(getComputedStyle(el).fontSize) < 16)
    .forEach(el => problems.push(`the text of field "${name(el)}" is smaller than 16px`));

  const banner = document.getElementById('cookie-banner');
  if (touch && visible(banner)) {
    const share = Math.round(100 * box(banner).height / innerHeight);
    if (share > 30) problems.push(`the cookie banner covers ${share}% of the screen`);
  }
  return problems;
}

// Clicks on the button and reads the file: a list of tables, each one a list of rows
async function downloadCSV(page, separator = ',') {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.csv-btn').click()]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text.charCodeAt(0), 'mark for UTF-8').toBe(0xFEFF);
  const field = new RegExp(`("(?:[^"]|"")*"|[^${separator}]*)(${separator}|$)`, 'g');
  const row = line => [...line.matchAll(field)].filter(m => m[0] || m.index < line.length)
    .map(m => m[1].replace(/^"|"$/g, '').replaceAll('""', '"'));
  return {
    name: download.suggestedFilename(),
    tables: text.slice(1).trim().split('\r\n\r\n').map(table => table.split('\r\n').map(row))
  };
}

// Links as visitors may have saved them. If one of these fails, links already shared have stopped working.
const SHARED_LINKS = {
  '#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11.6721', '5.4004'],
  'american-calculator.html#aSpot=100&aStrike=95&aTime=1&aRate=5&aVol=20&rows=2:0.25,2:0.75': ['10.8670', '5.1621'],
  'binary-calculator.html#binary-S=100&binary-K=95&binary-Q=20&binary-r=-1&binary-T=1&binary-vol=30': ['10.0009', '10.2001', '61.3190', '38.6810'],
  'binomial-tree-calculator.html#bt-type=call&bt-style=european&bt-spot=100&bt-strike=95&bt-time=0.75&bt-vol=25&bt-rate=5&bt-div=3&bt-steps=4': ['11.8507', '11.6730'],
  'cds-calculator.html#cds-notional=100&cds-rfr=5&cds-recovery=40&cds-maturity=5&cds-interval=2&cds-compounding=continuous&cds-flat-dp=2': ['0.0122', '0.0203 x'],
  'cds-calculator.html#cds-notional=100&cds-rfr=5&cds-recovery=40&cds-maturity=5&cds-interval=1&cds-compounding=discrete&cds-flat-dp=&rows=1:1,3:2,5:3&mode=1': ['0.0132', '0.0221 x'],
  'chooser-options-calculator.html#chooser-spot=100&chooser-strike=95&chooser-T1=0.5&chooser-T2=2&chooser-rate=3&chooser-vol=30&chooser-div=1': ['24.7434', '32.2121'],
  'currency-calculator.html#cSpot=1.25&cStrike=1.30&cRate=4&fcRate=-0.5&cTime=1&cVol=10': ['0.053656', '0.046416'],
  'discrete-div-calculator.html#dSpot=100&dStrike=95&dTime=1&dRate=5&dVol=20&rows=2:0.25,2:0.75': ['10.6394', '4.9077'],
  'forward-start-options-calculator.html#fsS=100&fsX=110&fsStart=1&fsTime=2&fsRate=3&fsVol=30&fsDiv=1': ['8.6886', '16.3556'],
  'futures-calculator.html#future-spot=200&future-rate=3&future-time=2&future-carry=-1': ['216.6574'],
  'futures-options-calculator.html#foSpot=100&foStrike=95&foTime=1&foRate=5&foVol=20&foDiv=1': ['12.6305', '3.9923'],
  'gap-options-calculator.html#gap-S=100&gap-x1=100&gap-x2=90&gap-r=3&gap-q=1&gap-T=1&gap-vol=30': ['12.0123', '10.0518'],
  'index-options-calculator.html#iSpot=4000&iStrike=4100&iTime=0.5&iRate=4&iVol=18&iDiv=1.5': ['179.2671', '227.9695'],
  'monte-carlo-calculator.html#mc-type=put&mc-spot=100&mc-strike=95&mc-time=0.75&mc-vol=25&mc-rate=5&mc-div=3&mc-count=20000&mc-seed=5': ['5.2711', '5.4004'],
  'option-strategy-calculator.html#st-strategy=custom&st-spot=100&st-time=0.5&st-vol=30&st-rate=3&st-div=1&st-type1=stock&st-side1=1&st-qty1=1&st-strike1=&st-price1=98&st-type2=put&st-side2=1&st-qty2=1&st-strike2=95&st-price2=5.5&st-type3=call&st-side3=-1&st-qty3=1&st-strike3=110&st-price3=4&st-type4=&st-side4=1&st-qty4=1&st-strike4=&st-price4=': ['99.5000', '10.5000', '4.5000'],
  'straddle-calculator.html#straddle-spot=100&straddle-strike=95&straddle-time=1&straddle-rate=5&straddle-vol=20': ['17.0597', '-17.0597'],
  'swap-calculator.html#notional=1000&maturity=3&frequency=2&rows=1:3,2:3.5,3:4': ['3.9336%'],
  'swaption-calculator.html#swaption-L=100&swaption-Sk=5&swaption-T=2&swaption-n=5&swaption-vol=25&swaption-m=2&swaption-compounding=continuous&swaption-rate=4&rows=1:3,3:4,7:5&mode=1': ['4.4595', '1.9064'],
  'greeks-calculator.html#gk-type=put&gk-side=-1&gk-contracts=5&gk-size=100&gk-spot=100&gk-strike=95&gk-time=0.75&gk-vol=25&gk-rate=5&gk-div=3': ['5.4004', '-2700.20'],
  'implied-volatility-calculator.html#iv-type=put&iv-price=6.25&iv-spot=100&iv-strike=95&iv-time=0.5&iv-rate=-1&iv-div=2': ['28.8127%', '20.3737'],
  'de.html#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11,6721', '5,4004'],
  'de/optionsrechner.html#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11,6721', '5,4004'],
  'es.html#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11,6721', '5,4004'],
  'es/calculadora-de-opciones.html#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11,6721', '5,4004'],
  'theory-calculator.html#spot=100&strike=95&time=0.75&rate=5&vol=25&div=3': ['11.6721', '5.4004']
};

test('Links already shared keep opening the same calculation', async ({ page }) => {
  await stayLocal(page.context(), []);
  const messages = [];
  page.on('dialog', dialog => { messages.push(dialog.message()); dialog.dismiss(); });
  const calculators = pages.filter(file => file !== 'index.html' && isCalculator(file));
  expect(Object.keys(SHARED_LINKS).map(link => link.split('#')[0] || 'index.html')).toEqual(expect.arrayContaining(calculators));
  for (const [link, results] of Object.entries(SHARED_LINKS)) {
    await page.goto('about:blank');
    await page.goto(`/${link}`);
    await expect(page.locator('.results .price'), link).toHaveText(results);
  }
  expect(messages).toEqual([]);
});

test('A link with values that are not numbers changes nothing', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/american-calculator.html#aSpot=%3Cimg%3E&aStrike=abc&aVol=20&rows=x:y&mode=1&other=1');
  await expect(page.locator('#aSpot')).toHaveValue('100');
  await expect(page.locator('.dividend-row input').first()).toHaveValue('');
  await expect(page.locator('.results .price')).toHaveText(['10.4506', '6.0905']);
  // another link opened from the same page
  await page.evaluate(() => { location.hash = 'aSpot=110&rows=2:0.5'; });
  await expect(page.locator('#aSpot')).toHaveValue('110');
  await expect(page.locator('.dividend-row input').first()).toHaveValue('2');
});

test('CSV file for a language with the decimal comma', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'it-IT' });
  await stayLocal(context, []);
  const page = await context.newPage();
  await page.goto('/american-calculator.html#aSpot=100.5&aStrike=95&aTime=1&aRate=5&aVol=20&rows=2:0.25');
  await page.locator('#decline-all').click();
  const { tables: [, inputs, results] } = await downloadCSV(page, ';');
  expect(inputs[1]).toEqual(['Spot Price', '100,5']);
  expect(inputs.at(-1)).toEqual(['Years to Dividend 1', '0,25']);
  const [call] = await page.locator('.results .price').allTextContents();
  expect(results[1]).toEqual(['American Call', call.replace('.', ',')]);
  await context.close();
});

test('No CSV file when the values are wrong or missing', async ({ page }) => {
  await stayLocal(page.context(), []);
  const unwanted = [];
  page.on('dialog', dialog => { unwanted.push(dialog.message()); dialog.dismiss(); });
  page.on('download', download => unwanted.push(download.suggestedFilename()));
  for (const file of pages.filter(isCalculator)) {
    await page.goto(`/${file}`);
    if (await page.locator('#decline-all').isVisible()) await page.locator('#decline-all').click();
    for (const field of await page.locator('.calculator input[type=number]:visible').all()) await field.fill('');
    await page.locator('.csv-btn').click();
    await expect(page.locator('.share-status'), file).toHaveText(/^(No file saved|Keine Datei gespeichert|No se ha guardado ningún archivo)\. \S/);
  }
  expect(unwanted).toEqual([]);
});

test('The CSV file follows the values on the page, not the last calculation', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/theory-calculator.html');
  await page.locator('#decline-all').click();
  await page.locator('#spot').fill('110');
  const { tables: [, inputs, results] } = await downloadCSV(page);
  expect(inputs[1]).toEqual(['Spot Price', '110']);
  expect(results[1]).toEqual(['Call Option', await page.locator('#callPrice').textContent()]);
  expect(results[1][1]).not.toBe('5.3231');
});

test('Choosing a strategy fills in the legs, and changing a leg makes it your own', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/option-strategy-calculator.html');
  await page.locator('#decline-all').click();
  await expect(page.locator('#stGraph canvas')).toBeVisible();
  await page.locator('#st-strategy').selectOption('iron-condor');
  await expect(page.locator('[data-strike]:visible')).toHaveCount(4);
  await expect(page.locator('#st-strike1')).toHaveValue('85');
  await expect(page.locator('#st-note')).toContainText('You receive');
  await page.locator('#st-strategy').selectOption('covered-call');
  await expect(page.locator('[data-strike]:visible')).toHaveCount(1);
  await page.locator('#st-type1').selectOption('');
  await expect(page.locator('#st-strategy')).toHaveValue('custom');
  await page.locator('.calculate-btn').click();
  await expect(page.locator('#st-loss')).toHaveText('Unlimited');
  // a result without a limit is not an error for the CSV file
  const { tables: [, , results] } = await downloadCSV(page);
  expect(results[3]).toEqual(['Maximum Loss', 'Unlimited']);
});

for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1280, 800]]) {
  test(`The widget inside the page of another site, ${width}x${height}`, async ({ page }) => {
    const outside = [];
    await stayLocal(page.context(), outside, ['127.0.0.1', 'localhost']);
    await page.setViewportSize({ width, height });
    await page.goto('/embed.html');
    const code = await page.locator('#embed-code').inputValue();
    expect(code).toContain('https://calculatorblackscholes.com/widget.html#spot=100&amp;strike=100&amp;time=1&amp;vol=20&amp;rate=5&amp;div=0"');
    // the code as a site would use it, with the address of the site under test
    const { origin } = new URL(page.url());
    const local = code.replace('https://calculatorblackscholes.com', origin).replace('spot=100', 'spot=110');
    for (const [html, tall] of [[local, 680], [local.replace('div=0', 'div=0&amp;greeks=0').replace('height="680"', 'height="485"'), 485]]) {
      // "localhost" is another site for the browser, although the server is the same
      await page.goto(`${origin.replace('127.0.0.1', 'localhost')}/about.html`);
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:16px"><h1>My page</h1>${html}<p>More text</p>`);
      const frame = page.frameLocator('iframe');
      await page.locator('iframe').scrollIntoViewIfNeeded(); // it loads only when it is about to be seen
      await expect(frame.locator('#callPrice')).toHaveText('17.6630');
      await expect(frame.locator('#greeks')).toBeVisible({ visible: tall === 680 });
      const layout = await frame.locator('body').evaluate(() => {
        const all = selector => [...document.querySelectorAll(selector)];
        return {
          sideways: document.documentElement.scrollWidth - innerWidth,
          hidden: document.querySelector('main').getBoundingClientRect().height - innerHeight,
          small: all('input, button, a').filter(el => el.getBoundingClientRect().height < 43.5).map(el => el.id),
          text: all('input').filter(el => parseFloat(getComputedStyle(el).fontSize) < 16).map(el => el.id),
          cut: all('label, h1, .price').filter(el => el.scrollWidth > el.clientWidth).map(el => el.textContent)
        };
      });
      expect(layout.hidden, 'content taller than the frame').toBeLessThanOrEqual(0);
      expect({ ...layout, hidden: 0 }).toEqual({ sideways: 0, hidden: 0, small: [], text: [], cut: [] });
      await expect(frame.locator('.source a')).toHaveAttribute('href', '/#spot=110&strike=100&time=1&rate=5&vol=20&div=0');
      await expect(frame.locator('.source a')).toHaveAttribute('target', '_blank');
      await frame.locator('#spot').fill('');
      await frame.locator('.calculate-btn').click();
      await expect(frame.locator('#message')).toContainText('greater than zero');
      await expect(frame.locator('.results')).toBeHidden();
    }
    expect(await page.context().cookies(), 'cookies').toEqual([]);
    expect(outside, 'requests to other servers').toEqual([]);
  });
}

test('The code of the widget follows the chosen values', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/embed.html');
  await page.locator('#decline-all').click();
  const code = page.locator('#embed-code');
  const preview = page.frameLocator('#embed-preview');
  await page.locator('#em-strike').fill('95');
  await page.locator('#em-rate').fill('-1');
  await page.locator('#em-div').fill('');
  await expect(code).toHaveValue(/#spot=100&amp;strike=95&amp;time=1&amp;vol=20&amp;rate=-1".*height="680"/);
  await page.locator('#embed-preview').scrollIntoViewIfNeeded();
  await expect(preview.locator('#strike')).toHaveValue('95');
  await expect(preview.locator('#callPrice')).toHaveText('9.9922');
  await page.locator('#em-greeks').selectOption('0');
  await expect(code).toHaveValue(/greeks=0".*height="485"/);
  await expect(preview.locator('#greeks')).toBeHidden();
  await page.locator('#copy-code').click();
  await expect(page.locator('#copy-status')).toHaveText(/Code copied|The code is selected/);
});

const SPOKEN = {
  German: {
    file: 'de/optionsrechner.html', locale: 'de', show: 'Diagramme anzeigen', hide: 'Diagramme ausblenden',
    summary: 'Basispreis 105,00 · Break-even 110,32 · Prämie 5,32', x: 'Aktienkurs bei Verfall', y: 'Gewinn / Verlust',
    inputs: ['Eingabe', 'Wert'], results: ['Ergebnis', 'Wert'], call: 'Call-Option', put: 'Put-Option', greeks: ['Grieche', 'Call', 'Put'],
    message: 'Bitte geben Sie Aktienkurs, Basispreis, Laufzeit und Volatilität größer als null ein.'
  },
  Spanish: {
    file: 'es/calculadora-de-opciones.html', locale: 'es', show: 'Mostrar gráficos', hide: 'Ocultar gráficos',
    summary: 'Ejercicio 105,00 · Punto muerto 110,32 · Prima 5,32', x: 'Precio de la acción al vencimiento', y: 'Ganancia / Pérdida',
    inputs: ['Dato', 'Valor'], results: ['Resultado', 'Valor'], call: 'Opción call', put: 'Opción put', greeks: ['Griega', 'call', 'put'],
    message: 'Introduzca un precio de la acción, un precio de ejercicio, un vencimiento y una volatilidad mayores que cero.'
  }
};
for (const [language, words] of Object.entries(SPOKEN)) {
  test(`The ${language} calculator speaks ${language}, also in its charts and files`, async ({ page }) => {
    await stayLocal(page.context(), []);
    await page.goto(`/${words.file}`);
    await page.locator('#decline-all').click();
    await page.getByRole('button', { name: words.show }).click();
    await expect(page.getByRole('button', { name: words.hide })).toBeVisible();
    await expect(page.locator('#vanillaGraph canvas').first()).toBeVisible();
    await expect(page.locator('.chart-summary').first()).toHaveText(words.summary);
    const chart = await page.evaluate(() => {
      const { options } = Chart.getChart(document.querySelector('#vanillaGraph canvas'));
      return {
        x: options.scales.x.title.text, y: options.scales.y.title.text, locale: options.locale,
        label: options.plugins.tooltip.callbacks.label({ dataset: { label: 'Long Call' }, parsed: { y: -5.3231 } })
      };
    });
    expect(chart).toEqual({ x: words.x, y: words.y, locale: words.locale, label: 'Long Call: -5,32' });
    const { tables } = await downloadCSV(page);
    expect(tables[1][0]).toEqual(words.inputs);
    expect(tables[2]).toEqual([words.results, [words.call, '5.3231'], [words.put, '9.2390']]);
    expect(tables[3][0]).toEqual(words.greeks);
    expect(tables[3][1]).toEqual(['Delta', '0.4434', '-0.5466']);
    await page.locator('#spot').fill('');
    await page.locator('.calculate-btn').click();
    await expect(page.locator('#message')).toHaveText(words.message);
  });
}

test('From one language to the other, on a phone', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.setViewportSize({ width: 320, height: 568 });
  for (const [english, german, spanish] of [['/', '/de.html', '/es.html'], ['/theory-calculator.html', '/de/optionsrechner.html', '/es/calculadora-de-opciones.html']]) {
    await page.goto(english);
    if (await page.locator('#decline-all').isVisible()) await page.locator('#decline-all').click();
    await page.getByRole('link', { name: 'Deutsch' }).click();
    await expect(page).toHaveURL(url => url.pathname === german);
    await page.getByRole('link', { name: 'Español' }).click();
    await expect(page).toHaveURL(url => url.pathname === spanish);
    await page.locator('.navbar').getByRole('link', { name: 'English' }).click();
    await expect(page).toHaveURL(url => url.pathname === english);
  }
});

for (const path of ['/wrong.html', '/de/wrong/page']) {
  test(`A wrong address, ${path}, shows the page of the site`, async ({ page }) => {
    const outside = [];
    await stayLocal(page.context(), outside);
    const failed = [];
    page.on('response', response => { if (response.status() >= 400) failed.push(new URL(response.url()).pathname); });
    const response = await page.goto(path);
    expect(response.status()).toBe(404);
    await expect(page.locator('h1')).toHaveText('Page Not Found');
    await page.locator('#decline-all').click();
    await page.locator('main .main-link').click();
    await expect(page.locator('#callPrice')).toHaveText('10.4506');
    expect(failed, 'only the address itself is missing').toEqual([path]);
    expect(outside).toEqual([]);
  });
}

// The cookie policy says that nothing but the choice itself is saved without consent
for (const [choice, loads, act] of [
  ['no choice', false, async () => {}],
  ['Decline All', false, page => page.locator('#decline-all').click()],
  ['Accept All', true, page => page.locator('#accept-all').click()],
  ['settings saved without statistics', false, async page => {
    await page.locator('#cookie-settings').click();
    await expect(page.locator('#cookie-modal input')).toHaveCount(1);
    await page.locator('#save-settings').click();
  }],
  ['settings saved with statistics', true, async page => {
    await page.locator('#cookie-settings').click();
    await page.locator('#toggle-statistics').check();
    await page.locator('#save-settings').click();
  }]
]) {
  test(`Cookies, ${choice}: Google Analytics ${loads ? 'loads' : 'does not load'}`, async ({ page }) => {
    const outside = [];
    await stayLocal(page.context(), outside);
    await page.goto('/cookie-policy.html');
    await act(page);
    if (choice !== 'no choice') await expect(page.locator('#cookie-banner')).toBeHidden();
    await expect(page.locator('#cookie-modal')).toBeHidden();
    await page.waitForTimeout(300);
    expect(outside.map(url => new URL(url).hostname)).toEqual(loads ? ['www.googletagmanager.com'] : []);
    const names = (await page.context().cookies()).map(cookie => cookie.name);
    expect(names.filter(name => name !== 'cookie_consent')).toEqual([]);
  });
}

test('Cookies, withdrawing the consent stops Google Analytics and deletes its cookies', async ({ page, baseURL }) => {
  // the site on a domain, because Google Analytics saves its cookies for the whole domain
  const site = 'https://www.site.test';
  const scripts = [];
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === site) return route.fulfill({ response: await page.request.get(baseURL + url.pathname) });
    scripts.push(url.hostname);
    return route.abort();
  });
  const cookie = (name, domain, value = 'GA1.1.1.1') => ({ name, value, domain, path: '/' });
  await page.context().addCookies([
    cookie('_ga', '.site.test'), cookie('_ga_R83ENCYEQN', '.site.test'), cookie('_ga', 'www.site.test'), cookie('_game', '.site.test'),
    cookie('cookie_consent', 'www.site.test', encodeURIComponent('{"statistics":true}'))
  ]);
  const names = async () => (await page.context().cookies()).map(({ name }) => name).filter(name => name !== 'cookie_consent').sort();
  const choose = async statistics => {
    await page.locator('.site-footer .cookie-settings-link').click();
    await page.locator('#toggle-statistics').setChecked(statistics);
    await page.locator('#save-settings').click();
  };
  await page.goto(`${site}/cookie-policy.html`);
  await expect(page.locator('#cookie-banner')).toBeHidden();
  expect(await names()).toEqual(['_ga', '_ga', '_ga_R83ENCYEQN', '_game']);
  expect(scripts).toEqual(['www.googletagmanager.com']);
  await Promise.all([page.waitForEvent('load'), choose(false)]); // the page opens again, without the script
  await expect(page.locator('#cookie-banner')).toBeHidden();
  expect(await names(), 'only the cookies of Google Analytics are deleted').toEqual(['_game']);
  expect(scripts, 'not loaded again').toHaveLength(1);
  await choose(true);
  await expect.poll(() => scripts.length).toBe(2);
  await choose(true);
  await page.waitForTimeout(300);
  expect(scripts, 'loaded once in a page').toHaveLength(2);
});

test('Cookies, a choice saved before the settings changed is still valid', async ({ page, baseURL }) => {
  const outside = [];
  await stayLocal(page.context(), outside);
  const value = statistics => encodeURIComponent(JSON.stringify({ preferences: true, statistics, marketing: true }));
  for (const statistics of [false, true]) {
    await page.context().addCookies([{ name: 'cookie_consent', value: value(statistics), url: baseURL }]);
    await page.goto('/cookie-policy.html');
    await expect(page.locator('#cookie-banner')).toBeHidden();
    await page.locator('.site-footer .cookie-settings-link').click();
    await expect(page.locator('#toggle-statistics')).toBeChecked({ checked: statistics });
    expect(outside.length).toBe(statistics ? 1 : 0);
  }
});

test('The answers of the exercises are hidden until asked', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/learn.html');
  await page.locator('#decline-all').click();
  const answer = page.locator('details p').first();
  await expect(answer).toBeHidden();
  await page.locator('summary').first().press('Enter');
  await expect(answer).toBeVisible();
});

test('A box of the binomial tree shows its calculation, by click and from the keyboard', async ({ page }) => {
  await stayLocal(page.context(), []);
  await page.goto('/binomial-tree-calculator.html');
  await page.locator('#decline-all').click();
  const detail = page.locator('#bt-detail');
  await expect(detail).toContainText('Today, stock price 100.0000.');
  await page.locator('[data-node="2-0"]').click();
  await expect(detail).toContainText('Exercising is better: the put is worth 20.6213.');
  await expect(page.locator('.tree line.next')).toHaveCount(2);
  await page.locator('[data-node="3-1"]').press('Enter');
  await expect(detail).toContainText('The put pays 100.0000 − 89.0947 = 10.9053.');
  // the chosen box stays chosen when the window changes size
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.tree-node.selected')).toHaveAttribute('data-node', '3-1');
});

for (const file of pages) {
  for (const [kind, sizes] of Object.entries(SIZES)) {
    test(`${file} on ${kind} screens`, async ({ browser, browserName }) => {
      const touch = kind === 'touch';
      const context = await browser.newContext({
        viewport: { width: sizes[0][0], height: sizes[0][1] },
        hasTouch: touch,
        // Firefox has no mobile emulation
        ...(browserName === 'firefox' ? {} : { isMobile: touch })
      });
      const outside = [];
      await stayLocal(context, outside);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => { errors.push(`message box: ${dialog.message()}`); dialog.dismiss(); });

      const checkSizes = async state => {
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          // two frames, so that the layout and the charts follow the new size
          await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
          await expect(async () => {
            expect(await page.evaluate(findProblems, { touch }), `${state} at ${width}x${height}`).toEqual([]);
          }).toPass({ timeout: 2000, intervals: [100] }).catch(async () => {
            expect.soft(await page.evaluate(findProblems, { touch }), `${state} at ${width}x${height}`).toEqual([]);
          });
        }
      };

      await page.goto(`/${file}`);
      await page.evaluate(() => document.fonts.ready);
      await checkSizes('first visit');

      await page.locator('#decline-all').click();
      await expect(page.locator('#cookie-banner')).toBeHidden();

      if (isCalculator(file)) {
        const fields = page.locator('.calculator input[type=number]:visible');
        for (const field of await fields.all()) {
          const label = await field.evaluate(el => el.getAttribute('aria-label') || el.labels[0]?.textContent || '');
          const example = EXAMPLES.find(([pattern]) => pattern.test(label));
          expect(example, `no example value for the field "${label}" of ${file}`).toBeTruthy();
          await field.fill(String(example[1]));
        }
        await page.locator('.calculate-btn:not(.secondary)').click();
        for (const button of await page.locator('main .toggle-btn[aria-expanded]').all()) {
          // some pages open with a section already visible
          if (await button.getAttribute('aria-expanded') === 'false') await button.click();
          await expect(button).toHaveText(/^(Hide|Ocultar)|ausblenden$/);
        }
        // the charts appear when their library has been downloaded
        for (const canvas of await page.locator('main canvas').all()) await expect(canvas).toBeVisible();
        const results = await page.locator('.results .price').allTextContents();
        for (const text of results) expect(parseFloat(text), `result "${text}"`).not.toBe(0);

        if (PAYOFF_PAGES[file]) {
          const strike = PAYOFF_PAGES[file];
          const charts = await page.evaluate(() => [...document.querySelectorAll('canvas')].map(canvas => {
            const chart = Chart.getChart(canvas);
            return chart && {
              id: canvas.id,
              readable: chart.options.plugins.tooltip.enabled,
              prices: chart.getDatasetMeta(0).data.map((point, i) => chart.getDatasetMeta(0)._parsed[i].x)
            };
          }));
          for (const chart of charts) {
            expect(chart, 'chart not drawn').toBeTruthy();
            expect(chart.readable, `${chart.id}: values readable by touch`).toBe(true);
            expect(chart.prices, `${chart.id}: the strike is a point of the line`).toContain(strike);
          }
        }

        // the link with the values opens the same calculation in a new page
        await page.locator('.share-btn').click();
        await expect(page.locator('.share-status')).toHaveText(/this page with the same values|diese Seite mit denselben Werten|esta página con los mismos valores/);
        const copy = await context.newPage();
        copy.on('pageerror', error => errors.push(error.message));
        copy.on('dialog', dialog => { errors.push(`message box: ${dialog.message()}`); dialog.dismiss(); });
        await copy.goto(page.url());
        await expect(copy.locator('.results .price')).toHaveText(results.map(text => text.trim()));
        const inputs = opened => opened.locator('.calculator input:not(.share-address), .calculator select')
          .evaluateAll(all => all.map(input => input.value));
        expect(await inputs(copy), 'values of the shared link').toEqual(await inputs(page));
        await copy.close();

        // the CSV file holds the values, the results and the points of the charts
        const { name, tables } = await downloadCSV(page);
        expect(name).toBe(['index.html', 'de.html', 'es.html'].includes(file) ? 'black-scholes-calculator.csv' : file.replace(/.*\//, '').replace('.html', '.csv'));
        expect(tables[0][1][1], 'link in the CSV file').toBe(page.url());
        const [, inputTable, resultTable] = tables;
        const written = await page.locator('.calculator input:not(.share-address):visible, .calculator select:visible')
          .evaluateAll(all => all.map(field => (field.options ? field.selectedOptions[0].textContent : field.value)));
        expect(inputTable.slice(1).map(row => row[1]), 'values in the CSV file').toEqual(written);
        expect(resultTable.slice(1, results.length + 1).map(row => row[1]), 'results in the CSV file')
          .toEqual(results.map(text => plain(text.replace(/%| x/, ''))));
        const drawn = await page.evaluate(() => [...document.querySelectorAll('main canvas')].map(canvas =>
          // "+ 0" turns -0 into 0
          Chart.getChart(canvas).data.datasets.map(line => [line.label, ...line.data.map(point => Number(point.y.toFixed(6)) + 0)])));
        if (drawn.length) {
          // charts with different horizontal axes have a table each, at the end of the file
          const columns = [];
          for (let t = tables.length - 1; columns.length < drawn.flat().length; t--) {
            const chartTable = tables[t].slice(1); // without the title
            columns.unshift(...chartTable[0].slice(1).map((label, i) => [label, ...chartTable.slice(1).map(row => Number(row[i + 1]))]));
          }
          expect(columns, 'charts in the CSV file').toEqual(drawn.flat());
        }
        await checkSizes('with results');
      }

      expect(errors, 'JavaScript errors').toEqual([]);
      expect(outside, 'requests to other servers').toEqual([]);
      await context.close();
    });
  }
}
