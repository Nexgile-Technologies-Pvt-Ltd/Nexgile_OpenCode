/**
 * SHW-5: a made-up shop page in four kinds of projects, for changing it by hand: plain CSS, CSS modules, utility classes and a style library in code. Every
 * kind shows the same basket. `bun server.ts` serves it on port 3000 as a development server does: each request draws the page from the files as they are
 * now, and says for each element of a component where it stands in the code.
 */
export type ShopKind = 'css' | 'modules' | 'utility' | 'styled'

const LINES = `[['2 × Watering can', '19.80'], ['1 × Gloves', '4.95'], ['Voucher SPRING', '−5.00']]`

const CSS = `:root {
  --brand: #00897b;
  --ink: #1c3d5a;
  --text-title: 24px;
  --space-row: 12px;
}

body { margin: 0; font: 16px/1.5 sans-serif; color: #111 }
.bar { display: flex; justify-content: space-between; padding: 10px 16px; background: var(--ink); color: #fff }
.title { margin: 14px 16px; font-size: 21px; font-weight: 600 }
.rows { display: flex; flex-direction: column; gap: 8px; margin: 0 16px; padding: 0; list-style: none }
.row { display: flex; justify-content: space-between }
.pay { margin: 16px; padding: 6px 14px; border: 0; border-radius: 4px; background: #0d9488; color: #fff; font-size: 14px; font-weight: 500 }
@media (prefers-color-scheme: dark) { body { background: #111; color: #eee } }
`

const PLAIN = `<!doctype html>
<meta charset="utf-8">
<title>Garden shop</title>
<link rel="stylesheet" href="/shop.css">
<header class="bar"><b>Garden shop</b><span>Basket 2</span></header>
<main>
  <h1 class="title">Your basket</h1>
  <ul class="rows">
    <li class="row"><span>2 × Watering can</span><span>19.80</span></li>
    <li class="row"><span>1 × Gloves</span><span>4.95</span></li>
    <li class="row"><span>Voucher SPRING</span><span>−5.00</span></li>
  </ul>
  <button class="pay">Pay</button>
</main>
`

const component = (head: string, name: (part: string) => string, tag: (part: string, plain: string) => string = (_, plain) => plain) => {
  const open = (part: string, plain: string) => (tag(part, plain) === plain ? `${plain} className={${name(part)}}` : tag(part, plain))
  return `${head}import words from './words/en.json'

const lines = ${LINES}

export function Basket() {
  return (
    <main>
      <${open('title', 'h1')}>{words.title}</${tag('title', 'h1')}>
      <${open('rows', 'ul')}>
        {lines.map(([name, price]) => (
          <${open('row', 'li')}>
            <span>{name}</span>
            <span>{price}</span>
          </${tag('row', 'li')}>
        ))}
      </${tag('rows', 'ul')}>
      <${open('pay', 'button')}>{words.pay}</${tag('pay', 'button')}>
    </main>
  )
}
`
}

const UTILITY = `import words from './words/en.json'

const lines = ${LINES}

export function Basket() {
  return (
    <main>
      <h1 className="mx-4 my-3.5 text-[21px] font-semibold">{words.title}</h1>
      <ul className="mx-4 my-0 flex flex-col gap-2 p-0">
        {lines.map(([name, price]) => (
          <li className="flex justify-between">
            <span>{name}</span>
            <span>{price}</span>
          </li>
        ))}
      </ul>
      <button className="m-4 rounded bg-teal-600 px-3.5 py-1.5 text-sm font-medium text-white">{words.pay}</button>
    </main>
  )
}
`

const STYLES = `import { styled } from './styled'
import { theme } from './theme'

export const Title = styled('h1', { margin: '14px 16px', fontSize: '21px', fontWeight: 600 })
export const Rows = styled('ul', { display: 'flex', flexDirection: 'column', gap: '8px', margin: '0 16px', padding: 0, listStyle: 'none' })
export const Row = styled('li', { display: 'flex', justifyContent: 'space-between' })
export const Pay = styled('button', {
  margin: '16px',
  padding: '6px 14px',
  border: 0,
  borderRadius: '4px',
  background: theme.colours.teal,
  color: '#fff',
  fontSize: '14px',
  fontWeight: 500,
})
`

const THEME_TS = `export const theme = {
  colours: { brand: '#00897b', ink: '#1c3d5a', teal: '#0d9488' },
  text: { title: '24px' },
  space: { row: '12px' },
}
`

