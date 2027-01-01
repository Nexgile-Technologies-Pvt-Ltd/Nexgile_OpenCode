/**
 * A person approves an entry of the business map by its page (ONT-6), and reads a step on its side page (STU-4). So both say everything:
 * each small change that the format allows has to change what stands there.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { describeChanges, type Version } from '@nexgile/agent-spec/changes'
import type { Json } from '@nexgile/agent-spec/expr'
import type { Workflow } from '@nexgile/agent-spec/schema'
import type { StudioMapKind } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { everyChange, versionOf } from '@nexgile/agent-spec/changes/__tests__/every-change'
import { pictureOf, textOf, type PictureLane } from '@nexgile/agent-picture'
import { contextOf, factsInWords, laneWords, rowsOf as rowsOfStep, startWords } from '../canvas/facts'
import { speakerOf } from '../changes/phrase'
import { formLine, limitLines, shapeLines } from '../data-words'
import { rowsOf as rowsOfEntry } from '../ontology/entry-words'

setupI18n()
const { t } = i18n
const spoken = i18n.resolvedLanguage
beforeAll(() => { i18n.resolvedLanguage = 'en' })
afterAll(() => { i18n.resolvedLanguage = spoken })

/** What is another one for the comparison of two versions. Nothing: the order of a list that has none, or a field that says what holds anyway. */
const meaningOf = (before: Version, after: Version, internal: readonly string[]): string[] =>
  describeChanges(before, after).changes.map(({ key, kind }) => `${key}.${kind}`).filter((one) => !internal.includes(one))

/** The words of a value that stays the same over many changes are made once. */
function once<Value extends object, Words>(words: (value: Value) => Words): (value: Value) => Words {
  const made = new WeakMap<Value, Words>()
  return (value) => {
    if (!made.has(value)) made.set(value, words(value))
    return made.get(value)!
  }
}

const KINDS = { objects: 'object', links: 'link', things: 'thing', matches: 'match', words: 'word', reads: 'read', rules: 'rule', actions: 'action', numbers: 'number', examples: 'example' } as const satisfies Record<string, StudioMapKind>
type MapPart = keyof typeof KINDS

/** "true" is another way to write "always". */
const meant = (content: object): string => JSON.stringify(content).replaceAll('"when":"true"', '"when":"always"')

/** How many small changes there are at least, for each part of the map: fewer would say that the examples have lost some. */
const AT_LEAST: Record<MapPart, number> = { objects: 2_000, links: 70, things: 10, matches: 10, words: 5, reads: 4_000, rules: 800, actions: 3_700, numbers: 90, examples: 30 }
test.each(Object.keys(KINDS) as MapPart[])('each small change to an entry of the map changes what its page says: %s', (part) => {
  const unseen: string[] = []
  let tried = 0
  const said = once((content: object) => JSON.stringify(rowsOfEntry(t, KINDS[part], content as Record<string, unknown>)))
  for (const { what, before, after } of everyChange([part])) {
    const [id, was] = Object.entries(before.model[part])[0]!
    const is = after.model[part][id]
    // the title stands above the rows
    if (!is || was.title !== is.title || meant(was) === meant(is)) continue
    tried++
    // the id of a row stands in the record of a decision, and decides nothing. From which moment of the company map an entry was taken says a part of the page of its own (`company-map/FromMap.tsx`)
    if (said(was) === said(is)) unseen.push(...meaningOf(before, after, ['row.renamed']).filter((key) => !/^\w+\.company_map\.\w+$/.test(key)).map((key) => `${key}: ${what}`))
  }
  expect(unseen).toEqual([])
  expect(tried, part).toBeGreaterThan(AT_LEAST[part])
}, 60_000)

