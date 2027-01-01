// Link that opens a calculator with the values entered by the user. The values are written after
// the "#" of the address, a part that browsers do not send to the server and search engines ignore:
//   /american-calculator.html#aSpot=100&aStrike=95&rows=2:0.5,2:1
// Each field is stored under its id, so changing an id breaks the links already shared.
// - "rows" holds the rows that can be added: values of a row divided by ":", rows by ",".
// - "mode=1" means that the second of two ways to enter the data is open.
// The page marks the button that adds a row with data-share-add, the panel of the second way with
// data-share-panel, and the buttons that open the two ways with data-share-mode="0" and "1".

(function () {
  const ROWS = '.dividend-row, .variable-rate-row, #cds-pd-table tbody tr';
  const MAX_ROWS = 50;
  const isNumber = text => /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text);
  const card = () => document.querySelector('.calculator');
  const fields = () => [...card().querySelectorAll('input[id], select[id]')].filter(field => !field.readOnly);
  const rows = () => [...card().querySelectorAll(ROWS)];
  const cells = row => [...row.querySelectorAll('input')];
  const secondMode = () => {
    const panel = card().querySelector('[data-share-panel]');
    return Boolean(panel) && panel.style.display !== 'none';
  };

  // The address of this page with the current values, or null when no number has been entered
  function link() {
    const numbers = fields().filter(field => field.tagName === 'INPUT').concat(rows().flatMap(cells));
    if (!numbers.some(input => input.value)) return null;
    const parts = fields().map(field => `${field.id}=${field.value}`);
    const filled = rows().map(row => cells(row).map(input => input.value)).filter(values => values.some(Boolean));
    if (filled.length) parts.push(`rows=${filled.map(values => values.join(':')).join(',')}`);
    if (secondMode()) parts.push('mode=1');
    return `${location.origin}${location.pathname}#${parts.join('&')}`;
  }

  // Fills in the values of the address and calculates. Anything that is not a number, or not a
  // choice of the list, is ignored.
  function open() {
    if (!card()) return;
    const values = new URLSearchParams(location.hash.slice(1));
    const known = fields().filter(field => values.has(field.id));
    if (!known.length) return;
    for (const field of known) {
      const value = values.get(field.id);
      const allowed = field.tagName === 'SELECT'
        ? [...field.options].some(option => option.value === value)
        : value === '' || isNumber(value);
      if (allowed) field.value = value;
    }

    const add = card().querySelector('[data-share-add]');
    if (add) {
      const wanted = (values.get('rows') || '').split(',').filter(Boolean).slice(0, MAX_ROWS).map(row => row.split(':'));
      while (rows().length < wanted.length) add.click();
      rows().slice(Math.max(wanted.length, 1)).forEach(row => row.remove());
      rows().forEach((row, i) => cells(row).forEach((input, j) => {
        const value = wanted[i]?.[j] ?? '';
        input.value = isNumber(value) ? value : '';
      }));
    }

    const mode = values.get('mode') === '1';
    if (mode !== secondMode()) card().querySelector(`[data-share-mode="${Number(mode)}"]`)?.click();

    if (link()) card().querySelector('.calculate-btn:not(.secondary)').click();
  }

  async function copy(button) {
    const box = button.closest('.share');
    const status = box.querySelector('.share-status');
    const address = box.querySelector('.share-address');
    const url = link();
    address.hidden = true;
    if (!url) {
      status.textContent = translate('Enter your values first, then copy the link.');
      return;
    }
    // The address bar shows the link too, so the page can be saved among the bookmarks
    history.replaceState(history.state, '', url);
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = translate('Link copied. It opens this page with the same values.');
    } catch {
      // The browser does not allow copying: show the link, already selected
      status.textContent = translate('Copy this link. It opens this page with the same values.');
      address.value = url;
      address.hidden = false;
      address.focus();
      address.select();
    }
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('.share-btn');
    if (button) copy(button);
  });
  document.addEventListener('input', event => {
    // After a change the copied link is no longer the one of the values on the page
    if (!event.target.closest('.calculator') || event.target.closest('.share')) return;
    document.querySelectorAll('.share-status').forEach(status => { status.textContent = ''; });
    document.querySelectorAll('.share-address').forEach(address => { address.hidden = true; });
  });
  window.shareLink = link; // for the CSV file
  document.addEventListener('DOMContentLoaded', open);
  window.addEventListener('hashchange', open);
})();
