// Charts of the calculators, drawn in the component src/components/PayoffCharts.astro.
// It uses Chart.js, which the component downloads for the first chart.

// Rounds a step up to 1, 2 or 5 times a power of ten
function niceStep(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 5, 10].find(m => m * power >= value * (1 - 1e-9)) * power;
}

// Prices for the horizontal axis of a payoff chart. The range covers the spot price, the
// strikes and the breakevens. Strikes and breakevens are exact points of the line, so a
// kink falls on its strike. When the payoff jumps at a price, "jump" adds a point on each side
// of it, so that the line is vertical there. "width" is the distance from the spot price and the
// strikes to the ends of the axis, as a share of the price. "axis" holds the matching settings of the Chart.js axis.
function payoffGrid(spot, strikes, breakevens = [], jump, width = 0.5) {
  const marks = strikes.concat(breakevens).filter(x => x > 0);
  const lowest = Math.max(0, Math.min(spot * (1 - width), ...strikes.map(k => k * (1 - width)), ...marks.map(x => x * (1 - width / 5))));
  const highest = Math.max(spot * (1 + width), ...strikes.map(k => k * (1 + width)), ...marks.map(x => x * (1 + width / 5)));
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
      if (options.mark !== undefined) {
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        line(mark, area.top, mark, area.bottom);
      }
      ctx.restore();
    }
  };

  function draw(canvas, chart) {
    const {
      title, summary, grid, mark, xTitle = translate('Underlying Price at Expiry'), yTitle = translate('Profit / Loss'),
      digits = 2,
      pointTitle = x => translate('Price at expiry: {price}', { price: x.toFixed(digits) })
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
    canvas.setAttribute('aria-label', translate('{title}. {y} by {x}. {summary}.', { title, y: yTitle, x: xTitle.toLowerCase(), summary }));
    return new Chart(canvas, {
      type: 'line',
      data: { datasets },
      options: {
        ...(translate('.') === '.' ? {} : { locale: document.documentElement.lang }),
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          title: { display: true, text: title, font: { weight: 'bold', size: 16 }, color: TEXT },
          tooltip: {
            callbacks: {
              title: items => localDecimals(pointTitle(items[0].parsed.x)),
              label: item => localDecimals(`${item.dataset.label}: ${item.parsed.y.toFixed(digits)}`)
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
    if (lines) return lines.map((line, i) => ({ color: Object.values(COLORS)[i], ...line }));
    return sides.map(side => ({
      label: `${side} ${name}`,
      color: COLORS[side],
      value: x => (side === 'Long' ? 1 : -1) * payoff(x)
    }));
  }

  // The points of a chart as a table, for the CSV file: prices in the first column, then one column for each line
  window.chartTable = function (chart) {
    const lines = linesOf(chart);
    return {
      title: chart.yTitle || translate('Profit / Loss'),
      head: [chart.xTitle || translate('Underlying Price at Expiry'), ...lines.map(line => line.label)],
      rows: chart.grid.values.map(x => [x, ...lines.map(line => line.value(x))])
    };
  };

  // Draws the charts of a section, or a short message when there is no price yet (charts = null).
  // Each chart has: title, summary, grid (from payoffGrid), mark (price of the dashed line, if any) and
  // - name of the position and payoff (profit of the long position at a price), with sides to draw
  //   only the long or the short one; or lines, a list of { label, value (function of the price) },
  //   with a color from the third line on;
  // - xTitle, yTitle and pointTitle (text of a point) when they differ from a profit at expiry;
  // - digits, the decimals of the values, for small prices such as exchange rates.
  window.showPayoffCharts = function (sectionId, charts) {
    const section = document.getElementById(sectionId);
    const empty = section.querySelector('.charts-empty');
    const content = section.querySelector('.charts-content');
    const message = text => {
      empty.textContent = text;
      empty.hidden = !text;
      content.hidden = Boolean(text);
    };
    section.charts = charts;
    if (!charts) return message(translate('Calculate a price to see the charts.'));
    const show = () => {
      if (section.charts !== charts) return; // a newer calculation has taken its place
      message('');
      section.querySelectorAll('canvas').forEach((canvas, i) => {
        Chart.getChart(canvas)?.destroy();
        draw(canvas, charts[i]);
      });
      section.querySelectorAll('.chart-summary').forEach((summary, i) => {
        summary.textContent = localDecimals(charts[i].summary);
      });
    };
    if (window.Chart) return show();
    message(translate('Loading the charts…'));
    window.loadChartLibrary().then(show).catch(() => {
      message(translate('The charts could not be loaded. Check your connection and reload the page.'));
    });
  };

  // The two charts of a call and a put with the same strike. "center" is the price the axis is built around.
  window.callAndPutPayoffs = function ({ center, strike, call, put, prefix = '', xTitle, digits = 2, width }) {
    const grid = payoffGrid(center, [strike], [strike + call, strike - put], undefined, width);
    const chart = (name, premium, breakeven, payoff) => ({
      title: `${prefix} ${name} Payoff`.trim(),
      name,
      summary: translate('Strike {strike} · Breakeven {breakeven} · Premium {premium}', {
        strike: strike.toFixed(digits), breakeven: breakeven.toFixed(digits), premium: premium.toFixed(digits)
      }),
      digits,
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
