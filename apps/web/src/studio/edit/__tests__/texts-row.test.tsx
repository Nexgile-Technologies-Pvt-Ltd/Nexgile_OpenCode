/** "Texts it knows" of an agent (LIB-3): what stands there, what a choice writes into the file, and that an older page of an agent stays as it was. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { bytesOfWords, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS, type Json, type StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { placed, textsKnown, titlesOfTexts, toldByPackage } from '../texts-known'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const skill = (name: string, body: string): [string, Uint8Array] => [`skills/${name}/SKILL.md`, bytesOfWords(`---\nname: ${name}\ndescription: What ${name} says.\n---\n${body}`)]
const refund: PackageFiles = new Map([...example('refund'), skill('how-we-write', '# How we write to customers\n\nShort sentences.\n'), skill('our-products', '# Our products\n\nA kit is a box.\n'), skill('damages', 'No heading here.\n')])
const set = (files: PackageFiles, path: StepPath, value: Json): PackageFiles => {
  const done = edit(files, { do: 'setField', file: READER, path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const knowing = (always: Json, opened?: Json) => { const files = set(refund, ['always_read'], always); return set(files, ['skills'], opened ?? []) }
const formOf = (files: PackageFiles, more: Partial<Editing> = {}) => {
  const editing = { files, model: readPackage(files).package.model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['lib']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={READER} path={[]} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
/** Each text with the words of what is chosen for it. */
const rowsOf = (html: string) => [...html.matchAll(/data-text-known="([^"]+)" data-text-read="([^"]+)"[\s\S]*?<option value="[^"]*" selected="">([^<]*)</g)].map(([, name, at, words]) => [name, at, words])

describe('the row', () => {
  test('says of each text when the agent reads it, those that it always reads first and in their order', () => {
    const html = formOf(knowing(['our-products', 'how-we-write'], ['damages']))
    expect(rowsOf(html)).toEqual([['our-products', '1', 'Always, first'], ['how-we-write', '2', 'Always, second'], ['damages', 'opened', 'When it needs it']])
    expect(textOf(html)).toContain('Texts it knows Our products Always, first Always, second When it needs it How we write to customers')
    expect(textOf(html)).toMatch(/What it always reads takes about \d+ tokens in each call of the model: \d+ of 60,000 characters\./)
    expect(html).toContain('aria-label="How we write to customers: when the agent reads it"')
  })

  test('takes the place of the two fields, and stands above the sources of an answer', () => {
    const html = formOf(knowing(['our-products'], ['damages']), { groupsOn: new Set(['lib', 'saf']) })
    expect(html).not.toContain('data-field="skills"')
    expect(html).not.toContain('data-field="always_read"')
    expect(html).not.toContain('data-more-field="always_read"')
    expect(html.match(/data-sources=/g)).toHaveLength(1)
    expect(html.indexOf('data-sources')).toBeGreaterThan(html.indexOf('data-texts-known'))
  })

  test('without the switch everything is as it was, unless the package has such texts already', () => {
    const html = formOf(set(refund, ['skills'], ['damages']), { groupsOn: new Set() })
    expect(html).not.toContain('data-texts-known')
    expect(html).toContain('data-field="skills"')
    expect(html).not.toContain('always_read')
    expect(rowsOf(formOf(knowing(['our-products']), { groupsOn: new Set() }))).toHaveLength(1)
  })

  test('says what to do when there is nothing yet', () => {
    expect(textOf(formOf(set(refund, ['skills'], [])))).toContain('Texts it knows This agent knows no text yet. Add a text')
    const bare = new Map([...example('refund')].filter(([path]) => !path.startsWith('skills/')))
    expect(textOf(formOf(set(bare, ['skills'], [])))).toContain('This project has no text yet. Write one, or take one of your organisation, under Project, Skills.')
  })

  test('warns at half of the room and names the text when it is full', () => {
    const long = (count: number) => new Map([...knowing(['our-products', 'how-we-write']), skill('our-products', `${'word '.repeat(count / 5)}\n`)])
    expect(formOf(long(29_000))).toContain('data-texts-room="fits"')
    expect(textOf(formOf(long(31_000)))).toContain('That is more than half of what is possible, and each call costs more.')
    const full = formOf(long(49_000 + 1_000))
    expect(full).toContain('data-texts-room="much"')
    const over = new Map([...long(49_000), skill('how-we-write', `${'word '.repeat(9_000)}\n`)])
    expect(formOf(over)).toContain('data-texts-room="too_much"')
    expect(textOf(formOf(over))).toContain('at most 60,000 are possible: &quot;our-products&quot; has')
  })

  test('shows what is wrong at its text: in both lists, and one that is not there', () => {
    const both = textOf(formOf(knowing(['damages'], ['damages'])))
    expect(both).toContain('reads the text &quot;damages&quot; always, and it stands among those that it opens when it needs them too.')
    const gone = formOf(knowing(['gone']))
    expect(rowsOf(gone)).toEqual([['gone', '1', 'Always, first']])
    expect(textOf(gone)).toMatch(/gone \(not there\)|gone/)
  })

  test('leaves a list alone that somebody has half written', () => {
    for (const broken of ['damages', [1], ['damages', 'damages']] as Json[]) expect(formOf(knowing(broken))).not.toContain('data-texts-known')
  })

  test('changes nothing where a person may not', () => {
    const html = formOf(knowing(['our-products']), { isLocked: true })
    expect(html).not.toContain('data-text-add')
    expect(html).not.toContain('data-text-take')
    expect(html).toMatch(/<select[^>]*disabled=""[^>]*aria-label="Our products: when/)
  })
})

describe('what the page of a conversation shows before the first message', () => {
  const told = (files: PackageFiles) => { const { model } = readPackage(files).package; return toldByPackage(model, model.agents['letter-reader']!) }
  test('is the texts in their order, and then the instructions of the agent', () => {
    const instructions = told(refund)
    const all = told(knowing(['our-products', 'how-we-write'], ['damages']))
    expect(all.startsWith('# What you always know')).toBe(true)
    expect(all.endsWith(`\n</text>\n\n${instructions}`)).toBe(true)
    expect([...all.matchAll(/<text name="([^"]+)">/g)].map(([, name]) => name)).toEqual(['our-products', 'how-we-write'])
  })
  test('is as it was without such a text, and a name without a text is left out', () => {
    expect(told(set(refund, ['skills'], ['damages']))).toBe(told(refund))
    expect(told(knowing(['nobody-knows']))).toBe(told(refund))
  })
})

describe('a choice', () => {
  const known = { always: ['a', 'b', 'c'], opened: ['d'] }
  test('gives a place in the order, and the others move', () => {
    expect(placed(known, 'c', 0)).toEqual({ always_read: ['c', 'a', 'b'], skills: null })
    expect(placed(known, 'a', 2)).toEqual({ always_read: ['b', 'c', 'a'], skills: null })
    expect(placed(known, 'b', 1)).toEqual({ always_read: null, skills: null })
    expect(placed(known, 'd', 1)).toEqual({ always_read: ['a', 'd', 'b', 'c'], skills: undefined })
  })

  test('to open it when it is needed, or to know it no more', () => {
    expect(placed(known, 'a', 'opened')).toEqual({ always_read: ['b', 'c'], skills: ['d', 'a'] })
    expect(placed(known, 'd', 'none')).toEqual({ always_read: null, skills: undefined })
    expect(placed({ always: ['a'], opened: ['a', 'd'] }, 'a', 'none')).toEqual({ always_read: undefined, skills: ['d'] })
    expect(placed({ always: ['a'], opened: ['a'] }, 'a', 0)).toEqual({ always_read: null, skills: undefined })
    expect(placed({ always: ['a'], opened: ['a'] }, 'a', 'opened')).toEqual({ always_read: undefined, skills: null })
  })

  test('there is a word for each place that the format allows', () => {
    for (let place = 1; place <= PACKAGE_LIMITS.alwaysRead; place++) expect(i18n.exists(`studio.edit.texts.place.${place}`)).toBe(true)
  })
})

test('a text is known by its heading, with its name where two have the same one', () => {
  const { skills } = readPackage(new Map([...refund, skill('write-too', '# How we write to customers\n\nLong ones.\n'), skill('empty-one', '')])).package.model
  expect([...titlesOfTexts({ skills }, ['how-we-write', 'damages', 'our-products', 'gone'])]).toEqual([['how-we-write', 'How we write to customers'], ['damages', 'damages'], ['our-products', 'Our products'], ['gone', 'gone']])
  expect(titlesOfTexts({ skills }, ['how-we-write', 'write-too']).get('write-too')).toBe('How we write to customers (write-too)')
  expect(textsKnown({ always_read: ['a'] })).toEqual({ always: ['a'], opened: [] })
})

test('the signs behind a heading are no part of it, and a long line of them holds nobody up', () => {
  const titleOf = (body: string) => titlesOfTexts({ skills: readPackage(new Map([...refund, skill('one', body)])).package.model.skills }, ['one']).get('one')
  expect(['# Prices ##\n\nA.\n', '#  Prices of C#  \nA.\n', '## A ## B\n', '# \n\nA.\n'].map(titleOf)).toEqual(['Prices', 'Prices of C', 'A ## B', 'one'])
  const from = performance.now()
  titleOf(`# a${' '.repeat(8_000)}${'#'.repeat(8_000)}\u2028x`)
  expect(performance.now() - from).toBeLessThan(1_000)
})
