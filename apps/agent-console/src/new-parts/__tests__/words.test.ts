/** What the page "New parts" says of each part, of what it needs and of what stands still without it, in both languages. */
import { expect, test } from 'bun:test'
import { AREA_PART_NAMES, AREA_PARTS, NEED_KINDS } from '@nexgile/agent-spec/parts'
import { textsOf } from '../../i18n/all.ts'
import type { TextKey } from '../../i18n/index.ts'
import { partOf, titleOf } from '../title.ts'
import { lackingOf, lockedUnder, type Need, needWords, type PartNow, stageOf, type Stop, stopWords, togetherWith, triedShort, type WaitingPart } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
/** A text of its own, whole: no key, no place that nobody has filled, no gap where a word is missing. */
const isWhole = (text: string): boolean => text.length > 5 && !/newParts|\{\{|\}\}|undefined| {2}|, ?\./.test(text)

const part = (name: PartNow['name'], more: Partial<PartNow> = {}): PartNow => ({ name, state: 'off', from: null, fixed: null, change: null, lacks: [], needs: [], ...more }) as PartNow
const need = (kind: Need['kind'], more: Partial<Need> = {}): Need => ({ kind, must: true, isThere: false, roles: kind === 'model' ? ['main'] : [], why: null, ...more })
const all = (...parts: PartNow[]): ReadonlyMap<string, PartNow> => new Map(parts.map((one) => [one.name, one]))

test('each part has its name, and each thing that it needs has its sentence with the reason, in both languages', () => {
  const wrong = [en, de].flatMap((texts) =>
    AREA_PART_NAMES.flatMap((name) => {
      const needs = partOf(name)?.needs ?? []
      const said = needs.map((one) => needWords(texts, name, need(one.kind, { must: one.must, roles: 'roles' in one ? [...one.roles] : [] })))
      return [titleOf(texts, name), ...said].filter((text, index) => (index === 0 ? text === name || text === '' : !isWhole(text)))
    }),
  )
  expect(wrong).toEqual([])
  // each kind has both sentences, also one that no part uses in this way yet
  expect([en, de].flatMap((texts) => NEED_KINDS.flatMap((kind) => [true, false].map((must) => needWords(texts, 'chat', need(kind, { must }))))).filter((text) => /newParts|\{\{/.test(text))).toEqual([])
})

test('a box that an account at another company can stand in for keeps the reason for which the part wants it', () => {
  const boxes = AREA_PART_NAMES.flatMap((name) => (partOf(name)?.needs ?? []).flatMap(({ kind }) => (kind === 'box' || kind === 'computer_box' ? [[name, kind] as const] : [])))
  expect(boxes).toContainEqual(['computers', 'computer_box'])
  expect(boxes).toContainEqual(['sealed_box', 'box'])
  for (const [name, kind] of boxes) for (const texts of [en, de]) for (const must of [true, false]) expect([name, needWords(texts, name, need(kind, { must }))]).toEqual([name, expect.stringMatching(/, \S+ [^,]+\. /)])
})

test('what stands still has a sentence for one and for more, and names only what a person has named', () => {
  const stop = (what: string, count: number, names: string[] = []) => ({ what, count, names }) as Pick<Stop, 'what' | 'count' | 'names'>
  expect([1, 3].map((count) => stopWords(en, stop('conversations', count)))).toEqual(['1 conversation is open', '3 conversations are open'])
  expect(stopWords(en, stop('releases', 2, ['refund', 'claims']))).toBe('2 packages use it: “refund” and “claims”')
  expect(stopWords(en, stop('releases', 7, ['refund', 'claims']))).toBe('7 packages use it, such as “refund” and “claims”')
  expect(stopWords(de, stop('parts', 1, ['channels']))).toContain(`„${titleOf(de, 'channels')}“`)
  // the id of a conversation says nothing to anybody
  expect(stopWords(en, stop('conversations', 1, ['6f1c']))).toBe('1 conversation is open')
  // a newer Runtime counts something that this page does not know
  expect(stopWords(en, stop('telepathy', 2, ['x']))).toBe('2 other things work with it')
})

test('a part can go on, lacks something, or is not for this page', () => {
  const chat = part('chat')
  const channels = part('channels', { lacks: ['chat'] })
  expect(stageOf(channels, all(chat, channels), [])).toBe('ready')
  expect(togetherWith(channels, all(chat, channels)).map(({ name }) => name)).toEqual(['chat', 'channels'])

  // what the part under it needs counts too, and what it can do without does not
  const noModel = part('chat', { needs: [need('model'), need('mail', { must: false })] })
  expect(lackingOf(channels, all(noModel, channels)).map((one) => [one.part.name, one.need.kind])).toEqual([['chat', 'model']])
  expect(stageOf(channels, all(noModel, channels), [])).toBe('missing')
  expect(stageOf(part('chat', { needs: [need('model', { isThere: true })] }), all(), [])).toBe('ready')

  // a part under it that the settings file keeps off
  const locked = part('chat', { fixed: 'locked' })
  expect(lockedUnder(channels, all(locked, channels)).map(({ name }) => name)).toEqual(['chat'])
  expect(stageOf(channels, all(locked, channels), [])).toBe('missing')

  expect(stageOf(locked, all(locked), [])).toBeNull()
  expect(stageOf(chat, all(chat), [{ part: 'chat' } as WaitingPart])).toBeNull()
  expect(stageOf(part('chat', { state: 'on', fixed: 'in_file' }), all(), [])).toBe('on')
})

test('how it was tried has its day, except with a made-up service', () => {
  expect(AREA_PART_NAMES.flatMap((name) => [en, de].map((texts) => triedShort(texts, AREA_PARTS[name].tried))).filter((text) => !isWhole(text))).toEqual([])
  expect(triedShort(en, { ...AREA_PARTS.chat.tried, with: 'account', on: '2026-12-28' }, '2026-12-31')).toMatch(/^Real account · 28\u00A0Dec$/)
  expect(triedShort(de, { ...AREA_PARTS.chat.tried, with: 'account', on: '2026-12-28' }, '2026-12-31')).toMatch(/28\.\u00A0Dez\.$/)
  // a day of last year is not taken for one that comes
  expect([en, de].map((texts) => triedShort(texts, { ...AREA_PARTS.chat.tried, with: 'account', on: '2026-12-28' }, '2027-01-01'))).toEqual([expect.stringMatching(/ 28\u00A0Dec\u00A02026$/), expect.stringMatching(/ 28\.12\.2026$/)])
})

test('the sentences that name a part or this page by hand name them as they are called today, in both languages', () => {
  // they stand on pages that do not load the words of all parts
  const SETTINGS: readonly TextKey[] = ['connect.closed.off', 'channels.closed.off', 'channels.none.off', 'secrets.list.none.off', 'models.closed.off', 'mcp.onlyFile', 'bases.index.onlyInFile', 'agents.release.missing.connections.off']
  for (const texts of [en, de]) {
    const quoted = (words: string): string => texts.t('runs.quoted', { text: words })
    for (const key of SETTINGS) expect([key, texts.t(key)]).toEqual([key, expect.stringContaining(quoted(titleOf(texts, 'settings')))])
    for (const key of SETTINGS.slice(0, -1)) expect([key, texts.t(key)]).toEqual([key, expect.stringContaining(quoted(texts.t('newParts.title')))])
    expect(texts.t('bases.help.kindOff')).toContain(quoted(titleOf(texts, 'files')))
  }
})
