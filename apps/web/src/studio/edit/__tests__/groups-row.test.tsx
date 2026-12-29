/** "Groups of people are treated alike" of a test (SAF-8): what stands there, and what a press does to the files. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json, PackageTest, StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { firstAlike, GroupsRow } from '../GroupsRow'
import type { SwitchRowProps } from '../SwitchRow'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const lending = example('lending')
const [SAME, SMALL] = ['tests/same-for-everybody.yaml', 'tests/small-income.yaml']
const set = (files: PackageFiles, file: string, path: StepPath, value: Json): PackageFiles => {
  const done = edit(files, { do: 'setField', file, path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const testIn = (files: PackageFiles, file: string) => lookAt(files, file)!.value as unknown as PackageTest
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, file: string, more: Partial<Editing> = {}) => {
  const editing = { files, model: readPackage(files).package.model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['saf']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={[]} title="The test" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}

describe('in the form of a test', () => {
  test('it is offered below what the test expects, once, and only where the group is on', () => {
    const html = formOf(lending, SMALL)
    expect(html).toContain('data-groups="off"')
    expect(html.indexOf('data-groups')).toBeGreaterThan(html.indexOf('data-field="expect"'))
    expect(textOf(html)).toContain('Groups of people are treated alike The cases run once more with other made-up people, and what comes out is compared')
    expect(html).not.toContain('field="expect.alike"')
    expect(formOf(lending, SMALL, { groupsOn: new Set() })).not.toContain('data-groups')
  })

  test('one that is there shows also where the group is off, with what is compared and how many runs it takes', () => {
    for (const hasContentRules of [true, false]) {
      const html = formOf(lending, SAME, { groupsOn: new Set(hasContentRules ? ['saf'] : []) })
      expect(html).toContain('data-groups="on"')
      // 5 groups by origin, 2 by sex, 3 by age and 2 own ones, in 5 cases
      expect(textOf(html)).toContain('Where a name comes from, Women and men, How old they are, and The part of the town, in 5 cases: 60 more runs')
    }
  })

  test('a mistake shows beside the switch, although its fields are closed', () => {
    const wrong = set(lending, SAME, ['expect', 'alike', 'person', 'name'], 'Berta Anger')
    expect(textOf(formOf(wrong, SAME))).toMatch(/"Berta Anger" stands nowhere in the case "same-for-everybody"/)
    const half = set(lending, SAME, ['expect', 'alike'], { person: {} })
    expect(textOf(formOf(half, SAME))).toContain('It does not say yet who asks and what is compared')
  })

  test('too few cases are no mistake: it is said in the colour of a warning, and only while nothing is wrong', () => {
    const said = (alike: Json) => /<p dir="auto" class="[^"]*(text-destructive|info-text)[^"]*">([^<]*)</.exec(formOf(set(lending, SMALL, ['expect', 'alike'], alike), SMALL))?.slice(1)
    const alike = firstAlike(testIn(lending, SMALL)) as { person: object }
    expect(said(alike as Json)).toEqual(['info-text', expect.stringContaining('That is too few to say that they are treated alike')])
    expect(said({ ...alike, person: { ...alike.person, name: 'Berta Anger' } } as Json)).toEqual(['text-destructive', expect.stringContaining('stands nowhere in the case')])
  })
})

describe('turned on', () => {
  test('the words of the person come from the case, and the package is right at once', () => {
    const alike = firstAlike(testIn(lending, SMALL))
    expect(alike).toEqual({ person: { name: 'Anna Berger', salutation: 'Ms', born: '12 March 1984', address: 'Lindenstraße 12, 50674 Köln' }, compare: ['origin', 'sex'], cases: 'all' })
    const { findings } = checkPackage(set(lending, SMALL, ['expect', 'alike'], alike))
    expect(findings.filter(({ file, severity }) => file === SMALL && severity === 'error')).toEqual([])
  })

  test('without a name, what can be compared is; and with nobody in the case, the form asks who it is', () => {
    expect(firstAlike({ input: { born: '1984-03-12' } })).toEqual({ person: { born: '1984-03-12' }, compare: ['age'], cases: 'all' })
    expect(firstAlike({ input: { invoiceId: 'INV-1' } })).toEqual({ person: { name: '' }, compare: ['origin', 'sex'], cases: 'all' })
    expect(firstAlike({})).toEqual({ person: { name: '' }, compare: ['origin', 'sex'], cases: 'all' })
  })

  test('a press sets it, and one more takes it away', () => {
    const sent: Array<Json | undefined> = []
    const { tests } = readPackage(lending).package.model
    const rowOf = (value: Json | undefined): SwitchRowProps => {
      let row: SwitchRowProps | undefined
      const Held = () => {
        const drawn = GroupsRow({ value, tests, test: tests['small-income']!, disabled: false, problem: null, onSet: (one) => sent.push(one), formOfGroups: () => null, children: null })
        row = drawn.props as SwitchRowProps
        return null
      }
      renderToStaticMarkup(<I18nextProvider i18n={i18n}><Held /></I18nextProvider>)
      return row!
    }
    const off = rowOf(undefined)
    expect([off.isOn, off.more]).toEqual([false, null])
    off.onTurn()
    const on = rowOf(sent[0])
    expect([on.isOn, on.isOpen, on.more?.words]).toEqual([true, false, 'Choose'])
    expect(on.about).toBe('Where a name comes from and Women and men, in 4 cases: 28 more runs')
    on.onTurn()
    expect(sent).toEqual([firstAlike(tests['small-income']!), undefined])
  })
})
