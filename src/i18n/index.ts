// Languages of the site. The English text is the key of every translation: a page in English needs nothing.
import { de } from './de';
import { es } from './es';

interface Dictionary {
  name: string;
  home: string;
  // Texts written by the components, and texts written by the scripts in public/
  page: Record<string, string>;
  script: Record<string, string>;
}
const dictionaries: Record<string, Dictionary> = { de, es };

// Pages that exist in more than one language. The English one is the version for everybody else.
const translatedPages: Record<string, string>[] = [
  { en: '/', de: '/de.html', es: '/es.html' },
  { en: '/theory-calculator.html', de: '/de/optionsrechner.html', es: '/es/calculadora-de-opciones.html' }
];

// Everything a component needs to know about the language of the page it is in
export function texts(url: URL) {
  const path = url.pathname.replace(/^\/index(\.html)?$/, '/').replace(/(^\/.+?)(\.html)?$/, '$1.html');
  const lang = Object.keys(dictionaries).find(code => path === `/${code}.html` || path.startsWith(`/${code}/`)) ?? 'en';
  const dictionary = dictionaries[lang];

  function t(text: string, values: Record<string, string> = {}) {
    const translated = dictionary ? dictionary.page[text] ?? dictionary.script[text] : text;
    // better a failed build than a page in two languages
    if (translated === undefined) throw new Error(`No translation in "${lang}" for: ${text}`);
    return translated.replace(/\{(\w+)\}/g, (place, name) => values[name] ?? place);
  }

  const page = translatedPages.find(page => page[lang] === path) ?? {};
  const versions = Object.entries(page).map(([code, path]) => ({ lang: code, path, name: dictionaries[code]?.name ?? 'English' }));
  // the calculator of vanilla options is the second translated page
  return { lang, t, home: dictionary?.home ?? '/', vanilla: translatedPages[1][lang], versions, scriptTexts: dictionary?.script };
}
