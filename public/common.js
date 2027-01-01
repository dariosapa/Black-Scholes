// Shared behaviour of the calculator pages. A page that has content to draw when a section
// opens defines renderSection(sectionId).

// Texts in the language of the page. The pages that are not in English write their translations in
// window.PAGE_TEXTS, by English text. {name} is the place of a value.
function translate(text, values = {}) {
  const translated = (window.PAGE_TEXTS || {})[text] ?? text;
  return translated.replace(/\{(\w+)\}/g, (place, name) => values[name] ?? place);
}
// Numbers with the decimal mark of the language, which is the translation of "."
function localDecimals(text) {
  const mark = translate('.');
  return mark === '.' ? String(text) : String(text).replace(/(\d)\.(?=\d)/g, `$1${mark}`);
}

function toggleSection(sectionId, button) {
  const section = document.getElementById(sectionId);
  const show = section.style.display !== 'block';
  section.style.display = show ? 'block' : 'none';
  button.classList.toggle('active', show);
  button.setAttribute('aria-expanded', String(show));
  button.textContent = button.textContent.replace(translate(show ? 'Show' : 'Hide'), translate(show ? 'Hide' : 'Show'));
  if (show && typeof renderSection === 'function') renderSection(sectionId);
}

// Shortcuts for the calculators: value of a field, text or steps of a result
function number(id) {
  return parseFloat(document.getElementById(id).value);
}
function setText(id, text) {
  document.getElementById(id).textContent = localDecimals(text);
}
function setHTML(id, html) {
  document.getElementById(id).innerHTML = localDecimals(html);
}

// Explains in the page why the values cannot be used, and removes the results of the previous
// calculation. "steps" are the ids of the sections with the calculation steps.
function showProblem(text, steps) {
  document.querySelectorAll('.calculator .price').forEach(el => { el.textContent = '–'; });
  for (const id of steps) setHTML(id, '<p class="empty-note">Calculate a price to see the steps.</p>');
  setText('message', text);
  document.getElementById('message').hidden = false;
}

// Reads the dividend rows. Rows that cannot be used are counted, so the user can be told.
function readDividends(containerId, T) {
  const dividends = [];
  let ignored = 0;
  document.querySelectorAll(`#${containerId} .dividend-row`).forEach(row => {
    const amountText = row.querySelector('.dividend-amount').value;
    const timeText = row.querySelector('.dividend-time').value;
    const amount = parseFloat(amountText);
    const time = parseFloat(timeText);
    if (amount > 0 && time > 0 && time <= T) dividends.push({ amount, time });
    else if (amount !== 0 && (amountText !== '' || timeText !== '')) ignored++;
  });
  dividends.sort((a, b) => a.time - b.time);
  return { dividends, ignored };
}
function ignoredDividends(count) {
  return count === 0 ? '' :
    `${count === 1 ? '1 dividend was' : count + ' dividends were'} ignored: enter a positive amount and a date between 0 and the option's maturity.`;
}

// Greeks of an option, in the elements named after a prefix, e.g. callDelta
function setGreeks(prefix, option) {
  for (const name of ['Delta', 'Gamma', 'Vega', 'Theta', 'Rho']) {
    setText(prefix + name, option[name.toLowerCase()].toFixed(4));
  }
}

// When a new calculation changes the results, refresh the sections that are already open.
(function () {
  const results = () => [...document.querySelectorAll('.results .price')].map(el => el.textContent).join('|');
  let before = '';
  document.addEventListener('click', event => {
    if (event.target.closest('.calculate-btn')) before = results();
  }, true);
  document.addEventListener('click', event => {
    if (!event.target.closest('.calculate-btn') || typeof renderSection !== 'function') return;
    if (results() === before) return;
    document.querySelectorAll('.toggle-btn[aria-expanded="true"]').forEach(button => {
      renderSection(button.getAttribute('aria-controls'));
    });
  });
})();
