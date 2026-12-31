# Tests

The tests read the built site in `dist/`, so build it first. GitHub Actions runs them on every pull request and on every change to `main`.

- `formulas.test.mjs` runs the real code of the calculators and compares prices and Greeks with
  independent values from `reference.mjs`. Errors already planned for a later step are marked as
  known: they are reported as TODO, and the test fails as soon as one is fixed, so that its mark is removed.
- `site.test.mjs` checks titles, descriptions, addresses, headings, sharing image, sitemap and links, and
  that calculators take every formula from `formulas.js` and that no file is too heavy.
- `pages.spec.mjs` opens every page at every screen size in Chromium, Firefox and WebKit (the engine
  of Safari) and checks sideways scrolling, top bar, touch targets, field text, cookie banner, payoff
  charts, JavaScript errors and requests to other servers. It also opens the links that visitors copy from a
  calculator, and one saved link for each calculator: they must keep working when the pages change.
  The CSV file of each calculator must hold the values, the results and the points of the charts on the page.

```
npm ci && npm run build
cd tests
npm ci
npx playwright install
npm test
```