const STYLED = `// A small style library: each part of the page is a component with its styles beside it
export const rules: string[] = []
const dashed = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
export function styled(tag: string, styles: Record<string, string | number>) {
  const name = 's' + rules.length
  rules.push('.' + name + ' { ' + Object.entries(styles).map(([key, value]) => dashed(key) + ': ' + value).join('; ') + ' }')
  return ({ children, ...rest }: Record<string, unknown>) => h(tag, { ...rest, className: name }, children)
}
`

/** What the utility classes of the page mean, from the theme as the package has it. */
const TAILWIND_THEME = `@theme default {
  --color-white: #fff;
  --color-teal-500: #14b8a6;
  --color-teal-600: #0d9488;
  --color-teal-700: #0f766e;
  --color-sky-800: #075985;
  --text-sm: 0.875rem;
  --text-base: 1rem;
  --text-xl: 1.25rem;
  --text-2xl: 1.5rem;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --spacing: 0.25rem;
  --radius-sm: 0.25rem;
  --radius-lg: 0.5rem;
}
`

const SERVER = `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = import.meta.dir
const text = (file: string) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '')
const port = Number(process.env.PORT ?? 3000)

/** Each element of a component carries the place where it stands in the code, as the tools of a development server write it. */
const placed = (file: string) => text(file).split('\\n').map((row, at) => row.replace(/<([a-zA-Z][\\w]*)(?=[\\s>])/g, (all, tag) => '<' + tag + ' data-source="' + file + ':' + (at + 1) + '"')).join('\\n')

const SIDES: Record<string, string[]> = { '': [''], x: ['-left', '-right'], y: ['-top', '-bottom'], t: ['-top'], r: ['-right'], b: ['-bottom'], l: ['-left'] }
function utilities(source: string, theme: string): string {
  const names = new Map([...(theme + text('src/theme.css')).matchAll(/--([\\w.-]+):\\s*([^;]+);/g)].map((hit) => [hit[1]!, hit[2]!]))
  const step = parseFloat(names.get('spacing') ?? '0.25')
  const size = (value: string) => (value.startsWith('[') ? value.slice(1, -1).replaceAll('_', ' ') : /^[\\d.]+$/.test(value) ? Number(value) * step + 'rem' : value.startsWith('(') ? 'var(' + value.slice(1, -1) + ')' : null)
  const fixed: Record<string, string> = { flex: 'display: flex', 'flex-col': 'flex-direction: column', 'justify-between': 'justify-content: space-between', rounded: 'border-radius: 0.25rem' }
  const rule = (name: string): string | null => {
    if (fixed[name]) return fixed[name]!
    const space = /^([pm])([xytrbl]?)-(.+)$/.exec(name)
    if (space) { const value = size(space[3]!); return value === null ? null : SIDES[space[2]!]!.map((side) => (space[1] === 'p' ? 'padding' : 'margin') + side + ': ' + value).join('; ') }
    const [, kind, rest] = /^([a-z]+)-(.+)$/.exec(name) ?? []
    if (!kind || !rest) return null
    const own = rest.startsWith('[') ? rest.slice(1, -1).replace(/^(?:length|color):/, '') : rest.startsWith('(') ? 'var(' + rest.slice(1, -1).replace(/^(?:length|color):/, '') + ')' : null
    if (kind === 'gap') { const value = size(rest); return value && 'gap: ' + value }
    if (kind === 'w') { const value = size(rest); return value && 'width: ' + value }
    if (kind === 'rounded') return 'border-radius: ' + (own ?? names.get('radius-' + rest) ?? '0')
    if (kind === 'font') return 'font-weight: ' + (own ?? names.get('font-weight-' + rest) ?? '400')
    if (kind === 'bg') return 'background-color: ' + (own ?? names.get('color-' + rest) ?? 'transparent')
    if (kind === 'text') return own ? (/^(?:#|rgb|hsl|oklch|var\\(--(?:color|brand|ink))/.test(own) ? 'color: ' : 'font-size: ') + own : names.has('text-' + rest) ? 'font-size: ' + names.get('text-' + rest) : 'color: ' + (names.get('color-' + rest) ?? 'inherit')
    return null
  }
  const used = new Set([...source.matchAll(/className="([^"]*)"/g)].flatMap((hit) => hit[1]!.split(/\\s+/)))
  return [':root { ' + [...names].map(([name, value]) => '--' + name + ': ' + value).join('; ') + ' }', ...[...used].flatMap((name) => { const body = rule(name); return body ? ['.' + CSS_escape(name) + ' { ' + body + ' }'] : [] })].join('\\n')
}
const CSS_escape = (name: string) => name.replace(/[^\\w-]/g, (sign) => '\\\\' + sign)

function page(): string {
  if (existsSync(join(root, 'index.html'))) return text('index.html')
  const work = join(root, '.page')
  mkdirSync(join(work, 'words'), { recursive: true })
  for (const file of ['words/en.json', 'theme.ts', 'styled.tsx', 'styles.ts']) if (existsSync(join(root, 'src', file))) writeFileSync(join(work, file), text('src/' + file))
  const module = text('src/Basket.module.css')
  const styles = Object.fromEntries([...module.matchAll(/^\\.([\\w-]+)/gm)].map((hit) => [hit[1]!, 'Basket_' + hit[1] + '__k3x']))
  writeFileSync(join(work, 'Basket.tsx'), placed('src/Basket.tsx').replace("import styles from './Basket.module.css'", 'const styles = ' + JSON.stringify(styles)))
  writeFileSync(join(work, 'draw.tsx'), \`globalThis.h = (tag, props, ...kids) => {
  if (typeof tag === 'function') return tag({ ...props, children: kids })
  const { className, children, ...rest } = props ?? {}
  const attributes = Object.entries({ ...rest, ...(className && { class: className }) }).map(([name, value]) => ' ' + name + '="' + value + '"').join('')
  return '<' + tag + attributes + '>' + [children ?? kids].flat(9).join('') + '</' + tag + '>'
}
const { Basket } = await import('./Basket.tsx')
const { rules } = await import('./styled.tsx').catch(() => ({ rules: [] }))
console.log(JSON.stringify({ html: Basket({}), rules }))\`)
  const drawn = Bun.spawnSync(['bun', join(work, 'draw.tsx')], { cwd: root })
  if (!drawn.success) return '<pre>' + drawn.stderr.toString().replace(/</g, '&lt;') + '</pre>'
  const { html, rules } = JSON.parse(drawn.stdout.toString())
  const theme = text('node_modules/tailwindcss/theme.css')
  const css = [text('src/base.css'), module.replace(/^\\.([\\w-]+)/gm, (_, name) => '.' + styles[name]), rules.join('\\n'), theme ? utilities(text('src/Basket.tsx'), theme) : ''].join('\\n')
  return '<!doctype html><meta charset="utf-8"><title>Garden shop</title><style>' + css + '</style><header class="bar"><b>Garden shop</b><span>Basket 2</span></header>' + html
}

Bun.serve({ port, fetch(request) {
  const { pathname } = new URL(request.url)
  if (pathname === '/shop.css') return new Response(text('shop.css'), { headers: { 'content-type': 'text/css' } })
  return pathname === '/basket' || pathname === '/' ? new Response(page(), { headers: { 'content-type': 'text/html; charset=utf-8' } }) : new Response('Not found', { status: 404 })
} })
console.log('The shop is at http://localhost:' + port + '/basket')
`

