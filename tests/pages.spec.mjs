// Opens every page at every screen size, fills in the calculators and checks the layout.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const require = createRequire(import.meta.url);
const pages = readdirSync(fileURLToPath(new URL('../dist/', import.meta.url))).filter(f => f.endsWith('.html')).sort();

const SIZES = {
  touch: [[320, 568], [360, 800], [390, 844], [430, 932], [844, 390], [768, 1024]],
  // 640x400 is a 1280x800 window zoomed to 200%
  desktop: [[640, 400], [1024, 768], [1280, 800], [1920, 1080]]
};

// Example inputs, chosen from the label of each field
const EXAMPLES = [
  [/moneyness/i, 105], [/strike/i, 93], [/option start/i, 0.5], [/spot|underlying/i, 100], [/choice/i, 0.5], [/recovery/i, 40],
  [/notional|principal/i, 1000000], [/volat/i, 20], [/length/i, 5], [/time to maturity|maturity/i, 1],
  [/dividend yield/i, 2], [/dividend amount/i, 2], [/years to dividend/i, 0.5], [/cash payoff/i, 10],
  [/rate|probability/i, 5], [/years|time/i, 1]
];

const PAYOFF_PAGES = {
  'theory-calculator.html': 93, 'index-options-calculator.html': 93, 'currency-calculator.html': 93,
  'discrete-div-calculator.html': 93, 'futures-options-calculator.html': 93, 'straddle-calculator.html': 93,
  'binary-calculator.html': 93, 'american-calculator.html': 93, 'gap-options-calculator.html': 105
};

// External files come from pinned packages: results do not depend on other servers
async function useLocalFiles(context) {
  const chart = join(dirname(require.resolve('chart.js')), 'chart.umd.min.js');
  const font = weight => require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff2`);
  await context.route(url => url.hostname !== '127.0.0.1', async route => {
    const url = route.request().url();
    if (url.includes('/npm/chart.js')) return route.fulfill({ path: chart, contentType: 'text/javascript' });
    if (url.includes('fonts.googleapis.com/css')) {
      const css = [400, 600, 800].map(w =>
        `@font-face{font-family:Inter;font-weight:${w};src:url(https://fonts.gstatic.com/${w}.woff2) format('woff2')}`).join('');
      return route.fulfill({ body: css, contentType: 'text/css' });
    }
    const weight = url.match(/gstatic\.com\/(\d+)\.woff2/);
    if (weight) return route.fulfill({ path: font(weight[1]), headers: { 'Access-Control-Allow-Origin': '*' } });
    return route.abort();
  });
  await context.route('**/*.mp4', route => route.abort());
  await context.route('**/api/log-consent', route => route.fulfill({ status: 204 }));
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

  if (touch) {
    all('button, select, input:not([type=checkbox]), .navbar a, .site-footer a, .cta-button, .outline-button, .theory-btn')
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
      await useLocalFiles(context);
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

      if (file.endsWith('-calculator.html')) {
        const fields = page.locator('main input[type=number]:visible');
        for (const field of await fields.all()) {
          const label = await field.evaluate(el => (el.labels[0]?.textContent || '') + (el.getAttribute('aria-label') || ''));
          const example = EXAMPLES.find(([pattern]) => pattern.test(label));
          expect(example, `no example value for the field "${label}" of ${file}`).toBeTruthy();
          await field.fill(String(example[1]));
        }
        await page.getByRole('button', { name: /^Calculate/ }).click();
        for (const button of await page.locator('main .toggle-btn[aria-expanded]').all()) {
          await button.click();
          await expect(button).toHaveText(/^Hide/);
        }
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
        await checkSizes('with results');
      }

      expect(errors, 'JavaScript errors').toEqual([]);
      await context.close();
    });
  }
}
