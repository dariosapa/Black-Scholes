// Payoff charts of the calculators, drawn in the component src/components/PayoffCharts.astro.
// Load it after Chart.js and common.js.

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
      line(area.left, zero, area.right, zero);
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      line(mark, area.top, mark, area.bottom);
      ctx.restore();
    }
  };

  function draw(canvas, { title, name, summary, xTitle = 'Underlying Price at Expiry', grid, mark, payoff, sides = ['Long', 'Short'] }) {
    const datasets = sides.map(side => ({
      label: `${side} ${name}`,
      data: grid.values.map(x => ({ x, y: (side === 'Long' ? 1 : -1) * payoff(x) })),
      borderColor: COLORS[side],
      backgroundColor: COLORS[side],
      borderWidth: 2,
      tension: 0
    }));
    const axis = (text, ticks) => ({
      title: { display: true, text, font: { weight: 'bold', size: 13 }, color: TEXT },
      ticks: { font: { size: 12 }, color: TEXT, maxTicksLimit: 8, maxRotation: 0, ...ticks },
      grid: { color: '#E2E8F0' },
      border: { color: TEXT }
    });
    canvas.setAttribute('aria-label', `${title}: profit and loss by price at expiry. ${summary}.`);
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
              title: items => `Price at expiry: ${items[0].parsed.x.toFixed(2)}`,
              label: item => `${item.dataset.label}: ${item.parsed.y.toFixed(2)}`
            }
          },
          guides: { mark }
        },
        scales: { x: { ...grid.axis, ...axis(xTitle, { stepSize: grid.tickStep }) }, y: axis('Profit / Loss') }
      },
      plugins: [guides]
    });
  }

  // Draws the charts of a section, or a short message when there is no price yet (charts = null).
  // Each chart has: title, name of the position, summary, grid (from payoffGrid), mark (price of
  // the dashed line), payoff (profit of the long position at a price) and,
  // if needed, xTitle and sides (to draw only the long or the short position).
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
      : 'Calculate a price to see the payoff charts.';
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
