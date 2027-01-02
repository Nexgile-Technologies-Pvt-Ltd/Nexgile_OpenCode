/**
 * What another program gets of a marked part of the page, and of a Copy button (copied-part.ts), in Chromium with its own clipboard.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[copied-part.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const ADDRESS = 'https://app.example.test/o/acme/agents'
const ANSWER = `
  <div class="markdown-content" id="answer">
    <h2>What was wrong</h2>
    <p>The <strong>bill</strong> had <em>two</em> faults, see <a href="https://example.test/guide?a=1&amp;b=2" class="link">the guide</a>,
      <a href="/o/acme/specs">our spec</a> and <button class="code-link" style="display:inline-flex">src/total.ts</button>, and take <a href="made/Q1.xlsx" data-opens-file><code>made/Q1.xlsx</code></a>.</p>
    <div class="box"><div class="wide"><table class="t"><thead><tr><th>Article</th><th style="text-align:right">Number</th><th>Price</th></tr></thead>
      <tbody><tr><td>Screws, 5 mm</td><td style="text-align:right">007</td><td>1,234.50</td></tr><tr><td>Nuts</td><td style="text-align:right">1/2</td><td>12</td></tr></tbody></table></div></div>
    <ol start="3"><li>First the order<ul><li>with a line</li></ul></li><li><p>Then the bill</p></li><li>Then the money</li></ol>
    <ul class="tasks"><li><input type="checkbox" checked disabled> tests written</li><li><input type="checkbox" disabled> guide written</li></ul>
    <div class="well"><div class="head">typescript <button aria-label="Copy code"><svg><path d="M0 0"/></svg></button></div>
      <div><pre class="shiki" style="background:#000;color:#fff"><code><span class="line"><span style="color:#f88">if</span> (a &lt; b) {</span>
<span class="line">  run()</span>
<span class="line">}</span></code></pre></div></div>
    <div class="drawn" data-drawn-from="graph LR&#10;  A --&gt; B"><div>Mermaid Diagram</div><svg width="40" height="20"><text y="10">A</text></svg></div>
    <p>Line one<br>line two</p>
    <span class="sr-only">for the ear only</span>
  </div>`
const PAGE = `<!doctype html><html lang="en"><head><style>
  body { background: #111; color: #eee; font: 15px sans-serif } .t td { color: #ddd; background: #181818 } .head { user-select: none }
  .tasks { list-style: none } .well, .drawn { background: #222 } .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden }
  #own { white-space: pre-wrap }
</style></head><body>${ANSWER}<p id="own">def a():
    return 1</p><div id="rows"><div class="row"><span>README.md</span></div><div class="row"><span>total.ts</span></div></div>
  <div id="lines"></div><textarea id="field">typed here</textarea><div id="editor" contenteditable>an <b style="color:red">editor</b></div></body></html>`

describe.skipIf(typeof browser === 'string')('what another program gets', () => {
  /** Two programs for the page: what hears each copy, and what a Copy button asks. */
  const made = Bun.build({ entrypoints: ['copied-part.ts', 'copy-answer.ts'].map((name) => join(import.meta.dir, '..', name)), format: 'esm', target: 'browser' })
    .then(({ outputs }) => Promise.all(outputs.map((output) => output.text())))

  async function inPage<T>(look: (page: Page, pasted: () => Promise<{ text: string; html: string }>) => Promise<T>): Promise<T> {
    const context = await (browser as Browser).newContext()
    try {
      const page = await context.newPage()
      await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: PAGE }))
      await page.goto(ADDRESS)
      const code = (await made).map((one) => one.replace(/export \{([^}]*)\};?\s*$/, (_, names: string) => `Object.assign(globalThis, { ${names.replace(/(\S+) as (\S+)/g, '$2: $1')} })`))
      await page.evaluate((code) => {
        for (const one of [...code, 'installCopiedPart(); document.body.dataset.isReady = ""']) {
          const script = document.createElement('script')
          script.type = 'module'
          script.textContent = one
          document.head.append(script)
        }
      }, code)
      await page.locator('body[data-is-ready]').waitFor()
      const other = await context.newPage()
      await other.setContent('<div contenteditable id="box">x</div>')
      const pasted = async () => {
        await other.bringToFront()
        const box = other.locator('#box')
        const got = box.evaluate((el: HTMLElement) => new Promise<{ text: string; html: string }>((done) => {
          el.addEventListener('paste', (event) => done({ text: event.clipboardData!.getData('text/plain'), html: event.clipboardData!.getData('text/html') }), { once: true })
          el.dataset.listens = ''
        }))
        await other.locator('#box[data-listens]').press('ControlOrMeta+v')
        const answer = await got
        await box.evaluate((el: HTMLElement) => delete el.dataset.listens)
        await page.bringToFront()
        // what Chromium puts around every page
        return { ...answer, html: answer.html.replace(/^<meta charset=['"]utf-8['"]>/, '').replace(/<html[^>]*><head>.*?<\/head><body>|<\/body><\/html>/gs, '') }
      }
      return await look(page, pasted)
    } finally {
      await context.close()
    }
  }

  /** Marks from `from` to `to` (`selector` or `selector|letters before`) and copies with the keyboard. */
  async function copies(page: Page, from: string, to = from): Promise<void> {
    await page.evaluate(([from, to]) => {
      const place = (said: string, isEnd: boolean): [Node, number] => {
        const [selector, letters] = said.split('|') as [string, string?]
        const element = document.querySelector(selector)!
        if (letters === undefined) return [element, isEnd ? element.childNodes.length : 0]
        return [document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!, Number(letters)]
      }
      const range = document.createRange()
      range.setStart(...place(from, false))
      range.setEnd(...place(to, true))
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    }, [from, to] as const)
    await page.keyboard.press('ControlOrMeta+c')
  }

  test('a whole answer: what it is made of, in no colour of ours', () =>
    inPage(async (page, pasted) => {
      await copies(page, '#answer')
      const { text, html } = await pasted()
      expect(html).not.toMatch(/(?<![-\w])(?:background(?:-color)?|color)\s*:|class=|<svg|<button|<span|ear only|Mermaid Diagram|typescript/)
      expect(html).toContain('<h2>What was wrong</h2>')
      expect(html).toContain('The <strong>bill</strong> had <em>two</em> faults')
      expect(html).toContain('<a href="https://example.test/guide?a=1&amp;b=2">the guide</a>')
      // our own pages too: whoever reads the mail is not on this page
      expect(html).toContain('<a href="https://app.example.test/o/acme/specs">our spec</a> and src/total.ts, and take <code>made/Q1.xlsx</code>.')
      expect(html).toMatch(/<ol start="3"><li>First the order<ul><li>with a line<\/li><\/ul><\/li><li><p>Then the bill<\/p><\/li>/)
      expect(html).toMatch(/☑ tests written/)
      expect(html).toMatch(/☐ guide written/)
      expect(html).toContain('<pre><code>if (a &lt; b) {\n  run()\n}</code></pre>')
      expect(html).toContain('<pre><code>graph LR\n  A --&gt; B</code></pre>')
      expect(html).toContain('<p>Line one<br>line two</p>')
      // one empty line between two parts, and none where the page has none
      expect(text).toBe([
        'What was wrong', 'The bill had two faults, see the guide, our spec and src/total.ts, and take made/Q1.xlsx.',
        'Article\tNumber\tPrice\nScrews, 5 mm\t007\t1,234.50\nNuts\t1/2\t12',
        '3. First the order\n   - with a line\n4. Then the bill\n5. Then the money', '- [x] tests written\n- [ ] guide written',
        'if (a < b) {\n  run()\n}', 'graph LR\n  A --> B', 'Line one\nline two',
      ].join('\n\n'))
    }), 60_000)

  test('a diagram alone is what it was drawn from', () =>
    inPage(async (page, pasted) => {
      await copies(page, '.drawn', '#answer > p:last-of-type')
      expect((await pasted()).text).toBe('graph LR\n  A --> B\n\nLine one\nline two')
    }), 60_000)

  test('words keep the space at their edge', () =>
    inPage(async (page, pasted) => {
      await copies(page, 'h2|4', 'h2|9')
      expect(await pasted()).toEqual({ text: ' was ', html: '&nbsp;was&nbsp;' })
    }), 60_000)

  test('a table that runs from the right does so elsewhere', () =>
    inPage(async (page, pasted) => {
      await page.evaluate(() => document.querySelector('.t')!.setAttribute('dir', 'rtl'))
      await copies(page, '.t tbody tr', '.t tbody tr:last-child')
      const { html } = await pasted()
      expect(html).toMatch(/^<table dir="rtl"/)
      expect(html).toMatch(/<td[^>]*text-align:right[^>]*>Screws, 5 mm<\/td>/)
    }), 60_000)

  test('a table has lines, and a spreadsheet keeps its texts', () =>
    inPage(async (page, pasted) => {
      await copies(page, '.t th', '.t tbody tr:last-child td:last-child')
      const { text, html } = await pasted()
      expect(text.trim()).toBe('Article\tNumber\tPrice\nScrews, 5 mm\t007\t1,234.50\nNuts\t1/2\t12')
      expect(html).toMatch(/^<table border="1"/)
      expect(html).toMatch(/<td[^>]*x:str=""[^>]*align="right">007<\/td>/)
      expect(html).toMatch(/<td[^>]*x:str=""[^>]*>1\/2<\/td>/)
      expect(html).toMatch(/<td[^>]*x:num="1234.50"[^>]*>1,234.50<\/td>/)
      // from the middle of a row on: what stands below each other stays so
      await copies(page, '.t tbody td:nth-child(2)|0', '.t tbody tr:last-child td:nth-child(3)|2')
      expect((await pasted()).html.replace(/ (?:style|border|align|x:\w+|sd\w+|cell\w+)="[^"]*"/g, '').replace(/\s*\n\s*/g, '')).toContain('<tr><td></td><td>007</td><td>1,234.50</td></tr><tr><td>Nuts</td>')
    }), 60_000)

  test('a few words are these words, with what they are', () =>
    inPage(async (page, pasted) => {
      await copies(page, 'h2|5', 'h2|8')
      expect(await pasted()).toEqual({ text: 'was', html: 'was' })
      await copies(page, 'strong|0', 'strong|4')
      expect(await pasted()).toEqual({ text: 'bill', html: '<strong>bill</strong>' })
      await copies(page, 'pre .line:nth-of-type(2)|2', 'pre .line:nth-of-type(2)|5')
      expect(await pasted()).toEqual({ text: 'run', html: 'run' })
      await copies(page, 'ol > li:nth-child(2) p|5', 'ol > li:nth-child(3)|4')
      const two = await pasted()
      expect(two.html).toBe('<ol start="4"><li><p>the bill</p></li><li>Then</li></ol>')
      expect(two.text).toBe('4. the bill\n5. Then')
    }), 60_000)

  test('lines and spaces that are seen stay', () =>
    inPage(async (page, pasted) => {
      await copies(page, '#own')
      const { text, html } = await pasted()
      expect(text).toBe('def a():\n    return 1')
      expect(html.replaceAll('\u00a0', '&nbsp;')).toBe('def a():<br>&nbsp;&nbsp;&nbsp;&nbsp;return 1')
      await copies(page, '#rows')
      expect(await pasted()).toEqual({ text: 'README.md\ntotal.ts', html: '<div>README.md</div><div>total.ts</div>' })
    }), 60_000)

  test('a view in a tree of its own gives its lines', () =>
    inPage(async (page, pasted) => {
      await page.evaluate(() => {
        const tree = document.getElementById('lines')!.attachShadow({ mode: 'open' })
        tree.innerHTML = '<div style="white-space:pre;background:#000;color:#fff" tabindex="0"><div><b>+</b> if (a &lt; b)</div><div>    run()</div></div>'
        const all = tree.firstElementChild as HTMLElement
        all.focus()
        getSelection()!.setBaseAndExtent(all, 0, all, 2)
      })
      await page.keyboard.press('ControlOrMeta+c')
      expect(await pasted()).toEqual({ text: '+ if (a < b)\n    run()', html: '<pre><code>+ if (a &lt; b)\n    run()</code></pre>' })
    }), 60_000)

  test('a field and an editor copy by themselves', () =>
    inPage(async (page, pasted) => {
      await copies(page, 'h2')
      await page.locator('#field').press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+c')
      expect((await pasted()).text).toBe('typed here')
      await page.locator('#editor').press('ControlOrMeta+a')
      await page.keyboard.press('ControlOrMeta+c')
      const { text, html } = await pasted()
      expect(text).toBe('an editor')
      expect(html).toContain('red')
      // the message box keeps the focus while somebody marks a line above it
      for (const box of ['#editor', '#field']) {
        await page.locator(box).focus()
        await copies(page, '#own')
        expect(await page.evaluate(() => document.activeElement?.id)).toBe(box.slice(1))
        expect((await pasted()).html).not.toContain('style')
      }
    }), 60_000)

  test('a Copy button gives the words as they were written, and the page beside them', () =>
    inPage(async (page, pasted) => {
      await page.evaluate(() => {
        const button = Object.assign(document.createElement('button'), { id: 'copy', onclick: () => void (globalThis as unknown as { copyAnswer(text: string, around: Element): Promise<void> }).copyAnswer('## What *was* wrong', document.body) })
        document.body.prepend(button)
      })
      await page.locator('#copy').click()
      const { text, html } = await pasted()
      expect(text).toBe('## What *was* wrong')
      expect(html).toContain('<h2>What was wrong</h2>')
      expect(html).toMatch(/<td[^>]*x:str=""[^>]*>007<\/td>/)
    }), 60_000)
})