const BASE = `:root { --brand: #00897b; --ink: #1c3d5a; --text-title: 24px; --space-row: 12px }
body { margin: 0; font: 16px/1.5 sans-serif; color: #111 }
ul { list-style: none }
button { border: 0 }
.bar { display: flex; justify-content: space-between; padding: 10px 16px; background: var(--ink); color: #fff }
@media (prefers-color-scheme: dark) { body { background: #111; color: #eee } }
`
const WORDS = `${JSON.stringify({ title: 'Your basket', pay: 'Pay' }, null, 2)}\n`
const TSCONFIG = `${JSON.stringify({ compilerOptions: { jsx: 'react', jsxFactory: 'h', module: 'esnext', moduleResolution: 'bundler' } }, null, 2)}\n`
const shared = { 'server.ts': SERVER, 'tsconfig.json': TSCONFIG, '.gitignore': '.page/\n' }
const MODULE = CSS.split('\n').filter(row => /^\.(?:title|rows|row|pay) /.test(row)).join('\n')

/** The files of a project of this kind. */
export const shopFiles = (kind: ShopKind): Record<string, string> => ({
  ...shared,
  ...(kind === 'css' ? { 'index.html': PLAIN, 'shop.css': CSS } : { 'src/words/en.json': WORDS, 'src/base.css': BASE }),
  ...(kind === 'modules' && { 'src/Basket.tsx': component("import styles from './Basket.module.css'\n", part => `styles.${part}`), 'src/Basket.module.css': `${MODULE}\n` }),
  ...(kind === 'utility' && { 'src/Basket.tsx': UTILITY, 'src/theme.css': '@theme {\n  --color-brand: #00897b;\n  --color-ink: #1c3d5a;\n}\n', 'node_modules/tailwindcss/theme.css': TAILWIND_THEME, 'node_modules/tailwindcss/package.json': '{ "name": "tailwindcss", "version": "4.1.0" }\n' }),
  ...(kind === 'styled' && { 'src/Basket.tsx': component("import { Pay, Row, Rows, Title } from './styles'\n", () => '', part => part[0]!.toUpperCase() + part.slice(1)), 'src/styles.ts': STYLES, 'src/theme.ts': THEME_TS, 'src/styled.tsx': STYLED }),
})

