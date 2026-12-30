// Serves the shared styles at /common.css for the pages in public/ that are not built by Astro yet.
import styles from '../styles/common.css?raw';

export const GET = () => new Response(styles, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
