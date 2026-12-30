// Charts of the calculators, drawn in the component src/components/PayoffCharts.astro.
// Load it after Chart.js.

// Rounds a step up to 1, 2 or 5 times a power of ten
function niceStep(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find(m => m * power >= value * (1 - 1e-9)) * power;
}

// Prices for the horizontal axis of a payoff chart. The range covers the spot price, the
// strikes and the breakevens. Strikes and breakevens are exact points of the line, so a
// kink falls on its strike. When the payoff jumps at a price, "jump" adds a point on each side
// of it, so that the line is vertical there. "axis" holds the matching settings of the Chart.js axis.
function payoffGrid(spot, strikes, breakevens = [], jump) {
  const marks = strikes.concat(breakevens).filter(x => x > 0);
  const lowest = Math.max(0, Math.min(spot * 0.5, ...strikes.map(k => k * 0.5), ...marks.map(x => x * 0.9)));
  const highest = Math.max(spot * 1.5, ...strikes.map(k => k * 1.5), ...marks.map(x => x * 1.1));
  const step = niceStep((highest - lowest) / 8);
  const min = Math.floor(lowest / step) * step;
  // even number of steps, with a label every two
  const max = min + 2 * step * Math.ceil((highest - min) / (2 * step) - 1e-9);
  const points = marks.slice();
  if (jump) points.push(jump * (1 - 1e-6), jump * (1 + 1e-6));
  for (let i = 0; i <= 100; i++) points.push(min + (max - min) * i / 100);
  const values = [...new Set(points)].filter(x => x >= min && x <= max).sort((a, b) => a - b);
  return { values, tickStep: 2 * step, axis: { type: 'linear', min, max } };
}

// Defaults for every chart: values can be read by touching anywhere on the chart
if (window.Chart) {
  Object.assign(Chart.defaults.interaction, { mode: 'index', axis: 'x', intersect: false });
  Object.assign(Chart.defaults.elements.point, { radius: 0, hoverRadius: 5 });
  Object.assign(Chart.defaults.plugins.legend.labels, { usePointStyle: true, pointStyle: 'line' });
  Chart.defaults.font.family = "'Inter', sans-serif";
  Chart.defaults.color = '#1E293B';
}

(function () {
  const TEXT = '#1E293B';
  const COLORS = { Long: 'hsl(220, 90%, 56%)', Short: 'hsl(10, 85%, 52%)' };

  // Solid line on zero profit and dashed vertical line on the strike
  const guides = {
    id: 'guides',
    beforeDatasetsDraw(chart, args, options) {
      const { ctx, chartArea: area, scales } = chart;
      const line = (x1, y1, x2, y2) => {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };
      const zero = scales.y.getPixelForValue(0);
      const mark = scales.x.getPixelForValue(options.mark);
      ctx.save();
      ctx.strokeStyle = TEXT;
      ctx.lineWidth = 1.5;
      if (zero >= area.top && zero <= area.bottom) line(area.left, zero, area.right, zero);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      line(mark, area.top, mark, area.bottom);
      ctx.restore();
    }
  };

  function draw(canvas, chart) {
    const {
      title, summary, grid, mark, xTitle = 'Underlying Price at Expiry', yTitle = 'Profit / Loss',
      pointTitle = x => `Price at expiry: ${x.toFixed(2)}`
    } = chart;
    const datasets = linesOf(chart).map(({ label, color, value }) => ({
      label,
      data: grid.values.map(x => ({ x, y: value(x) })),
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      tension: 0
    }));
    const axis = (text, ticks) => ({
      title: { display: true, text, font: { weight: 'bold', size: 13 }, color: TEXT },
      ticks: { font: { size: 12 }, color: TEXT, maxTicksLimit: 8, maxRotation: 0, ...ticks },
      grid: { color: '#E2E8F0' },
      border: { color: TEXT }
    });
    canvas.setAttribute('aria-label', `${title}. ${yTitle} by ${xTitle.toLowerCase()}. ${summary}.`);
    return new Chart(canvas, {
      type: 'line',
      data: { datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          title: { display: true, text: title, font: { weight: 'bold', size: 16 }, color: TEXT },
          tooltip: {
            callbacks: {
              title: items => pointTitle(items[0].parsed.x),
              label: item => `${item.dataset.label}: ${item.parsed.y.toFixed(2)}`
            }
          },
          guides: { mark }
        },
        scales: { x: { ...grid.axis, ...axis(xTitle, { stepSize: grid.tickStep }) }, y: axis(yTitle) }
      },
      plugins: [guides]
    });
  }

  // Lines of a chart: the given ones, or the long and short position on the same payoff
  function linesOf({ lines, name, payoff, sides = ['Long', 'Short'] }) {
    if (lines) return lines.map((line, i) => ({ ...line, color: Object.values(COLORS)[i] }));
    return sides.map(side => ({
      label: `${side} ${name}`,
      color: COLORS[side],
      value: x => (side === 'Long' ? 1 : -1) * payoff(x)
    }));
  }

  // Draws the charts of a section, or a short message when there is no price yet (charts = null).
  // Each chart has: title, summary, grid (from payoffGrid), mark (price of the dashed line) and
  // - name of the position and payoff (profit of the long position at a price), with sides to draw
  //   only the long or the short one; or lines, a list of { label, value (function of the price) };
  // - xTitle, yTitle and pointTitle (text of a point) when they differ from a profit at expiry.
  window.showPayoffCharts = function (sectionId, charts) {
    const section = document.getElementById(sectionId);
    const canvases = [...section.querySelectorAll('canvas')];
    const loaded = typeof Chart !== 'undefined';
    if (loaded) canvases.forEach(canvas => Chart.getChart(canvas)?.destroy());
    const ready = Boolean(charts) && loaded;
    const empty = section.querySelector('.charts-empty');
    empty.hidden = ready;
    empty.textContent = charts
      ? 'The charts could not be loaded. Check your connection and reload the page.'
      : 'Calculate a price to see the charts.';
    section.querySelector('.charts-content').hidden = !ready;
    if (!ready) return;
    charts.forEach((chart, i) => {
      draw(canvases[i], chart);
      section.querySelectorAll('.chart-summary')[i].textContent = chart.summary;
    });
  };

  // The two charts of a call and a put with the same strike. "center" is the price the axis is built around.
  window.callAndPutPayoffs = function ({ center, strike, call, put, prefix = '', xTitle }) {
    const grid = payoffGrid(center, [strike], [strike + call, strike - put]);
    const chart = (name, premium, breakeven, payoff) => ({
      title: `${prefix} ${name} Payoff`.trim(),
      name,
      summary: `Strike ${strike.toFixed(2)} · Breakeven ${breakeven.toFixed(2)} · Premium ${premium.toFixed(2)}`,
      xTitle,
      grid,
      mark: strike,
      payoff: x => payoff(x) - premium
    });
    return [
      chart('Call', call, strike + call, x => Math.max(x - strike, 0)),
      chart('Put', put, strike - put, x => Math.max(strike - x, 0))
    ];
  };
})();
