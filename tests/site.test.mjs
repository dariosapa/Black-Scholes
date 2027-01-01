// Checks what search engines and social networks read: titles, descriptions, addresses,
// main headings, sharing image, sitemap and links between pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const site = 'https://calculatorblackscholes.com/';
const files = readdirSync(root, { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.html')).sort();
const languageOf = file => file.match(/^(de|es)(\.html$|\/)/)?.[1] ?? 'en';
const address = file => site + (file === 'index.html' ? '' : file);
const WITHOUT_GUIDE = ['greeks-calculator.html', 'binomial-tree-calculator.html', 'option-strategy-calculator.html',
  'monte-carlo-calculator.html'];
const seen = { title: new Map(), description: new Map() };

for (const file of files) {
  test(`${file}: head, heading and links`, () => {
    const html = readFileSync(root + file, 'utf8');
    const { document } = new JSDOM(html).window;
    const one = (selector, attribute) => {
      const found = document.querySelectorAll(selector);
      assert.equal(found.length, 1, `${selector} appears ${found.length} times`);
      return attribute ? found[0].getAttribute(attribute) : found[0].textContent;
    };
    assert.match(html, /^<!doctype html>/i);
    assert.equal(document.documentElement.lang, languageOf(file));
    assert.ok(!html.includes('www.calculatorblackscholes.com'), 'address with www');

    const title = one('head > title');
    const description = one('meta[name=description]', 'content');
    assert.ok(title.length <= 60, `title of ${title.length} characters`);
    assert.ok(description.length <= 155, `description of ${description.length} characters`);
    for (const [kind, text] of Object.entries({ title, description })) {
      assert.ok(!seen[kind].has(text), `same ${kind} as ${seen[kind].get(text)}`);
      seen[kind].set(text, file);
    }
    assert.equal(one('link[rel=canonical]', 'href'), address(file));
    assert.equal(one('meta[property="og:url"]', 'content'), address(file));
    const image = one('meta[property="og:image"]', 'content');
    assert.ok(image.startsWith(site) && existsSync(root + image.slice(site.length)), `missing image ${image}`);

    one('h1');
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) JSON.parse(script.textContent);

    const links = [...document.querySelectorAll('a[href]')].map(a => new URL(a.getAttribute('href'), address(file)))
      .filter(url => url.href.startsWith(site)).map(url => url.pathname.slice(1) || 'index.html');
    for (const link of links) assert.ok(existsSync(root + link), `broken link to ${link}`);
    if (file.endsWith('-calculator.html') && !WITHOUT_GUIDE.includes(file)) {
      assert.ok(links.includes(file.replace('-calculator', '')), 'no link to the guide');
    }
    if (files.includes(file.replace('.html', '-calculator.html'))) {
      assert.ok(links.includes(file.replace('.html', '-calculator.html')), 'no link to the calculator');
    }
  });
}

test('The text of the guides is in the page, without JavaScript', () => {
  for (const file of files.filter(f => files.includes(f.replace('.html', '-calculator.html')))) {
    const { document } = new JSDOM(readFileSync(root + file, 'utf8')).window;
    const words = document.querySelector('main').textContent.trim().split(/\s+/).length;
    assert.ok(words > 300, `${file} has only ${words} words`);
    assert.ok(document.querySelectorAll('main h2').length >= 5, `${file} has too few sections`);
  }
});

test('No file is heavy enough to slow down a page', () => {
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true }).filter(f => f.isFile())) {
    const size = statSync(`${file.parentPath}/${file.name}`).size;
    assert.ok(size <= 500_000, `${file.name} weighs ${Math.round(size / 1000)} KB`);
  }
});

test('Every translated page points to the others, and back', () => {
  const alternates = file => Object.fromEntries([...new JSDOM(readFileSync(root + file, 'utf8')).window.document.querySelectorAll('link[rel=alternate][hreflang]')]
    .map(link => [link.hreflang, link.getAttribute('href')]));
  const translated = files.filter(file => languageOf(file) !== 'en');
  assert.ok(translated.length >= 4);
  const pairs = new Set();
  for (const file of translated) {
    const versions = alternates(file);
    assert.equal(versions[languageOf(file)], address(file));
    assert.equal(versions['x-default'], versions.en);
    for (const [language, url] of Object.entries(versions)) {
      const other = url.replace(site, '') || 'index.html';
      pairs.add(other);
      if (language !== 'x-default') assert.equal(languageOf(other), language);
      assert.deepEqual(alternates(other), versions, `${other} and ${file}`);
    }
  }
  for (const file of files) if (!pairs.has(file)) assert.deepEqual(alternates(file), {}, file);
});

