/**
 * Browser entry of `code-contrast.browser.test.ts`: every place that shows code, on one page. The test gives the page a
 * theme's colours (`__show`), and measures what is painted.
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { ShikiThemeProvider } from '../../../../context/ShikiThemeContext'
import { codeSurfacesChanged } from '../../../../lib/code-surface'
import { CodeBlock } from '../../../markdown/CodeBlock'
import { MarkdownDiffBlock } from '../../../markdown/MarkdownDiffBlock'
import { ShikiCodeViewer } from '../../ShikiCodeViewer'
import { ShikiDiffViewer } from '../../ShikiDiffViewer'
import { UnifiedDiffViewer } from '../../UnifiedDiffViewer'

/** Comments, strings, numbers, keywords, names of types, a regular expression */
const TS = `// Rounds once, at the end
import { sum, type Item } from './basket'
export const LIMIT = 42.5
@sealed
export class Basket<T extends Item> {
  readonly name: string = 'basket'
  total(items: T[], more?: number): number {
    if (!items.length || /^x+$/i.test(this.name)) return NaN
    return Math.round(sum(items) * 100) / LIMIT + \`\${more ?? 0}\`.length
  }
}
`
const HTML = '<!-- a page -->\n<a class="link" href="/x?a=1&amp;b=2" disabled>\n  <style>.a:hover { color: #ff0000; margin: 0 auto !important }</style>Text &nbsp;\n</a>\n'
const MARKDOWN = '# A title\n\nSome **bold**, _soft_ and `code`, see [a link](https://example.test).\n\n> A quote\n\n- one\n1. two\n\n```diff\n- old\n+ new\n```\n'
const CHANGED = TS.replace('once, at the end', 'twice').replace('42.5', '50').replace("'basket'", "'cart'").replace('Math.round', 'Math.floor')
const DIFF = `--- a/basket.ts
+++ b/basket.ts
@@ -1,8 +1,8 @@
-// Rounds once, at the end
+// Rounds twice
 import { sum, type Item } from './basket'
-export const LIMIT = 42.5
+export const LIMIT = 50
 @sealed
 export class Basket<T extends Item> {
-  readonly name: string = 'basket'
+  readonly name: string = 'cart'
   total(items: T[], more?: number): number {
     if (!items.length || /^x+$/i.test(this.name)) return NaN
`
const LONG = TS.repeat(200)

function Places({ dark, shikiTheme }: { dark: boolean; shikiTheme: string }) {
  const theme = dark ? 'dark' : 'light'
  const viewer = { theme, shikiTheme } as const
  return (
    <ShikiThemeProvider shikiTheme={shikiTheme}>
      <div data-place="answer"><CodeBlock code={TS} language="ts" /></div>
      <div data-place="answer, a page"><CodeBlock code={HTML} language="html" /></div>
      <div data-place="answer, bare"><CodeBlock code={MARKDOWN} language="markdown" mode="minimal" /></div>
      <div data-place="answer, a difference"><MarkdownDiffBlock code={DIFF} /></div>
      <div data-place="file"><ShikiCodeViewer code={TS} filePath="basket.ts" {...viewer} /></div>
      <div data-place="file, at a line"><ShikiCodeViewer code={TS} filePath="basket.ts" focusLine={2} focusEndLine={9} {...viewer} /></div>
      <div data-place="long file" style={{ height: 300 }}><ShikiCodeViewer code={LONG} filePath="basket.ts" focusLine={2} focusEndLine={9} {...viewer} /></div>
      <div data-place="difference"><ShikiDiffViewer original={TS} modified={CHANGED} filePath="basket.ts" disableFileHeader={false} {...viewer} /></div>
      <div data-place="difference of text"><UnifiedDiffViewer unifiedDiff={DIFF} filePath="basket.ts" {...viewer} /></div>
    </ShikiThemeProvider>
  )
}

const root = createRoot(document.body.appendChild(document.createElement('main')))
const style = document.head.appendChild(document.createElement('style'))
let shown: { dark: boolean; shikiTheme: string } | null = null

/** As the app does it: the class and the colours first, then the word that they changed. */
function show(css: string, dark: boolean, shikiTheme: string): void {
  // The first time the page is there before its parts: a long file looks for the box that it scrolls in
  if (!shown) style.textContent = css
  shown = { dark, shikiTheme }
  flushSync(() => root.render(<Places {...shown!} />))
  document.documentElement.classList.toggle('dark', dark)
  style.textContent = css
  flushSync(codeSurfacesChanged)
}

Object.assign(window, { __show: show, __sandboxReady: true })
