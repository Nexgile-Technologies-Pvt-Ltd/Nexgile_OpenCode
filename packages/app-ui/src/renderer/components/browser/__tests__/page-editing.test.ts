/** What the panel and the card know of the changes by hand (SHW-5), against a made-up browser that counts its list as the real one does. */
import { describe, expect, test } from 'bun:test'
import type { PageEdit, PageEditLook, PageEdits } from '@nexgile/shared/protocol'
import { PageEditing, shownEdit, tokenFor, type PageEditingApi } from '../page-editing'

const look: PageEditLook = {
  target: { path: [{ selector: '.pay' }], tagName: 'button', name: 'Pay', role: 'button', classes: 'bg-teal-600 pay' },
  values: { 'background-color': '#0d9488', padding: '6px 14px 6px 14px', 'font-size': '14px' },
  words: { text: 'Pay', from: 'text' },
  order: { index: 2, count: 3 },
  url: 'http://localhost/basket',
  tokens: [
    { name: 'brand', css: 'var(--brand)', value: '#00897b', kind: 'colour', variable: '--brand' },
    { name: 'accent-strong', css: '#0d9488', value: '#0d9488', kind: 'colour' },
    { name: 'teal-600', css: '#0d9488', value: '#0d9488', kind: 'colour', isScale: true },
  ],
}

function browser() {
  let rev = 0
  let edits: PageEdit[] = []
  const calls: string[] = []
  const waiting: (() => void)[] = []
  const state = { isSlow: false, fails: '' }
  const answer = (): PageEdits => ({ rev, edits, states: Object.fromEntries(edits.map(edit => [edit.id, 'on' as const])) })
  const api: PageEditingApi = {
    look: async (path) => { calls.push(path ? 'look' : 'leave'); return path ? look : null },
    list: async (seen, next) => {
      calls.push(next ? `set ${seen} ${next.map(edit => edit.to).join('|')}` : 'list')
      if (state.isSlow) await new Promise<void>((done) => { waiting.push(done) })
      if (state.fails) throw new Error(state.fails)
      if (!next) return answer()
      if (seen !== rev) return { ...answer(), isLate: true as const }
      edits = next
      rev += 1
      return answer()
    },
    pictures: async () => ({ before: 'b', after: 'a' }),
  }
  let ids = 0
  return { api, calls, state, go: () => waiting.splice(0).forEach(done => done()), editing: new PageEditing(api, () => `i${++ids}`), other: (next: PageEdit[]) => { edits = next; rev += 1 }, get edits() { return edits } }
}
const settled = () => new Promise(done => setTimeout(done, 5))