test('The scripts of the translated pages have all their texts', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const scripts = ['common', 'share', 'export', 'charts'].map(name => read(`../public/${name}.js`))
    .concat(['HomeScript', 'VanillaScript'].map(name => read(`../src/components/${name}.astro`))).join('\n');
  const keys = [...scripts.matchAll(/translate\((?:show \? )?'([^']+)'(?: : '([^']+)')?/g)].flatMap(m => [m[1], m[2]]).filter(Boolean);
  assert.ok(keys.length > 25);
  for (const file of files.filter(f => languageOf(f) !== 'en')) {
    const texts = JSON.parse(read(`../dist/${file}`).match(/window\.PAGE_TEXTS = (\{.*?\});<\/script>/)[1]);
    for (const key of keys) assert.ok(texts[key], `${file}: "${key}"`);
  }
});

test('The cookie policy lists the cookies that the site uses, and no others', () => {
  const { document } = new JSDOM(readFileSync(root + 'cookie-policy.html', 'utf8')).window;
  const script = readFileSync(root + 'cookie-consent.js', 'utf8');
  const [, analytics] = script.match(/gtag\/js\?id=G-(\w+)/);
  const listed = [...document.querySelectorAll('tbody td:nth-child(4) strong')].map(name => name.textContent);
  assert.deepEqual(listed, ['cookie_consent', '_ga', `_ga_${analytics}`]);
  assert.match(script, /setCookie\('cookie_consent', .*, 365\)/);
  assert.equal(script.match(/https:\/\/[^/']+/g).join(), 'https://www.googletagmanager.com');
});

test('The legal pages do not name services that the site does not have', () => {
  for (const file of ['privacy.html', 'cookie-policy.html', 'terms.html']) {
    const text = new JSDOM(readFileSync(root + file, 'utf8')).window.document.querySelector('main').textContent;
    assert.doesNotMatch(text, /newsletter|subscri|personali[sz]ed|facebook/i, file);
  }
});

test('The widget is hidden from search engines, has no cookies and links to the source', () => {
  const html = readFileSync(root + 'widget.html', 'utf8');
  const { document } = new JSDOM(html).window;
  assert.equal(document.querySelector('meta[name=robots]').content, 'noindex');
  assert.ok(!/cookie|localStorage/i.test(html), 'cookies');
  assert.equal(document.querySelector('.source a').getAttribute('href'), '/');
  const server = readFileSync(new URL('../vercel.json', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /x-frame-options|frame-ancestors/i, 'other sites could not show the widget');
});

test('The page for wrong addresses is hidden from search engines and works from any folder', () => {
  const { document } = new JSDOM(readFileSync(root + '404.html', 'utf8')).window;
  assert.equal(document.querySelector('meta[name=robots]').content, 'noindex');
  const addresses = [...document.querySelectorAll('[href], [src]')].map(el => el.getAttribute('href') ?? el.getAttribute('src'));
  for (const url of addresses) assert.match(url, /^(\/|#|https:)/, `${url} depends on the folder`);
});

test('The sitemap lists every page once', () => {
  const listed = [...readFileSync(root + 'sitemap.xml', 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  assert.deepEqual(listed.sort(), files.filter(file => !['widget.html', '404.html'].includes(file)).map(address).sort());
});

test('Calculators take every formula from formulas.js', () => {
  for (const file of files.filter(f => f.endsWith('-calculator.html'))) {
    const html = readFileSync(root + file, 'utf8');
    assert.ok(/<script defer src="\/formulas\.js"><\/script>/.test(html), `${file} does not load formulas.js`);
    assert.ok(/\bFormulas\.\w+\(/.test(html), `${file} does not use the shared formulas`);
    assert.doesNotMatch(html, /function (normalCDF|normalPDF|blackScholes|\w*Greeks)\((?!\))[^)]*\bT\b|0\.2316419/, `${file} has its own formula`);
  }
});
