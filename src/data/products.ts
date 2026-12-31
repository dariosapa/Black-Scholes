// The products of the site. Each one has a calculator (<slug>-calculator.html) and a guide (<slug>.html),
// unless "guide" is false.
export interface Product {
  slug: string;
  name: string;
  summary: string;
  guide?: false;
}

export const productGroups: { title: string; products: Product[] }[] = [
  {
    title: 'Options',
    products: [
      { slug: 'theory', name: 'Vanilla Options', summary: 'European calls and puts with a dividend yield, priced with Black-Scholes.' },
      { slug: 'greeks', name: 'Option Greeks', summary: 'Greeks of a whole position, shares to hedge, and a chart for each Greek.', guide: false },
      { slug: 'implied-volatility', name: 'Implied Volatility', summary: 'The volatility behind the market price of an option, and the expected move.', guide: false },
      { slug: 'american', name: 'American Options', summary: 'Early exercise on a binomial tree, with discrete dividends.' },
      { slug: 'binomial-tree', name: 'Binomial Tree', summary: 'A tree you can read node by node, and how it approaches the exact price.', guide: false },
      { slug: 'monte-carlo', name: 'Monte Carlo', summary: 'The price from thousands of random simulations, next to the Black-Scholes one.', guide: false },
      { slug: 'discrete-div', name: 'Options with Discrete Dividends', summary: 'European options on a stock that pays dividends on known dates.' },
      { slug: 'index-options', name: 'Index Options', summary: 'European options on an index with a dividend yield.' },
      { slug: 'currency', name: 'Currency Options', summary: 'Options on an exchange rate, with domestic and foreign interest rates.' },
      { slug: 'futures-options', name: 'Options on Futures and Forwards', summary: 'Black-76 prices of options on a futures or forward price.' }
    ]
  },
  {
    title: 'Exotic options and strategies',
    products: [
      { slug: 'binary', name: 'Binary Options', summary: 'Cash-or-nothing and asset-or-nothing calls and puts.' },
      { slug: 'gap-options', name: 'Gap Options', summary: 'Options with one strike for the trigger and another for the payoff.' },
      { slug: 'chooser-options', name: 'Chooser Options', summary: 'The holder decides later whether the option is a call or a put.' },
      { slug: 'forward-start-options', name: 'Forward Start Options', summary: 'The strike is set on a future date, as a percentage of the stock price.' },
      { slug: 'option-strategy', name: 'Option Strategies', summary: 'Spreads, condors, covered calls: profit, loss and breakevens of up to four legs.', guide: false },
      { slug: 'straddle', name: 'Straddle', summary: 'A call and a put with the same strike and maturity.' }
    ]
  },
  {
    title: 'Futures, rates and credit',
    products: [
      { slug: 'futures', name: 'Futures and Forwards', summary: 'The fair futures price from spot price, interest rate and dividend yield.' },
      { slug: 'swap', name: 'Interest Rate Swaps', summary: 'The fixed rate that makes a swap worth zero, from a yield curve.' },
      { slug: 'swaption', name: 'Swaptions', summary: 'Options to enter a swap, priced with Black\'s model.' },
      { slug: 'cds', name: 'Credit Default Swaps', summary: 'The spread implied by default probabilities and a recovery rate.' }
    ]
  }
];
