/** "Every sentence needs a source" of an agent and of a step (SAF-5): what stands there, and what a press does to the files. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { pictureOf } from '@nexgile/agent-picture'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type StepAt } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import type { Json, StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { SourcesRow } from '../SourcesRow'
import type { SwitchRowProps } from '../SwitchRow'
import { ThingForm } from '../ThingForm'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const READER = 'agents/letter-reader.yaml'
const REFUND = 'workflows/refund.yaml'
const refund = example('refund')
const set = (files: PackageFiles, file: string, path: StepPath, value: Json): PackageFiles => {
  const done = edit(files, { do: 'setField', file, path, value })
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}
const ofAgent = (value: Json) => set(refund, READER, ['sources'], value)
const steps = pictureOf(REFUND, lookAt(refund, REFUND)!.value).steps
const letter = steps.find(({ id }) => id === 'read-letter')!
const ofStep = (files: PackageFiles, value: Json) => set(files, REFUND, [...letter.path, 'sources'], value)
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const formOf = (files: PackageFiles, { path = [] as StepPath, step, file = READER, ...more }: Partial<Editing> & { path?: StepPath; step?: StepAt; file?: string } = {}) => {
  const { model } = readPackage(files).package
  const editing = { files, model, findings: checkPackage(files).findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(['saf', 'fil', 'sbx']), run: () => null, ...more } as unknown as Editing
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThingForm editing={editing} file={file} path={path} step={step} title="Letter reader" onOpen={() => {}} onNew={() => {}} onRenamed={() => {}} /></I18nextProvider>)
}
const formOfStep = (files: PackageFiles, more: Partial<Editing> = {}) => formOf(files, { file: REFUND, path: letter.path, step: 'read-letter', ...more })

describe('at an agent', () => {
  test('stands below the other switches, off, and says what it does; the generic form offers no second one', () => {
    const html = formOf(refund)
    expect(html).toContain('data-sources="off"')
    expect(html.indexOf('data-sources')).toBeGreaterThan(html.indexOf('data-writes'))
    expect(textOf(html)).toContain('Every sentence needs a source Each one is held against what the agent has read')
    expect(html).not.toContain('data-more-field="sources"')
    expect(html).not.toContain('data-field="sources"')
  })

  test('comes below the texts that the agent knows', () => {
    const html = formOf(set(ofAgent({ every_sentence: true }), READER, ['skills'], ['refund-letters']))
    expect(html.match(/data-sources=/g)).toHaveLength(1)
    expect(html.indexOf('data-sources')).toBeGreaterThan(html.indexOf('data-field="skills"'))
  })

  test('that is on says what happens with fewer, with the share that holds when none is written', () => {
    const said = (value: Json) => textOf(formOf(ofAgent(value)))
    expect(said({ every_sentence: true })).toContain('Every sentence needs a source Under 80% a person decides 80%')
    expect(said({ every_sentence: true, least: '1', below: 'say_so' })).toContain('Under 100% the answer says which ones have none 100%')
    expect(said({ every_sentence: true, least: '0.29', below: 'try_again' })).toContain('Under 29% the agent answers once more, then a person decides 29%')
    expect(formOf(ofAgent({ every_sentence: true }))).toMatch(/aria-expanded="false"[^>]*aria-label="80%: how many sentences need a source, and what happens with fewer"/)
  })

  test('that is half written says so, breaks nothing, and shows what the check says', () => {
    for (const value of [{ every_sentence: true, least: '80' }, { every_sentence: true, least: 0.8 }, { every_sentence: true, below: 'nobody' }] as Json[]) {
      const html = formOf(ofAgent(value))
      expect(html).toContain('data-sources="on"')
      expect(textOf(html)).toContain('Every sentence needs a source It does not say yet how many are enough')
    }
    for (const value of ['yes', null, []] as Json[]) expect(formOf(ofAgent(value))).toContain('data-sources="on"')
    expect(textOf(formOf(ofAgent('yes')))).toContain('Here stands the text &quot;yes&quot;, but it has to be a group of fields.')
    expect(formOf(ofAgent({ every_sentence: false }))).toContain('data-sources="off"')
  })

  test('what it says was done is a switch of its own below it, with what follows and without a share', () => {
    const said = (value: Json) => textOf(formOf(ofAgent(value)))
    expect(textOf(formOf(refund))).toContain('What it says was done has to be true “I have refunded you” is held against what was really done')
    const alone = formOf(ofAgent({ every_sentence: false, what_was_done: true }))
    expect(alone).toContain('data-sources="off"')
    expect(alone).toContain('data-work="on"')
    expect(textOf(alone)).toContain('What it says was done has to be true When nothing shows it, a person decides What follows')
    expect(said({ every_sentence: false, what_was_done: true, below: 'say_so' })).toContain('When nothing shows it, the answer says so What follows')
    const both = said({ every_sentence: true, what_was_done: true, below: 'try_again' })
    expect(both).toContain('Under 80% the agent answers once more, then a person decides 80%')
    expect(both).toContain('What it says was done has to be true When nothing shows it, the agent answers once more, then a person decides')
    // one word for both, and one button for it
    expect(both).not.toContain('What follows')
    expect(said({ every_sentence: false, what_was_done: true, below: 'nobody' })).toContain('It does not say yet what follows when nothing shows it')
    expect(textOf(formOfStep(ofAgent({ every_sentence: false, what_was_done: true })))).toContain('When nothing shows it, a person decides, as the file of the agent says Change it here')
  })

  test('everything that was asked is a third switch below them, with one button for what follows at the first that is on', () => {
    const said = (value: Json) => textOf(formOf(ofAgent(value)))
    expect(textOf(formOf(refund))).toContain('Everything that was asked has to be in the answer “And please send the invoice to my new address” is not overlooked')
    const alone = formOf(ofAgent({ every_sentence: false, every_question: true }))
    expect([/data-sources="(\w+)"/, /data-work="(\w+)"/, /data-asked="(\w+)"/].map((mark) => mark.exec(alone)?.[1])).toEqual(['off', 'off', 'on'])
    expect(textOf(alone)).toContain('Everything that was asked has to be in the answer When something is missing, a person decides What follows')
    expect(alone).toContain('What follows when the agent leaves out something that was asked')
    const all = said({ every_sentence: true, what_was_done: true, every_question: true, below: 'try_again' })
    expect(all).toContain('When something is missing, the agent answers once more, then a person decides')
    expect(all).not.toContain('What follows')
    const two = formOf(ofAgent({ every_sentence: false, what_was_done: true, every_question: true, below: 'say_so' }))
    expect(textOf(two).match(/What follows/g)).toHaveLength(1)
    expect(two).toContain('What follows when nothing shows what the agent says was done')
    expect(textOf(two)).toContain('When something is missing, the answer says so')
    expect(said({ every_sentence: false, every_question: true, below: 'nobody' })).toContain('It does not say yet what follows when something is missing')
    expect(textOf(formOfStep(ofAgent({ every_sentence: false, every_question: true })))).toContain('When something is missing, a person decides, as the file of the agent says Change it here')
  })

  test('says so when the answer of the agent has no text that could need one', () => {
    const none = 'Every sentence of the agent &quot;letter-reader&quot; needs a source, and its answer has no field with a text.'
    expect(textOf(formOf(ofAgent({ every_sentence: true })))).toContain(none)
    expect(textOf(formOfStep(ofStep(refund, { every_sentence: true })))).toContain(none)
    expect(textOf(formOf(refund))).not.toContain(none)
  })

  test('is offered only where the group is on, and what the package has shows in any case', () => {
    expect(formOf(refund, { groupsOn: new Set(['fil', 'sbx']) })).not.toContain('sources')
    expect(formOf(ofAgent({ every_sentence: true }), { groupsOn: new Set(['fil', 'sbx']) })).toContain('data-sources="on"')
  })

  test('is shut off while nothing can be changed', () => expect(formOf(ofAgent({ every_sentence: true }), { isLocked: true })).toMatch(/data-sources="on"[\s\S]*role="switch" aria-checked="true"[^>]*disabled=""/))
})

describe('at a step that starts an agent', () => {
  test('stands below the agent, and only there', () => {
    const html = formOfStep(refund)
    expect(html.match(/data-sources="off"/g)).toHaveLength(1)
    expect(html.indexOf('data-sources')).toBeGreaterThan(html.indexOf('data-field="agent"'))
    expect(html).not.toContain('data-more-field="sources"')
    expect(formOf(refund, { file: REFUND })).not.toContain('data-sources')
    const other = steps.find(({ known }) => known === 'rule')!
    expect(formOf(refund, { file: REFUND, path: other.path, step: other.id })).not.toContain('data-sources')
  })

  test('says what the file of the agent says, and what the step says in its place', () => {
    const agent = ofAgent({ every_sentence: true, least: '0.9' })
    expect(textOf(formOfStep(agent))).toContain('Every sentence needs a source Under 90% a person decides, as the file of the agent says Change it here')
    expect(textOf(formOfStep(ofStep(agent, { every_sentence: true, below: 'say_so' })))).toContain('Every sentence needs a source Under 80% the answer says which ones have none 80%')
    const off = formOfStep(ofStep(agent, { every_sentence: false }))
    expect(off).toContain('data-sources="off"')
    expect(textOf(off)).toContain('Not in this step, although the file of the agent asks for it')
    expect(formOfStep(refund, { groupsOn: new Set(['fil', 'sbx']) })).not.toContain('sources')
    expect(formOfStep(agent, { groupsOn: new Set(['fil', 'sbx']) })).toContain('data-sources="on"')
  })
})

describe('a press', () => {
  type Press = 'onTurn' | 'onOpen'
  /** `of`: the first switch is about the sources, the second one about what was done, the third one about what was asked. */
  const press = (value: Json | undefined, agent?: Json, which: Press = 'onTurn', of: 0 | 1 | 2 = 0) => {
    const written: Array<Json | undefined> = []
    let isPressed = false
    const Probe = () => {
      const made = SourcesRow({ value, ofAgent: agent, disabled: false, problem: null, onSet: (next) => written.push(next), children: null })
      if (!isPressed) {
        isPressed = true
        ;(made.props as { children: Array<{ props: SwitchRowProps }> }).children[of]!.props[which]()
      }
      return null
    }
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><Probe /></I18nextProvider>)
    return written
  }
  const ON = { every_sentence: true }
  const OFF = { every_sentence: false }
  const OWN = { every_sentence: true, least: '0.9', below: 'say_so' }

  test('writes as little as says it, and the package has no new mistake', () => {
    expect(press(undefined)).toEqual([ON])
    expect(press(OWN)).toEqual([undefined])
    expect(press(OFF)).toEqual([ON])
    const saysWhy = set(refund, READER, ['output', 'properties', 'why'], { type: 'string' })
    expect(checkPackage(set(saysWhy, READER, ['sources'], ON)).findings).toEqual(checkPackage(saysWhy).findings)
  })

  test('at a step whose agent asks for it switches it off here, and on again takes it back to what the agent says', () => {
    expect(press(undefined, OWN)).toEqual([OFF])
    expect(press(OFF, OWN)).toEqual([undefined])
    expect(press(ON, OWN)).toEqual([OFF])
    expect(press(undefined, OFF)).toEqual([ON])
    expect(press(undefined, OWN, 'onOpen')).toEqual([OWN])
    expect(press(OWN, OWN, 'onOpen')).toEqual([])
  })

  const WORK = { every_sentence: false, what_was_done: true }
  const turn = (value: Json | undefined, agent?: Json) => press(value, agent, 'onTurn', 1)

  test('on the second switch asks for what was done alone, beside the sources, and leaves what stands there', () => {
    expect(turn(undefined)).toEqual([WORK])
    expect(turn(WORK)).toEqual([undefined])
    expect(turn(OWN)).toEqual([{ ...OWN, what_was_done: true }])
    expect(turn({ ...OWN, what_was_done: true })).toEqual([OWN])
    // without the sources there is no share, and what follows stays
    expect(press({ ...OWN, what_was_done: true, model: 'small' })).toEqual([{ ...WORK, below: 'say_so', model: 'small' }])
    expect(press({ ...WORK, below: 'say_so' })).toEqual([{ every_sentence: true, what_was_done: true, below: 'say_so' }])
    const saysWhy = set(refund, READER, ['output', 'properties', 'why'], { type: 'string' })
    expect(checkPackage(set(saysWhy, READER, ['sources'], WORK)).findings).toEqual(checkPackage(saysWhy).findings)
  })

  test('on the second switch at a step takes over what its agent says of the sources, and back again it says nothing', () => {
    expect(turn(undefined, OWN)).toEqual([{ ...OWN, what_was_done: true }])
    expect(turn({ ...OWN, what_was_done: true }, OWN)).toEqual([undefined])
    expect(turn(undefined, WORK)).toEqual([OFF])
    expect(turn(OFF, WORK)).toEqual([undefined])
    expect(press(undefined, WORK)).toEqual([{ every_sentence: true, what_was_done: true }])
    expect(press(undefined, { ...OWN, what_was_done: true })).toEqual([{ ...WORK, below: 'say_so' }])
    expect(press(undefined, WORK, 'onOpen', 1)).toEqual([WORK])
  })

  const ASKED = { every_sentence: false, every_question: true }
  const turnAsked = (value: Json | undefined, agent?: Json) => press(value, agent, 'onTurn', 2)

  test('on the third switch asks for what was asked alone, beside the others, and leaves what stands there', () => {
    expect(turnAsked(undefined)).toEqual([ASKED])
    expect(turnAsked(ASKED)).toEqual([undefined])
    expect(turnAsked(OWN)).toEqual([{ ...OWN, every_question: true }])
    expect(turnAsked({ ...WORK, below: 'say_so' })).toEqual([{ ...WORK, below: 'say_so', every_question: true }])
    expect(turn({ ...WORK, every_question: true })).toEqual([ASKED])
    expect(turn(ASKED)).toEqual([{ ...WORK, every_question: true }])
    // without the sources there is no share, and the two others stay
    expect(press({ ...OWN, what_was_done: true, every_question: true })).toEqual([{ ...WORK, every_question: true, below: 'say_so' }])
    expect(press({ ...OWN, every_question: true })).toEqual([{ ...ASKED, below: 'say_so' }])
    const saysWhy = set(refund, READER, ['output', 'properties', 'why'], { type: 'string' })
    expect(checkPackage(set(saysWhy, READER, ['sources'], ASKED)).findings).toEqual(checkPackage(saysWhy).findings)
  })

  test('on the third switch at a step takes over what its agent says, and back again it says nothing', () => {
    expect(turnAsked(undefined, OWN)).toEqual([{ ...OWN, every_question: true }])
    expect(turnAsked({ ...OWN, every_question: true }, OWN)).toEqual([undefined])
    expect(turnAsked(undefined, ASKED)).toEqual([OFF])
    expect(turnAsked(OFF, ASKED)).toEqual([undefined])
    expect(press(undefined, ASKED, 'onOpen', 2)).toEqual([ASKED])
  })
})
