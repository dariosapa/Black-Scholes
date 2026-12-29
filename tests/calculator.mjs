// Runs the real code of a calculator page in Node, with a simulated browser page.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = new URL('../', import.meta.url);

export function openCalculator(name) {
  const file = `${name}-calculator.html`;
  const problems = [];
  const console = new VirtualConsole();
  console.on('jsdomError', error => problems.push(error.message));
  const { window } = new JSDOM(readFileSync(fileURLToPath(new URL(file, root)), 'utf8'), {
    url: `https://calculatorblackscholes.com/${file}`,
    runScripts: 'dangerously', // our own pages; external scripts are not downloaded
    virtualConsole: console,
    beforeParse(w) { w.alert = message => problems.push(`alert: ${message}`); }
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
