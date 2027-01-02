/**
 * For browser tests: whoever writes does it with an input method, as people do in Japanese, Chinese and Korean. With `NEXGILE_E2E_INPUT_METHOD=1` every
 * `fill` of a test puts the text together first, as a word that is not chosen yet, and then chooses it (`apps/web/e2e/README.md`, "With an input method").
 * A field that reads, sends or changes what stands in it before the word is chosen is then wrong, and the test that fills it says so.
 *
 * Only Chromium can be told to do it. A number, a day, a password and a key have no input method, in real browsers neither.
 */

/** What is needed of Playwright, which this package does not depend on. */
interface Keyboard { send(method: string, params: object): Promise<unknown> }
interface Filled {
  fill(text: string, options?: object): Promise<void>
  focus(options?: object): Promise<void>
  selectText(options?: object): Promise<void>
  evaluate<Result>(look: (element: HTMLElement) => Result, arg: undefined, options?: object): Promise<Result>
  page(): Filling
}
interface Filling { locator(selector: string): Filled; context(): { newCDPSession(page: Filling): Promise<Keyboard> } }
interface OpensContexts { newContext(...options: never[]): Promise<{ on(what: never, told: never): unknown }> }

/** Whether every `fill` of this run is written with an input method. */
export function composedTyping(value: string | undefined = process.env.NEXGILE_E2E_INPUT_METHOD): boolean {
  if (!value || value === '0') return false
  if (value !== '1') throw new Error(`NEXGILE_E2E_INPUT_METHOD is ${JSON.stringify(value)}: 1, or nothing`)
  return true
}

const isComposed = Symbol('composed')
/** Nobody puts more than that together by hand, and Chromium itself stands still over 200,000 letters. */
const MOST = 4_000

/** One for each page, for as long as it is there: a computer without a network has one again for Chromium as soon as such a connection ends. */
const keyboards = new WeakMap<Filling, Promise<Keyboard>>()

async function compose(field: Filled, text: string): Promise<void> {
  const page = field.page()
  const known = keyboards.get(page) ?? page.context().newCDPSession(page)
  keyboards.set(page, known)
  const keyboard = await known
  // the page hears of each key, and that it is not for the page
  const key = () => keyboard.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', windowsVirtualKeyCode: 229 })
  // a word never goes over the end of a line: that one is made between two words
  for (const [at, line] of text.split('\n').entries()) {
    if (at > 0) await keyboard.send('Input.insertText', { text: '\n' })
    if (line === '') continue
    const letters = [...line]
    for (const end of new Set([1, Math.ceil(letters.length / 2), letters.length])) {
      const word = letters.slice(0, end).join('')
      await key()
      await keyboard.send('Input.imeSetComposition', { text: word, selectionStart: word.length, selectionEnd: word.length })
    }
    // the Enter that chooses it
    await keyboard.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
    await keyboard.send('Input.insertText', { text: line })
  }
}

/** All locators have the same prototype, so this is done once. */
function teach(page: Filling): void {
  const locators = Object.getPrototypeOf(page.locator('html')) as Filled & { [isComposed]?: true }
  if (locators[isComposed]) return
  locators[isComposed] = true
  const { fill } = locators
  locators.fill = async function (text, options) {
    const isWritten = text !== '' && text.length <= MOST && (await this.evaluate((element) =>
      // a field of another page in this one is written in as ever
      window === window.top && (element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel'].includes(element.type))),
    undefined, options))
    if (!isWritten) return await fill.call(this, text, options)
    // waits until somebody can write there, and takes away what stood there
    await fill.call(this, '', options)
    await this.focus(options)
    await compose(this, text)
  }
}

/** The same browser; what a test fills on a page that it opens from now on is written with an input method. */
export function withComposedTyping<Browser extends OpensContexts>(browser: Browser, isOn: boolean): Browser {
  if (!isOn) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    context.on('page' as never, teach as never)
    return context
  }
  return browser
}
