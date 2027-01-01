// Downloads a CSV file with the values, the results, the Greeks and the data of the charts of a
// calculator. It calculates again first, so the results always belong to the values on the page.
// A page can add its own tables with a global variable "details": a list of { title, head, rows }.

(function () {
  // Spreadsheets split columns and read decimals as in the language of the user: where the decimal
  // mark is a comma, columns are divided by semicolons.
  const COMMA = (1.1).toLocaleString(navigator.language).includes(',');
  const SEPARATOR = COMMA ? ';' : ',';
  const PAGE_NUMBER = /^(-?\d+),(\d+)$/;
  const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

  function cell(value) {
    // six decimals are enough, and hide the rounding of the computer (0.30000000000000004)
    // results are written with the decimal mark of the page
    const text = typeof value === 'number' ? String(Number(value.toFixed(6)))
      : String(value ?? '').replace(PAGE_NUMBER, translate('.') === ',' ? '$1.$2' : '$&');
    if (NUMBER.test(text)) return COMMA ? text.replace('.', ',') : text;
    return /[",;\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  const textOf = element => element.textContent.replace(/\s+/g, ' ').trim();
  const labelOf = field => field.getAttribute('aria-label') || textOf(field.labels[0]);

  function inputs(card) {
    const inRow = field => field.closest('.dividend-row, .variable-rate-row, #cds-pd-table');
    const visible = field => field.getClientRects().length > 0;
    const rows = [...card.querySelectorAll('input[id], select[id]')]
      .filter(field => visible(field) && !field.readOnly && !inRow(field))
      .map(field => [labelOf(field), field.tagName === 'SELECT' ? textOf(field.selectedOptions[0]) : field.value]);
    card.querySelectorAll('.dividend-row, .variable-rate-row, #cds-pd-table tbody tr').forEach((row, i) => {
      const cells = [...row.querySelectorAll('input')];
      if (!visible(row) || !cells.some(input => input.value)) return;
      cells.forEach(input => rows.push([`${labelOf(input)} ${i + 1}`, input.value]));
    });
    return { head: [translate('Input'), translate('Value')], rows };
  }

  function results(card) {
    const rows = [...card.querySelectorAll('.results .result-card')].map(result => {
      const [, value, unit] = textOf(result.querySelector('.price')).match(/^(\S+?)(%| x)?$/) || [];
      return [textOf(result.querySelector('h3')) + (unit === '%' ? ' (%)' : ''), value];
    });
    const note = card.querySelector('.result-note');
    if (note && textOf(note)) rows.push([translate('Note'), textOf(note)]);
    return { head: [translate('Result'), translate('Value')], rows };
  }

  function greeks(card) {
    const names = ['Delta', 'Gamma', 'Vega', 'Theta', 'Rho'];
    const table = card.querySelector('.greeks-table');
    if (table) {
      // names without their Greek letter
      const rows = [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(textOf))
        .map(([name, ...values]) => [name.replace(/ [\u0370-\u03FF]$/, ''), ...values]);
      const note = card.querySelector('.greeks-units');
      if (note) rows.push([translate('Units'), textOf(note)]);
      return [{ head: [...table.querySelectorAll('thead th')].map(textOf), rows }];
    }
    const columns = [...card.querySelectorAll('.greeks-column')];
    if (!columns.length) return [];
    const head = [translate('Greek'), ...columns.map(column => textOf(column.querySelector('h3')).replace(translate(' Greeks'), ''))];
    const values = columns.map(column => [...column.querySelectorAll('.price')].map(textOf));
    const rows = names.map((name, i) => [name, ...values.map(column => column[i])]);
    const units = card.querySelector('.greeks-units');
    if (units) rows.push([translate('Units'), textOf(units)]);
    return [{ head, rows }];
  }

  // Tables among the calculation steps. A unit written in every cell of a column goes to its title.
  function steps(card) {
    return [...card.querySelectorAll('.calculations table')].filter(table => !table.closest('#cds-annual-mode')).map(table => {
      const rows = [...table.querySelectorAll('tbody tr')].map(row => [...row.children].map(textOf));
      const head = [...table.querySelectorAll('thead th')].map(textOf)
        .map((title, i) => title + (rows.every(row => / s$/.test(row[i])) ? ', multiple of s' : ''));
      const title = table.previousElementSibling;
      return { title: title ? textOf(title) : '', head, rows: rows.map(row => row.map(text => text.replace(/ s$/, ''))) };
    });
  }

  // Points of the charts. Charts with the same prices on the horizontal axis share one table.
  function charts(list) {
    const tables = [];
    for (const chart of list) {
      const { title, head, rows } = chartTable(chart);
      const same = tables.find(table => table.grid === chart.grid && table.head[0] === head[0]);
      if (!same) {
        tables.push({ grid: chart.grid, title, head, rows });
        continue;
      }
      if (same.title !== title) same.title = translate('Charts');
      same.head.push(...head.slice(1));
      same.rows.forEach((row, i) => row.push(...rows[i].slice(1)));
    }
    return tables;
  }

  // Calculates again. Returns the message of the calculator when it refuses the values.
  function recalculate(card) {
    const original = window.alert;
    let problem = '';
    window.alert = message => { problem = String(message).replace(/^Error: /, ''); };
    try {
      card.querySelector('.calculate-btn:not(.secondary)').click();
    } finally {
      window.alert = original;
    }
    const message = card.querySelector('.calculator-message.error:not([hidden])');
    const prices = [...card.querySelectorAll('.results .price')].map(textOf);
    if (!problem && prices.some(text => !/\d|Unlimited/.test(text))) {
      problem = message ? textOf(message) : translate('Please check the values.');
    }
    return problem;
  }

  function save(name, text) {
    const link = document.createElement('a');
    // the mark at the beginning tells spreadsheets that the text is in UTF-8
    link.href = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  function download(button) {
    const card = button.closest('.calculator');
    const box = button.closest('.share');
    const status = box.querySelector('.share-status');
    box.querySelector('.share-address').hidden = true;
    const problem = recalculate(card);
    if (problem) {
      status.textContent = translate('No file saved. {problem}', { problem });
      return;
    }
    const tables = [
      { head: [translate('Calculator'), textOf(document.querySelector('h1'))], rows: [[translate('Link'), shareLink()]] },
      inputs(card), results(card), ...greeks(card), ...steps(card),
      ...(typeof details !== 'undefined' && details ? details : []),
      ...(typeof payoffs !== 'undefined' && payoffs ? charts(payoffs) : [])
    ];
    const lines = tables.map(({ title, head, rows }) => [...(title ? [[title]] : []), head, ...rows]
      .map(row => row.map(cell).join(SEPARATOR)).join('\r\n'));
    const page = location.pathname.split('/').pop().replace(/\.html$/, '');
    save(`${!page || ['index', 'de', 'es'].includes(page) ? 'black-scholes-calculator' : page}.csv`, `${lines.join('\r\n\r\n')}\r\n`);
    status.textContent = translate('CSV file saved. You can open it with any spreadsheet.');
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('.csv-btn');
    if (button) download(button);
  });
})();
