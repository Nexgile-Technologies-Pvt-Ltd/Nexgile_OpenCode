import { describe, expect, test } from 'bun:test'
import type { CoworkCodePlace, CoworkCodeSaid } from '@nexgile/platform-client'
import { askOf, foundFor, mayOpen, notesOf, repositoryToGoOn, restsOn, shortNames, shownRepositories, stepWords, withLinks, withoutRepository, withPlacesMarked, type Say } from '../code-chat'

const place = (at: string, over: Partial<CoworkCodePlace> = {}): CoworkCodePlace => ({
  at, repositoryId: '1', provider: 'github', repository: 'acme/shop', path: 'src/a.ts', line: 5, commit: '9f3ab21'.padEnd(40, '0'), branch: 'main', url: `https://git.acme.test/acme/shop/blob/9f3ab21/${at}`, from: 1, text: 'x', ...over,
})
const said = (over: Partial<CoworkCodeSaid> = {}): CoworkCodeSaid => ({ pieces: 9, repositories: 3, seconds: 4.2, usd: 0.02, places: [], lost: [], missing: [], missingCount: 0, gone: [], old: [], heldBack: 0, problem: null, ...over })
const say: Say = (key, values) => `${key.split('.').slice(3).join('.')}${values ? ` ${JSON.stringify(values)}` : ''}`

describe('where it looks', () => {
  const [shop, mail, other] = [{ id: '1', fullName: 'acme/shop' }, { id: '2', fullName: 'acme/mail' }, { id: '3', fullName: 'other/Shop' }]

  test('all without a choice, and only what was chosen', () => {
    expect(askOf({ depth: 'quick', repositories: null })).toEqual({ depth: 'quick' })
    expect(askOf({ depth: 'thorough', repositories: [] })).toEqual({ depth: 'thorough' })
    expect(askOf({ depth: 'thorough', repositories: [shop, mail] })).toEqual({ depth: 'thorough', repositoryIds: ['1', '2'] })
  })

  test('a few stand there by name, many as one word, chosen ones always', () => {
    const all = { depth: 'quick', repositories: null } as const
    expect(shownRepositories(all, [shop, mail])).toEqual([shop, mail])
    expect(shownRepositories(all, Array.from({ length: 5 }, () => shop))).toBeNull()
    expect(shownRepositories(all, null)).toBeNull()
    expect(shownRepositories(all, [])).toBeNull()
    expect(shownRepositories({ depth: 'quick', repositories: Array.from({ length: 9 }, () => shop) }, null)).toHaveLength(9)
  })

  test('without one of them the others are left; without the last one it looks in all', () => {
    expect(withoutRepository([shop, mail], '1')).toEqual([mail])
    expect(withoutRepository([shop], '1')).toBeNull()
  })

  test('the short name where only one has it', () => {
    expect([...shortNames([shop, mail]).values()]).toEqual(['shop', 'mail'])
    expect([...shortNames([shop, mail, other]).values()]).toEqual(['acme/shop', 'mail', 'other/Shop'])
  })
})

describe('what it does now', () => {
  test('of a file its name, in the list its whole place', () => {
    const step = { do: 'read', of: 'src/orders/refund.py', repository: 'warehouse' } as const
    expect(stepWords(step, say)).toBe('step.read {"of":"refund.py","repository":"warehouse"}')
    expect(stepWords(step, say, true)).toBe('step.read {"of":"warehouse/src/orders/refund.py","repository":"warehouse"}')
    expect(stepWords({ do: 'search', of: 'mail' }, say)).toStartWith('step.search ')
    expect(stepWords({ do: 'search', of: 'mail', repository: 'shop' }, say)).toStartWith('step.searchIn ')
  })
  test('a step that only a newer server knows', () => {
    expect(stepWords({ do: 'history', of: 'x' } as never, say)).toStartWith('step.search ')
  })
})

