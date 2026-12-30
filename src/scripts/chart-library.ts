// The parts of Chart.js that the calculators use. The page downloads them for its first chart.
import { Chart, Legend, LinearScale, LineController, LineElement, PointElement, Title, Tooltip } from 'chart.js';

Chart.register(Legend, LinearScale, LineController, LineElement, PointElement, Title, Tooltip);

// Values can be read by touching anywhere on the chart
Object.assign(Chart.defaults.interaction, { mode: 'index', axis: 'x', intersect: false });
Object.assign(Chart.defaults.elements.point, { radius: 0, hoverRadius: 5 });
Object.assign(Chart.defaults.plugins.legend.labels, { usePointStyle: true, pointStyle: 'line' });
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.color = '#1E293B';

(window as { Chart?: typeof Chart }).Chart = Chart;
