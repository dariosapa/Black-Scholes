// Shared behaviour of the calculator pages: "Show / Hide" sections and payoff charts.
// Load it after Chart.js and before the page's own script. A page that has content to
// draw when a section opens defines renderSection(sectionId).

function toggleSection(sectionId, button) {
  const section = document.getElementById(sectionId);
  const show = section.style.display !== 'block';
  section.style.display = show ? 'block' : 'none';
  button.classList.toggle('active', show);
  button.setAttribute('aria-expanded', String(show));
  button.textContent = button.textContent.replace(show ? 'Show' : 'Hide', show ? 'Hide' : 'Show');
  if (show && typeof renderSection === 'function') renderSection(sectionId);
}

// Shortcuts for the calculators: value of a field, text or steps of a result
function number(id) {
  return parseFloat(document.getElementById(id).value);
}
function setText(id, text) {
  document.getElementById(id).textContent = text;
}
function setHTML(id, html) {
  document.getElementById(id).innerHTML = html;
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

// Rounds a step up to 1, 2 or 5 times a power of ten
function niceStep(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find(m => m * power >= value * (1 - 1e-9)) * power;
}

// Prices for the horizontal axis of a payoff chart. The range covers the spot price, the
// strikes and the breakevens. Strikes and breakevens are exact points of the line, so a
// kink falls on its strike. "axis" holds the matching settings of the Chart.js axis.
function payoffGrid(spot, strikes, breakevens = []) {
  const marks = strikes.concat(breakevens).filter(x => x > 0);
  const lowest = Math.max(0, Math.min(spot * 0.5, ...strikes.map(k => k * 0.5), ...marks.map(x => x * 0.9)));
  const highest = Math.max(spot * 1.5, ...strikes.map(k => k * 1.5), ...marks.map(x => x * 1.1));
  const step = niceStep((highest - lowest) / 8);
  const min = Math.floor(lowest / step) * step;
  // even number of steps, with a label every two
  const max = min + 2 * step * Math.ceil((highest - min) / (2 * step) - 1e-9);
  const points = marks.slice();
  for (let i = 0; i <= 100; i++) points.push(min + (max - min) * i / 100);
  const values = [...new Set(points)].filter(x => x >= min && x <= max).sort((a, b) => a - b);
  return { values, tickStep: 2 * step, axis: { type: 'linear', min, max } };
}

// Defaults for every chart: values can be read by touching anywhere on the chart
if (window.Chart) {
  const format = x => (Math.abs(x) < 5e-5 ? 0 : x).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.abs(x) < 10 ? 4 : 2
  });
  Object.assign(Chart.defaults.interaction, { mode: 'index', axis: 'x', intersect: false });
  Object.assign(Chart.defaults.elements.point, { radius: 0, hoverRadius: 5 });
  Object.assign(Chart.defaults.plugins.legend.labels, { usePointStyle: true, pointStyle: 'line' });
  Chart.defaults.font.family = "'Inter', sans-serif";
  Chart.defaults.color = '#1E293B';
  Object.assign(Chart.defaults.plugins.tooltip.callbacks, {
    title: items => items.length ? `Price: ${format(Number(items[0].label.replace(/,/g, '')) || items[0].parsed.x)}` : '',
    label: item => `${item.dataset.label}: ${format(item.parsed.y)}`
  });
}