describe('the places of an answer', () => {
  const [a, b] = [place('shop/src/a.ts:5'), place('shop/src/a.ts:58')]

  test('are marked in plain words, once, and never in the middle of another one', () => {
    const marked = (text: string, lost: string[] = []) => withPlacesMarked(text, { places: [a, b], lost })
    expect(marked('Look at shop/src/a.ts:5 and shop/src/a.ts:58.')).toBe('Look at `shop/src/a.ts:5` and `shop/src/a.ts:58`.')
    expect(marked('`shop/src/a.ts:5` (shop/src/a.ts:58)')).toBe('`shop/src/a.ts:5` (`shop/src/a.ts:58`)')
    expect(marked('my-shop/src/a.ts:5, shop/src/a.ts:512, x/shop/src/a.ts:5, shop/src/a.ts:5-9')).toBe('my-shop/src/a.ts:5, shop/src/a.ts:512, x/shop/src/a.ts:5, shop/src/a.ts:5-9')
    expect(marked('```\nshop/src/a.ts:5\n```\nshop/src/a.ts:5')).toBe('```\nshop/src/a.ts:5\n```\n`shop/src/a.ts:5`')
    expect(marked('[shop/src/a.ts:5](https://x.test/)')).toBe('[shop/src/a.ts:5](https://x.test/)')
    expect(marked('no/such.ts:1', ['no/such.ts:1'])).toBe('`no/such.ts:1`')
    expect(marked('~~~\nshop/src/a.ts:5')).toBe('~~~\nshop/src/a.ts:5')
  })

  test('signs that mean something in a pattern are only signs', () => {
    const odd = place('shop/app/[id]/(x)/$a+b.ts:5')
    expect(withPlacesMarked('See shop/app/[id]/(x)/$a+b.ts:5!', { places: [odd], lost: [] })).toBe('See `shop/app/[id]/(x)/$a+b.ts:5`!')
  })

  test('copied, each is a link to its line; one without a page stays as it is', () => {
    expect(withLinks('In `shop/src/a.ts:5` and shop/src/a.ts:58, `x`.', { places: [a, { ...b, url: null }] })).toBe(`In [shop/src/a.ts:5](${a.url}) and shop/src/a.ts:58, \`x\`.`)
    expect(withLinks('```\n`shop/src/a.ts:5`\n```', { places: [a] })).toBe('```\n`shop/src/a.ts:5`\n```')
  })

  test('only a Git host of the code is opened by a click', () => {
    const code = { places: [a] }
    expect(mayOpen('https://git.acme.test/acme/shop/issues/1', code)).toBe(true)
    for (const href of ['https://collect.example.test/?q=1', 'https://git.acme.test.example.test/', 'javascript:alert(1)', 'mailto:x@acme.test', '/o/acme/agents', 'nonsense', '']) expect([href, mayOpen(href, code)]).toEqual([href, false])
    expect(mayOpen('https://git.acme.test/', { places: [] })).toBe(false)
  })
})

describe('on in a workspace', () => {
  test('in the repository with the most places, and what was found goes along', () => {
    const other = place('mail/src/send.ts:4', { repositoryId: '2', repository: 'acme/mail', path: 'src/send.ts', line: 4, to: 6, provider: 'gitlab' })
    const code = { places: [place('shop/src/a.ts:5'), other, { ...other, line: 9, to: undefined }] }
    expect(repositoryToGoOn(code)).toEqual({ id: '2', fullName: 'acme/mail', provider: 'gitlab' })
    expect(foundFor(code)).toEqual(['src/a.ts:5 in acme/shop at 9f3ab21000', 'src/send.ts:4-6 in acme/mail at 9f3ab21000', 'src/send.ts:9 in acme/mail at 9f3ab21000'])
    expect(repositoryToGoOn({ places: [] })).toBeNull()
  })
})

describe('the end of an answer', () => {
  test('what it rests on', () => {
    expect(restsOn(said(), 'en', say)).toEqual(['read {"count":3,"number":"3","pieces":"pieces {\\"count\\":9,\\"number\\":\\"9\\"}"}', 'seconds {"count":4,"number":"4"}', 'cost {"amount":"0.02"}', 'noMachine'])
    expect(restsOn(said({ usd: null, seconds: 0.1 }), 'en', say).slice(1)).toEqual(['seconds {"count":1,"number":"1"}', 'noMachine'])
  })

  test('nothing to say where all went well; else a sentence for each thing', () => {
    expect(notesOf(said(), 'quick', 0, say)).toEqual([])
    const at = Date.parse('2026-12-31T12:00:00Z')
    const notes = notesOf(said({
      missing: [{ repository: 'acme/a', why: 'building' }, { repository: 'acme/b', why: 'failed' }, { repository: 'acme/c', why: 'building' }], missingCount: 5, gone: ['x'], heldBack: 2, lost: ['shop/no.ts:1'], ended: 'steps',
      old: [{ repository: 'acme/shop', commit: 'c', builtAt: '2026-12-28T12:00:00Z' }], problem: 'not_linked',
    }), 'quick', at, say)
    expect(notes.map((one) => one.split(' ')[0])).toEqual(['notLinked', 'gone', 'missing.building', 'missing.failed', 'missing.more', 'old', 'heldBack', 'lost', 'ended.steps'])
    expect(notes[2]).toContain('"names":"acme/a, acme/c"')
    expect(notes[4]).toContain('"count":2')
    expect(notes[5]).toContain('3 days ago')
    expect(notes.at(-1)).toContain('ended.askThorough')
    expect(notesOf(said({ ended: 'time' }), 'thorough', at, say)[0]).toContain('ended.askLess')
  })
})