describe('PageEditing', () => {
  test('a held arrow key makes one order at a time, with the newest value', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.calls.length = 0
    b.state.isSlow = true
    for (const size of [15, 16, 17, 18]) b.editing.setValue('font-size', `${size}px`)
    expect(b.editing.valueOf('font-size')).toBe('18px')
    expect(b.calls).toEqual(['set 0 15px'])
    b.go(); await settled(); b.go(); await settled()
    expect(b.calls).toEqual(['set 0 15px', 'set 1 18px'])
    expect(b.edits.map(edit => [edit.from, edit.to])).toEqual([['14px', '18px']])
    expect(b.editing.now().isBusy).toBe(false)
  })

  test('somebody else was faster: theirs stays, what was changed here comes on top, and the person is told', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.other([{ id: 'x', url: look.url, target: { ...look.target, path: [{ selector: 'h1' }] }, what: 'words', from: 'a', to: 'theirs' }])
    b.editing.setValue('words', 'Pay now')
    await settled()
    expect(b.edits.map(edit => edit.to)).toEqual(['theirs', 'Pay now'])
    expect(b.editing.now().problem).toEqual({ kind: 'late' })
  })

  test('the list follows what the browser says, and the panel goes with its page', async () => {
    const b = browser()
    b.editing.open(look)
    b.editing.follow(0, look.url)
    await settled()
    b.other([{ id: 'x', url: look.url, target: look.target, what: 'words', from: 'Pay', to: 'theirs' }])
    b.editing.follow(1, `${look.url}#top`)
    await settled()
    expect(b.editing.valueOf('words')).toBe('theirs')
    expect(b.editing.now().look).not.toBeNull()
    b.editing.follow(1, 'http://localhost/other')
    expect(b.editing.now().look).toBeNull()
  })

  test('names: the element\'s own class first, then the project\'s; the name of now is no change', async () => {
    expect(tokenFor(look, 'background-color', '#0D9488')?.name).toBe('teal-600')
    expect(tokenFor({ ...look, target: { ...look.target, classes: 'pay' } }, 'background-color', '#0d9488')?.name).toBe('accent-strong')
    const b = browser()
    b.editing.open(look)
    await settled()
    b.editing.setValue('background-color', 'var(--brand)', look.tokens[0])
    await settled()
    expect(shownEdit(b.edits[0]!)).toEqual({ from: 'teal-600', to: 'brand' })
    expect(b.edits[0]!.toToken).toEqual({ name: 'brand', variable: '--brand' })
    b.editing.setValue('background-color', '#0d9488', look.tokens[2])
    await settled()
    expect(b.edits).toEqual([])
  })

  test('a value that loads or runs something, or that the element does not have, does not leave the panel', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.calls.length = 0
    b.editing.setValue('background-color', 'url(https://elsewhere.test/a.png)')
    b.editing.setValue('padding', '1px; display: none')
    b.editing.setValue('border-radius', '4px')
    await settled()
    expect(b.calls).toEqual([])
    expect(b.editing.now()).toMatchObject({ isBusy: false, problem: null })
  })

  test('taking back: the last one, one of the list, and the newest of the element', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.editing.setValue('words', 'Pay now')
    b.editing.setValue('font-size', '20px')
    b.editing.setValue('order', '1')
    await settled()
    expect(b.editing.lastOfThis()?.what).toBe('order')
    b.editing.takeBack()
    b.editing.takeBack(b.editing.now().list.edits[0]!.id)
    await settled()
    expect(b.edits.map(edit => edit.what)).toEqual(['font-size'])
  })

  test('the element around: the panel goes to it, unless the person selected another one meanwhile', async () => {
    const b = browser()
    const list: PageEditLook = { ...look, target: { path: [{ selector: 'ul' }], tagName: 'ul', name: '', role: 'list' }, around: undefined }
    const answers: ((look: PageEditLook | null) => void)[] = []
    b.api.look = path => new Promise((done) => { if (path) answers.push(done); else done(null) })
    b.editing.open(look)
    await b.editing.openAround()
    expect([b.editing.now().look, answers.length]).toEqual([look, 0])
    const inside = { ...look, around: [{ selector: 'ul' }] }
    b.editing.open(inside)
    void b.editing.openAround()
    answers.shift()!(list)
    await settled()
    expect(b.editing.now().look).toEqual(list)
    b.editing.open(inside)
    void b.editing.openAround()
    b.editing.open(look)
    answers.shift()!(list)
    await settled()
    expect(b.editing.now().look).toEqual(look)
  })

  test('closing puts the page back, and what was changed can be shown again', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.editing.setValue('words', 'Pay now')
    await settled()
    await b.editing.close()
    expect(b.edits).toEqual([])
    expect(b.editing.now()).toMatchObject({ look: null, putAway: [{ to: 'Pay now' }] })
    await b.editing.showAgain()
    expect(b.edits.map(edit => edit.to)).toEqual(['Pay now'])
    expect(b.editing.now().putAway).toEqual([])
  })

  test('sending empties the list only when the words went out; pressing twice sends once', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.editing.setValue('words', 'Pay now')
    const sent: number[] = []
    expect(await b.editing.send(() => { throw new Error('no line') })).toBe(false)
    expect(b.editing.now().problem).toEqual({ kind: 'failed', text: 'no line' })
    expect(b.edits).toHaveLength(1)
    const both = await Promise.all([b.editing.send((edits) => { sent.push(edits.length) }), b.editing.send((edits) => { sent.push(edits.length) })])
    expect(both).toEqual([true, false])
    expect(sent).toEqual([1])
    expect(b.edits).toEqual([])
  })

  test('the browser does not take a change: the list says what is on the page, and why', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    b.state.fails = 'The page is closed.'
    b.editing.setValue('words', 'Pay now')
    await settled()
    expect(b.editing.now().problem).toEqual({ kind: 'failed', text: 'The page is closed.' })
    expect(b.editing.now().isBusy).toBe(false)
    b.state.fails = ''
    await b.editing.refresh()
    expect(b.editing.now().list.edits).toEqual([])
  })

  test('no answer: what was changed stays, goes on once the line is there, and is not taken for somebody else\'s', async () => {
    const b = browser()
    b.editing.open(look)
    await settled()
    for (const isTaken of [false, true]) {
      const words = isTaken ? 'Pay later' : 'Pay today'
      b.state.fails = 'Request timeout: browser-pane:edit-page (30000ms)'
      b.editing.setValue('words', words)
      await settled()
      expect(b.editing.now()).toMatchObject({ problem: { kind: 'away' }, isBusy: false })
      expect(b.editing.valueOf('words')).toBe(words)
      // Sending waits for it too
      expect(await b.editing.send(() => { throw new Error('never') })).toBe(false)
      b.editing.setValue('font-size', isTaken ? '18px' : '16px')
      await settled()
      // The order arrived and only its answer was lost
      if (isTaken) b.other(b.editing.now().list.edits)
      b.state.fails = ''
      await b.editing.tryAgain()
      expect(b.editing.now()).toMatchObject({ problem: null, isBusy: false })
      expect(b.edits.map(edit => edit.to).sort()).toEqual([isTaken ? '18px' : '16px', words])
      expect(b.editing.now().list.edits).toEqual(b.edits)
    }
    // Nothing waits any more: nothing is asked
    b.calls.length = 0
    await b.editing.tryAgain()
    expect(b.calls).toEqual([])
  })
})
