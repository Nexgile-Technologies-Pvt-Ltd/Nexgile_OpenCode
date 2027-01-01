/** How threads, steps and ends read in the terminal. */
import { describe, expect, it } from 'bun:test'
import type { CoworkThreadMessage } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { askLines, codeOf, endLine, linesOf, rowsOf, sentences } from '../src/cloud/show'
import { plain, width } from '../src/screen/text'
import { ACME, GLOBEX } from './support/cloud-threads'
import { madeUpThread } from './support/repos'

const step = (text: string, more: Partial<CoworkThreadMessage> = {}): CoworkThreadMessage => ({ id: 's1', from: 'step', name: null, door: null, text, cut: false, interim: false, at: '2026-12-31T12:00:00.000Z', tool: 'Run Command', step: 'done', ...more })
const shown = (item: CoworkThreadMessage, cells?: number) => linesOf(item, cells).map(plain).join('\n')
const NOW = Date.parse('2026-12-31T12:03:00.000Z')

describe('a step', () => {
  it('is one line, without the folder that only the workspace knows', () => {
    const at = '/data/config/worktrees/thread-shop-8505d844'
    expect(shown(step(`cd ${at} && git status`))).toBe('▸ Run Command: git status')
    expect(shown(step(`cat ${at}/src/a.ts ${at}/b.ts`))).toBe('▸ Run Command: cat src/a.ts b.ts')
    expect(shown(step(`**/* · ${at}`, { tool: 'Search Files' }))).toBe('▸ Search Files: **/*')
    expect(shown(step('cat > a.ts <<EOF\n  one\nEOF'))).toBe('▸ Run Command: cat > a.ts <<EOF one EOF')
    // What is no folder of the workspace stays as it is
    expect(shown(step('cd /srv/shop && ls /data/orders.csv'))).toBe('▸ Run Command: cd /srv/shop && ls /data/orders.csv')
  })

  it('fits into the window, and says when it failed', () => {
    const line = shown(step(`echo ${'x'.repeat(300)}`, { step: 'failed' }), 60)
    expect([width(line), line.endsWith('…   failed')]).toEqual([60, true])
    expect(shown(step('a\u001b[31mred\u0007'))).not.toContain('\u001b')
  })
})

describe('what somebody writes', () => {
  const says = (text: string, more: Partial<CoworkThreadMessage> = {}): CoworkThreadMessage => ({ ...step(text), from: 'agent', tool: undefined, step: undefined, ...more })

  it('breaks between two words, and a point of a list stays under itself', () => {
    expect(shown(says('The export now uses the zone of the shop.\n\n- one test for winter and one for summer'), 24)).toBe('The export now uses the\nzone of the shop.\n\n- one test for winter\n  and one for summer')
    expect(shown(says('Use the zone of the shop, also in summer', { from: 'person', name: 'Olivia Owner' }), 30)).toBe('> Use the zone of the shop,\n  also in summer   Olivia\n  Owner')
    expect(linesOf(says('時間帯 の 輸出 を 直しました '.repeat(9)), 40).every((line) => width(plain(line)) <= 40)).toBe(true)
  })

  it('a question breaks the same way, and each of its lines has the colour', () => {
    expect(sentences('Should old exports be made again?', 24, 'warn')).toEqual([[{ text: 'Should old exports be', style: { tone: 'warn' } }], [{ text: 'made again?', style: { tone: 'warn' } }]])
  })

  it('leaves whole what is copied: code, a table, an address; and everything where no window is', () => {
    const address = `https://code.example.test/acme/shop/pull/${'1'.repeat(60)}`
    const code = 'a line of code that is wider than the window'
    for (const text of [`\`\`\`\n${code}\n\`\`\``, `    ${code}`, `| ${code} |`, address]) expect(shown(says(text), 30)).toBe(text)
    expect(shown(says(code.repeat(9)))).toBe(code.repeat(9))
    // After the code, sentences break again
    expect(shown(says(`\`\`\`\n${code}\n\`\`\`\nIt is a line of code that I wrote`), 30).endsWith('```\nIt is a line of code that I\nwrote')).toBe(true)
  })
})

describe('what it asks to be allowed', () => {
  const ask = { id: 'a', action: 'edit', what: 'src/a.ts', reason: null, inApp: false } as const

  it('shows signs that nobody sees, and says that a whole file goes', () => {
    const lines = askLines({ ...ask, edit: { replaces: 40, lines: [{ kind: 'removed', text: 'one' }, { kind: 'added', text: 'if (is\u202eAdmin) {' }, { kind: 'gap', text: '' }, { kind: 'same', text: 'two' }] } })
    expect(lines.map(plain)).toEqual(['It wants to change:', '  src/a.ts', '  The file has 40 lines now, and none of them stays.', '  - one', '  + if (is\\u{202e}Admin) {', '  … ', '    two'])
    expect(askLines({ ...ask, edit: { replaces: null, lines: [] } }).map(plain)).toEqual(['It wants to change:', '  src/a.ts'])
  })
})

describe('the list', () => {
  const threads = [madeUpThread({ state: 'needs_you', question: { needs: 'question', text: 'Which?', choices: [] }, costUsd: 0.52 }), madeUpThread({ title: 'Faster tests', costKnown: false })].map((thread) => ({ organisation: ACME, thread }))

  it('says nothing of a price that nobody knows', () => {
    expect(rowsOf(threads, 100, NOW).map(plain)).toEqual([
      ' 0198a1b2-c3d4  Export in the time zone of the shop  waits for you  3 min  0.52',
      ' 0198a1b2-c3d4  Faster tests                         finished       3 min      ',
    ])
    expect(plain(endLine(threads[1]!.thread))).toBe('✓ finished')
    expect(plain(endLine(madeUpThread()))).toBe('✓ finished   0.52 US dollars')
  })

  it('never is wider than the window, and keeps what it is about and how it stands', () => {
    const several = [...threads, { organisation: GLOBEX, thread: madeUpThread({ title: '時間帯 の 輸出 '.repeat(5) }) }]
    for (const cells of [60, 72, 80, 100, 200]) for (const line of rowsOf(several, cells, NOW).map(plain)) {
      expect([cells, line, width(line) <= cells]).toEqual([cells, line, true])
      expect(line).toMatch(/waits for you|finished/)
    }
  })
})

describe('the end', () => {
  it('has a number and words for each way', () => {
    const ways = [
      madeUpThread(), madeUpThread({ state: 'failed', error: { code: 'thread_failed', message: 'It does not know how' } }), madeUpThread({ state: 'stopped', stoppedBy: { userId: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1', name: 'Adam' } }),
      madeUpThread({ state: 'stopped', error: { code: 'budget_reached', message: 'x' }, budgetUsd: 2 }),
    ]
    expect(ways.map((thread) => `${codeOf(thread)} ${plain(endLine(thread))}`)).toEqual(['0 ✓ finished   0.52 US dollars', '1 ✗ failed: It does not know how', '1 ✗ stopped by Adam', '3 ✗ stopped: its budget of 2.00 US dollars is spent'])
  })
})