/** What a person changes by hand on an element of the page, by a name of the design system where there is one. */
export interface ShopChange {
  selector: string
  what: 'words' | 'order' | 'font-size' | 'font-weight' | 'background-color' | 'padding' | 'gap' | 'border-radius'
  to: string
  /** The name that is chosen in the panel's list. */
  token?: string
  /** What a developer of this project writes for it: in which file, instead of what. */
  code: Record<ShopKind, [file: string, before: string, after: string]>
}

const inCss = (before: string, after: string): Pick<ShopChange['code'], 'css' | 'modules'> => ({ css: ['shop.css', before, after], modules: ['src/Basket.module.css', before, after] })
const WORDS_FILE = 'src/words/en.json'
const VOUCHER = "['Voucher SPRING', '−5.00']"

/** Five changes in each of the four kinds: twenty cases. */
export const SHOP_CHANGES: readonly ShopChange[] = [
  {
    selector: 'main h1', what: 'font-size', to: '24px', token: 'text-title',
    code: { ...inCss('font-size: 21px', 'font-size: var(--text-title)'), utility: ['src/Basket.tsx', 'text-[21px]', 'text-2xl'], styled: ['src/styles.ts', "fontSize: '21px'", 'fontSize: theme.text.title'] },
  },
  {
    selector: 'main button', what: 'background-color', to: '#00897b', token: 'brand',
    code: { ...inCss('background: #0d9488', 'background: var(--brand)'), utility: ['src/Basket.tsx', 'bg-teal-600', 'bg-brand'], styled: ['src/styles.ts', 'theme.colours.teal', 'theme.colours.brand'] },
  },
  {
    selector: 'main ul', what: 'gap', to: '12px', token: 'space-row',
    code: { ...inCss('gap: 8px', 'gap: var(--space-row)'), utility: ['src/Basket.tsx', 'gap-2', 'gap-3'], styled: ['src/styles.ts', "gap: '8px'", 'gap: theme.space.row'] },
  },
  {
    selector: 'main button', what: 'words', to: 'Pay now',
    code: { css: ['index.html', '>Pay<', '>Pay now<'], modules: [WORDS_FILE, '"Pay"', '"Pay now"'], utility: [WORDS_FILE, '"Pay"', '"Pay now"'], styled: [WORDS_FILE, '"Pay"', '"Pay now"'] },
  },
  {
    selector: 'main li:nth-of-type(3)', what: 'order', to: '1',
    code: {
      css: ['index.html', '    <li class="row"><span>2 × Watering can</span><span>19.80</span></li>\n    <li class="row"><span>1 × Gloves</span><span>4.95</span></li>\n    <li class="row"><span>Voucher SPRING</span><span>−5.00</span></li>', '    <li class="row"><span>Voucher SPRING</span><span>−5.00</span></li>\n    <li class="row"><span>2 × Watering can</span><span>19.80</span></li>\n    <li class="row"><span>1 × Gloves</span><span>4.95</span></li>'],
      modules: ['src/Basket.tsx', LINES, LINES.replace(`, ${VOUCHER}`, '').replace('[[', `[${VOUCHER}, [`)],
      utility: ['src/Basket.tsx', LINES, LINES.replace(`, ${VOUCHER}`, '').replace('[[', `[${VOUCHER}, [`)],
      styled: ['src/Basket.tsx', LINES, LINES.replace(`, ${VOUCHER}`, '').replace('[[', `[${VOUCHER}, [`)],
    },
  },
]
