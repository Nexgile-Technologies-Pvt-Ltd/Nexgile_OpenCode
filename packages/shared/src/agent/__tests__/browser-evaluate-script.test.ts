/**
 * `evaluate` in a command line takes the agent's script as written. The argument quote rule took
 * the quotes off `' | '` and `' => '`, turned `'\n'` into a line break inside the string, and split
 * `(() => { a; b })()` at its own `;`: 12 of 12 such scripts in saved chats never ran (the page
 * got `document.title +  |  + location.href`, "Unexpected token '|'").
 */
import { describe, expect, it } from 'bun:test'
import type { BrowserPaneFns } from '../browser-tools'
import { splitBatchCommands, tokenizeCommand } from '../browser-command-line'
import { browserCommandNames, executeBrowserToolCommand } from '../browser-tool-runtime'

/** A browser whose `evaluate` records each script it was given. */
function browser() {
  const scripts: string[] = []
  const commands: string[] = []
  const fail = async (): Promise<never> => { throw new Error('not used') }
  const fns: BrowserPaneFns = {
    openPanel: async () => ({ instanceId: 'b1' }),
    navigate: async (url: string) => { commands.push(`navigate ${url}`); return { url, title: 'Page' } },
    snapshot: async () => { commands.push('snapshot'); return { url: 'http://127.0.0.1:4200/', title: 'Page', nodes: [] } },
    click: fail, clickAt: fail, drag: fail, fill: fail, type: fail,
    select: fail, setClipboard: fail, getClipboard: fail, screenshot: fail, screenshotRegion: fail,
    getConsoleLogs: async () => [], windowResize: fail, getNetworkLogs: async () => [],
    waitFor: fail, sendKey: fail, getDownloads: async () => [], upload: fail, scroll: fail, goBack: fail, goForward: fail,
    evaluate: async (expression: string) => {
      scripts.push(expression)
      return 'ok'
    },
    focusWindow: fail, releaseControl: fail, closeWindow: fail, hideWindow: fail,
    listWindows: async () => [],
    detectChallenge: async () => ({ detected: false, provider: 'none', signals: [] }),
  }
  return { fns, scripts, commands }
}

const compiles = (script: string) => {
  try {
    new Function(script)
    return true
  } catch {
    return false
  }
}