test('each small change to a step changes the picture or its side page', () => {
  const unseen: string[] = []
  let tried = 0
  const { model } = versionOf({})
  /** What stands there: about the flow, about each of its steps, and between them. Each is written when it is asked for. */
  const said = once((workflow: Workflow) => {
    const picture = pictureOf('workflows/w.yaml', workflow)
    const context = contextOf(t, model, picture, new Map())
    const lanes: PictureLane[] = [picture.main, ...picture.steps.flatMap((step) => [...step.lanes, ...(step.failure ? [step.failure] : [])])]
    const parts: (() => unknown)[] = [
      () => startWords(t, { ...workflow }),
      ...picture.steps.map((step) => () => [step.title, textOf(step.value.description), rowsOfStep(context, step), factsInWords(context, step)]),
      () => lanes.map((lane) => [laneWords(context, lane), lane.links]),
    ]
    const words: string[] = []
    return { of: [null, ...picture.steps.map((step) => step.value), null], words: (i: number) => (words[i] ??= JSON.stringify(parts[i]!())) }
  })
  /** Whether all of it is the same. The steps that are other ones come first: when their words differ, nobody has to write those of the others. */
  const isSame = (was: Workflow, is: Workflow): boolean => {
    const [old, now] = [said(was), said(is)]
    const places = [...now.of.keys()].sort((a, b) => Number(old.of[a] === now.of[a]) - Number(old.of[b] === now.of[b]))
    return old.of.length === now.of.length && places.every((i) => old.words(i) === now.words(i))
  }
  for (const { what, before, after } of everyChange(['workflows'])) {
    // the page about a whole workflow is another one
    if (!/: steps\./.test(what)) continue
    const [id, was] = Object.entries(before.model.workflows)[0]!
    const is = after.model.workflows[id]!
    tried++
    // ids are names for the file. There, a second attempt never comes, so the wait before it is none
    if (isSame(was, is)) unseen.push(...meaningOf(before, after, ['step.renamed', 'branch.renamed', 'form_field.renamed']).map((key) => `${key}: ${what}`)
      // which question and classes were measured says a digest, and the check of the package when it is another one by now
      .filter((one) => !/set_right\.of = /.test(one)).filter((one) => !/steps\.1[23]\.retry\.wait /.test(one))
      // blocks become a page and a value becomes JSON, whether the file says so or not
      .filter((one) => !/^step\.as\.removed: .*steps\.1[79]\.as gone/.test(one))
      // a heading of a list of parts is a large one, whether the file says so or not
      .filter((one) => !/^step\.blocks\.changed: .*steps\.17\.blocks\.0\.level gone/.test(one)))
  }
  expect(unseen).toEqual([])
  expect(tried).toBeGreaterThan(1_000)
  // 35 seconds on a busy machine
}, 240_000)

describe('the words for data', () => {
  const say = speakerOf(t, 'action')
  test('what is in a list and in a field with fields, how small and how large, and what is personal', () => {
    expect(shapeLines({
      type: 'object',
      properties: {
        orders: { type: 'array', maxItems: 5, items: { type: 'object', properties: { sku: { type: 'string', maxLength: 1 }, buyer: { type: 'object', properties: { name: { type: 'string', personal: true } }, required: ['name'] } }, required: ['sku'] } },
        share: { type: 'integer', minimum: 1, maximum: 1_000, nullable: true, title: 'The share' },
        state: { type: 'string', enum: ['open', 'closed'], description: 'As the shop says it.' },
      },
      required: ['orders', 'share'],
    }, say)).toEqual([
      'orders: a list. At most 5 items.',
      'each of orders: a group of fields.',
      'sku of each of orders: a text. At most 1 character.',
      'buyer of each of orders: a group of fields, can be left out.',
      'name of buyer of each of orders: a text. It says something about a person.',
      'share: a whole number. At least 1. At most 1,000. It may be empty. Its title: The share.',
      'state: one of open or closed, can be left out. As the shop says it.',
    ])
    expect(shapeLines({ type: 'array', minItems: 1, items: { type: 'string' } }, say)).toEqual(['a list', 'At least 1 item.', 'each item: a text.'])
    expect(shapeLines({ type: 'object', properties: {} }, say)).toEqual(['a group of fields'])
    expect(shapeLines({ type: 'object', properties: { askedBy: { type: 'string', from_person: 'email', title: 'For' } }, required: ['askedBy'] }, say)).toEqual([
      'askedBy: a text. It is the email address of the person for whom it is done, and the Runtime writes it from the list of people. Its title: For.',
    ])
  })
  test('each limit says which value it adds up', () => {
    const sum = { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' }
    expect(limitLines(sum, say)).toEqual(['At most EUR\u00a05,000.00 a day for each agent. It adds up “amount”.'])
    expect(limitLines([sum, { count_of: 'actions', max: 3, per: 'day', for: 'agent' }, { ...sum, sum_of: '${input.fee}', max: '1.00' }], say)).toEqual([
      'At most EUR\u00a05,000.00 a day for each agent. It adds up “amount”.', 'At most 3 times a day for each agent.', 'At most EUR\u00a01.00 a day for each agent. It adds up “fee”.',
    ])
    expect(limitLines({ max: 'none', reason: 'It changes nothing outside.' }, say)).toEqual(['No limit. The reason: It changes nothing outside.'])
  })
  test('a form says what a person may write', () => {
    const form: Json[] = [
      { id: 'a', label: 'Which one', kind: 'choice', required: true, options: [{ value: 'x', label: 'The X' }, { value: 'no', label: 'no' }], help: 'Take one.' },
      { id: 'b', label: 'How many', kind: 'number', min: '0', max: '9.5' },
      { id: 'c', label: 'Since when', kind: 'date', min: '2027-01-31' },
      { id: 'd', label: 'Why', kind: 'text', max_length: 1_000 },
      { id: 'e', label: 'The letter', kind: 'file', max_bytes: 1_000_000, types: ['application/pdf', 'image/*'] },
    ]
    expect(form.map((field) => formLine(field, say))).toEqual([
      'Which one (has to be filled in): one of these: The X (x), no. Take one.',
      'How many: a number. At least 0. At most 9.5.',
      'Since when: a day. Not before Jan 31, 2027.',
      'Why: a text. At most 1,000 characters.',
      'The letter: a file. At most 976.6 kB (1,000,000 bytes). Kinds of files: application/pdf and image/*.',
    ])
  })
})
