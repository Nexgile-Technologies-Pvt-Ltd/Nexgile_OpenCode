/**
 * Formulas whose rendered DOM must not change when raw HTML is sanitised (WEB-10 step 6): the
 * sanitiser runs before rehype-katex, so KaTeX's own output (spans with styles, MathML) is never
 * cleaned. `katex-snapshot.json` holds what `Markdown` rendered for each before the change.
 */
export const KATEX_FIXTURES: Record<string, string> = {
  inlineDouble: 'The area is $$\\pi r^2$$ for a circle.',
  display: '$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$',
  matrix: '$$\n\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}\n$$',
  aligned: '$$\n\\begin{aligned} f(x) &= (x+1)^2 \\\\ &= x^2 + 2x + 1 \\end{aligned}\n$$',
  textAndColor: '$$\n\\text{rate} = \\color{red}{\\frac{\\Delta y}{\\Delta x}}\n$$',
  sumLimits: 'Sum: $$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$ and limit $$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$$.',
  greekAndAccents: '$$\\alpha + \\beta = \\hat{\\gamma}, \\quad \\vec{v} \\cdot \\bar{w}$$',
  cases: '$$\nf(x) = \\begin{cases} 0 & x < 0 \\\\ 1 & x \\ge 0 \\end{cases}\n$$',
  invalid: '$$\\frac{1}{$$',
  htmlInside: '$$<img src=x onerror=alert(1)>$$',
  hrefNotTrusted: '$$\\href{javascript:alert(1)}{click}$$',
  htmlCommandsNotTrusted: '$$\\htmlClass{x}{y} \\htmlId{z}{w} \\htmlStyle{color:red}{v}$$',
  currency: 'It costs $100, or $2M–$4M for the range.',
  mixedWithTable: '| f | value |\n| --- | --- |\n| area | $$\\pi r^2$$ |\n',
}