describe('evaluate in a command line', () => {
  // Scripts agents sent that failed before (from saved chats), each as the page must get it
  const SENT = [
    "document.title + ' | ' + location.href",
    "Array.from(document.querySelectorAll('a')).filter(a => /trust/i.test(a.textContent + a.href)).map(a => a.textContent.trim().slice(0,30) + ' => ' + a.href).join('\\n')",
    "document.querySelector('.display-expr').textContent + ' ||| ' + document.querySelector('.display-result').textContent",
    "JSON.stringify({layoutCols: getComputedStyle(document.querySelector('.layout')).gridTemplateColumns, fit: document.documentElement.scrollWidth > document.documentElement.clientWidth ? 'overflow' : 'fit'})",
    "(() => { const rows = document.querySelectorAll('tr.overdue-row'); if (!rows.length) return 'no overdue rows'; return rows.length + ' rows' })()",
    "document.documentElement.scrollWidth + ' vs ' + window.innerWidth",
  ]

  it('a script that answers nothing ran, and what comes after it runs too', async () => {
    const b = browser()
    b.fns.evaluate = async () => undefined
    const result = await executeBrowserToolCommand({ command: "evaluate localStorage.setItem('list', '[]'); navigate http://localhost:4173/", fns: b.fns, sessionId: 's1' })
    expect(result.output).toContain('Evaluate result type: undefined\nundefined')
    expect(b.commands).toEqual(['navigate http://localhost:4173/'])
  })

  it('runs the script exactly as the agent wrote it', async () => {
    for (const script of SENT) {
      expect(compiles(script)).toBe(true)
      const b = browser()
      const result = await executeBrowserToolCommand({ command: `evaluate ${script}`, fns: b.fns, sessionId: 's1' })
      expect(b.scripts).toEqual([script])
      expect(result.output).toContain('ok')
    }
  })

  it('keeps the quotes of a string at the start of a word and the escapes inside it', () => {
    expect(tokenizeCommand("evaluate document.title + ' | ' + location.href")).toEqual(['evaluate', "document.title + ' | ' + location.href"])
    // `\n` stays the two characters JavaScript reads as a line break
    expect(tokenizeCommand("evaluate ['a', 'b'].join('\\n')")).toEqual(['evaluate', "['a', 'b'].join('\\n')"])
    expect(tokenizeCommand('evaluate "a" + "b"')).toEqual(['evaluate', '"a" + "b"'])
    // Its own spacing is kept too
    expect(tokenizeCommand("evaluate 'a  b'.length")).toEqual(['evaluate', "'a  b'.length"])
  })

  it('a script wrapped whole in quotes is read as before, its quotes taken off', async () => {
    expect(tokenizeCommand('evaluate "document.title + \';\' + location.href"')).toEqual(['evaluate', "document.title + ';' + location.href"])
    expect(tokenizeCommand("evaluate 'document.title'")).toEqual(['evaluate', 'document.title'])
    const b = browser()
    await executeBrowserToolCommand({ command: 'evaluate "document.title + \';\' + location.href"', fns: b.fns, sessionId: 's1' })
    expect(b.scripts).toEqual(["document.title + ';' + location.href"])
  })

  it('a `;` inside the script\'s brackets, strings, template literals, regular expressions or comments is the script\'s', () => {
    for (const script of [
      '(() => { const a = 1; return a + 1 })()',
      "'a;b'.split(';').length",
      'document.title.split(";").length',
      '`${[1, 2].map(x => { const y = x * 2; return y }).join(";")}`',
      "/[;']/.test(document.title)",
      'document.title /* a; b */',
      'document.title // the page title; nothing more',
    ]) {
      expect(splitBatchCommands(`evaluate ${script}`)).toEqual([`evaluate ${script}`])
      expect(tokenizeCommand(`evaluate ${script}`)).toEqual(['evaluate', script])
      expect(compiles(script)).toBe(true)
    }
  })

  it('a `;` outside the script still ends the command, so batches work as before', async () => {
    expect(splitBatchCommands('evaluate (() => { const a = 1; return a })(); snapshot')).toEqual(['evaluate (() => { const a = 1; return a })()', 'snapshot'])
    expect(splitBatchCommands('navigate http://127.0.0.1:4200/a; evaluate document.title; snapshot')).toEqual(['navigate http://127.0.0.1:4200/a', 'evaluate document.title', 'snapshot'])
    // A division is no regular expression: the `;` after it ends the command
    expect(splitBatchCommands('evaluate innerWidth / 2; snapshot')).toEqual(['evaluate innerWidth / 2', 'snapshot'])
    expect(splitBatchCommands("evaluate 'a' / 2; snapshot")).toEqual(["evaluate 'a' / 2", 'snapshot'])
    expect(browserCommandNames('evaluate (() => { const a = 1; return a })(); snapshot')).toEqual(['evaluate', 'snapshot'])
    // Before, the script's own `;` made it a batch of four commands
    expect(browserCommandNames("evaluate (() => { const t = document.body.innerText; return t.includes('Saved.') ? 'saved' : 'not saved' })()")).toEqual(['evaluate'])

    const b = browser()
    await executeBrowserToolCommand({ command: "evaluate (() => { const a = 'x;y'; return a })(); snapshot", fns: b.fns, sessionId: 's1' })
    expect(b.scripts).toEqual(["(() => { const a = 'x;y'; return a })()"])
    expect(b.commands).toEqual(['snapshot'])
  })

  it('the command language\'s `\\;` is a `;` in the script, and other escapes stay the script\'s', () => {
    expect(splitBatchCommands('evaluate var a = 1\\; a + 1; snapshot')).toEqual(['evaluate var a = 1\\; a + 1', 'snapshot'])
    expect(tokenizeCommand('evaluate var a = 1\\; a + 1')).toEqual(['evaluate', 'var a = 1; a + 1'])
    // An escaped backslash before `;` stays the script's two characters
    expect(tokenizeCommand("evaluate 'a\\\\;b'.length")).toEqual(['evaluate', "'a\\\\;b'.length"])
  })

  it('an unclosed string or bracket is the script\'s mistake, not a parse error of the command', async () => {
    expect(splitBatchCommands("evaluate document.title + ' |")).toEqual(["evaluate document.title + ' |"])
    expect(tokenizeCommand("evaluate document.title + ' |")).toEqual(['evaluate', "document.title + ' |"])
    expect(tokenizeCommand('evaluate (() => { return 1')).toEqual(['evaluate', '(() => { return 1'])
  })

  it('no script asks for one, and the command word may be any case', async () => {
    expect(tokenizeCommand('evaluate')).toEqual(['evaluate'])
    expect(tokenizeCommand('  Evaluate  document.title  ')).toEqual(['Evaluate', 'document.title'])
    await expect(executeBrowserToolCommand({ command: 'evaluate', fns: browser().fns, sessionId: 's1' })).rejects.toThrow('evaluate requires an expression')
    // A word that only starts with "evaluate" is another command
    expect(tokenizeCommand("evaluated 'a b'")).toEqual(['evaluated', 'a b'])
  })

  it('array mode is unchanged', async () => {
    const b = browser()
    await executeBrowserToolCommand({ command: ['evaluate', "document.title + ' | ' + location.href"], fns: b.fns, sessionId: 's1' })
    expect(b.scripts).toEqual(["document.title + ' | ' + location.href"])
  })

  it('other commands keep the argument quote rule', () => {
    expect(tokenizeCommand('fill @e5 "Hello world"')).toEqual(['fill', '@e5', 'Hello world'])
    expect(tokenizeCommand("fill @e5 Don't do this")).toEqual(['fill', '@e5', "Don't", 'do', 'this'])
    expect(splitBatchCommands("click div[data-x='a;b']; snapshot")).toEqual(["click div[data-x='a;b']", 'snapshot'])
  })
})
