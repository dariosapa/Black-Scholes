// Runs the real code of a calculator page in Node, with a simulated browser page.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = new URL('../dist/', import.meta.url);
const shared = name => readFileSync(new URL(name, root), 'utf8');

export function openCalculator(name) {
  const file = name.endsWith('.html') ? name : `${name}-calculator.html`;
  const problems = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => problems.push(error.message));
  const { window } = new JSDOM(readFileSync(fileURLToPath(new URL(file, root)), 'utf8'), {
    url: `https://calculatorblackscholes.com/${file}`,
    runScripts: 'dangerously', // our own pages; external scripts are not downloaded
    virtualConsole: console,
    beforeParse(w) {
      w.alert = message => problems.push(`alert: ${message}`);
      // jsdom does not run external files: load the shared ones the way the page does.
      // "const" stays local to eval, so expose it on the window.
      w.eval(`${shared('formulas.js')}\nwindow.Formulas = Formulas;`);
      w.eval(shared('common.js'));
      w.eval(shared('charts.js'));
      // the chart library is not loaded: a chart visible from the start keeps waiting for it
      w.loadChartLibrary = () => new Promise(() => {});
    }
  });
  const { document } = window;
  return {
    window,
    document,
    set(values) {
      for (const [id, value] of Object.entries(values)) document.getElementById(id).value = String(value);
    },
    run(...functions) {
      for (const name of functions) window[name]();
      if (problems.length) throw new Error(`${file}: ${problems.join('; ')}`);
    },
    read(id) {
      return parseFloat(document.getElementById(id).textContent);
    }
  };
}
