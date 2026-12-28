/** The fields of a company (CNX-8): what is chosen, what comes into the project with it, and what changes in something that is there already. */
import { describe, expect, test } from 'bun:test'
import { factsFor } from '@nexgile/agent-connectors/catalogue'
import type { AppFacts, KnownSystems, OwnField } from '@nexgile/agent-spec/apps'
import { newestOf } from '@nexgile/agent-spec/apps'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { example } from '../../edit/__tests__/examples'
import { changeOwn, choiceIn, chooseOwn, firstChoice, lacksOwn, missingOwn, nothingOf, onlyChosen, ownIn, ownOf, withRead, withWritten, type OwnChoice } from '../own-choice'
import { takeAction, type TakenAction } from '../take'

const DAY = '2027-01-01'
const apps = await factsFor(['salesforce', 'hubspot'])
const [salesforce, hubspot] = [apps.salesforce!, apps.hubspot!]
const systems: KnownSystems = { apps }
const refund = example('refund')
const of = (system: AppFacts, id: string) => { const action = newestOf(system.actions, id)!; return { action, own: action.own! } }

const LEVEL: OwnField = { name: 'Contract_Level__c', title: 'Contract level', type: 'choice', choices: [{ value: 'gold', title: 'Gold' }, { value: 'silver', title: 'Silver' }], isNeeded: true }
const NOTE: OwnField = { name: 'Note__c', title: 'Note', type: 'text', most: 255 }
const SUM: OwnField = { name: 'Sum__c', title: 'Sum', type: 'decimal', isFixed: true, isNeeded: true }
const SUBJECT: OwnField = { name: 'Subject', title: 'Subject', type: 'text', isNeeded: true }
const PLACE: OwnField = { name: 'Place__c', title: 'Place', type: 'other' }
const READ = [LEVEL, NOTE, SUM, SUBJECT, PLACE]

const after = (files: PackageFiles, commands: readonly Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}, files)
const valueOf = (files: PackageFiles, file: string) => lookAt(files, file)?.value as { input: ObjectData; output: ObjectData }
const taken = (app: string, id: string, more: Partial<TakenAction>): TakenAction => ({ app, kind: 'action', id, connection: 'desk', isNew: 'itself', name: 'taken', title: 'Taken', takes: [], gives: [], withBack: false, ...more })
const names = ({ takes, gives }: OwnChoice) => [[...takes], [...gives]]

describe('choosing', () => {
  const { action, own } = of(salesforce, 'make-case')
  test('what a new record needs is chosen as soon as somebody knows it, and stays out when the person takes it out', () => {
    const first = withRead(firstChoice(own), READ, own)
    // the subject has a field of its own, and nobody may write the sum
    expect([first.kind, ...names(first)]).toEqual(['Case', ['Contract_Level__c'], []])
    const without = chooseOwn(first, 'input', 'Contract_Level__c', false)
    expect(missingOwn(without, own, action, new Set())).toEqual(['Subject', 'Contract level'])
    expect(missingOwn(first, own, action, new Set(['subject']))).toEqual([])
    // looked up again, it does not come back by itself
    expect(names(withRead(without, READ, own))).toEqual([[], []])
    expect(names(withRead(firstChoice(of(salesforce, 'change-case').own), READ, of(salesforce, 'change-case').own))).toEqual([[], []])
  })
  test('what the person wrote stays, and gives way to what the system says about the same field', () => {
    const written = withWritten(withWritten(firstChoice(own), { ...NOTE, type: 'integer' }, ['input']), { name: 'Mine__c', title: 'Mine', type: 'text' }, ['input'])
    const { fields, takes } = withRead(written, [NOTE, LEVEL], own)
    expect([fields.map(({ name }) => name), [...takes].sort()]).toEqual([['Mine__c', 'Note__c', 'Contract_Level__c'], ['Contract_Level__c', 'Mine__c', 'Note__c']])
    expect(fields[1]!.type).toBe('text')
    // written by hand, and the account may not write it
    expect(names(withRead(withWritten(firstChoice(own), { ...SUM, isFixed: undefined }, ['input']), [SUM], own))).toEqual([[], []])
  })
  test('another kind of record starts anew, and another account keeps only what is chosen', () => {
    expect(nothingOf('Machine__c')).toEqual({ kind: 'Machine__c', fields: [], takes: new Set(), gives: new Set() })
    expect(onlyChosen(withRead(firstChoice(own), READ, own)).fields).toEqual([LEVEL])
  })
})

describe('taking something in', () => {
  test('an action gets the chosen fields, and needs what the company needs', () => {
    const { own } = of(salesforce, 'make-case')
    const choice = withWritten(withRead(firstChoice(own), READ, own), { name: 'Mine__c', title: 'Mine', type: 'integer' }, ['input'])
    const files = after(refund, takeAction(refund, salesforce, taken('salesforce', 'make-case', { takes: ['subject', 'text'], own: ownOf(choice, own, new Set(['subject', 'text'])) }), DAY)!.commands)
    const { input } = valueOf(files, 'ontology/actions/taken.yaml')
    expect(Object.keys(input.properties)).toEqual(['subject', 'text', 'more'])
    expect(input.required).toEqual(expect.arrayContaining(['subject', 'more']))
    expect(input.properties.more).toMatchObject({ required: ['Contract_Level__c'], properties: { Mine__c: { type: 'integer', title: 'Mine' }, Contract_Level__c: { type: 'string', enum: ['gold', 'silver'] } } })
    expect(checkPackage(files, { apps }).findings.filter(({ severity, path }) => severity === 'error' && path[0] === 'input')).toEqual([])
  })
  test('without one there is no empty place for them', () => {
    const { own } = of(hubspot, 'find-contacts')
    const files = after(refund, takeAction(refund, hubspot, taken('hubspot', 'find-contacts', { gives: ['contact', 'mail'], limit: 5, own: ownOf(firstChoice(own), own, new Set()) }), DAY)!.commands)
    expect(Object.keys((valueOf(files, 'ontology/reads/taken.yaml').output as unknown as { items: ObjectData }).items.properties)).toEqual(['contact', 'mail'])
  })
  test('an action for any kind of record is for one of them, and does nothing without a field', () => {
    const { action, own } = of(salesforce, 'make-record')
    expect([lacksOwn(nothingOf(''), own, action), lacksOwn(firstChoice(of(salesforce, 'make-case').own), of(salesforce, 'make-case').own, of(salesforce, 'make-case').action)]).toEqual([true, false])
    const choice = withRead(nothingOf('Machine__c'), READ, own)
    // here nothing else fills the subject
    expect([...choice.takes]).toEqual(['Contract_Level__c', 'Subject'])
    const files = after(refund, takeAction(refund, salesforce, taken('salesforce', 'make-record', { takes: ['object'], own: ownOf(choice, own, new Set(['object'])) }), DAY)!.commands)
    expect(valueOf(files, 'ontology/actions/taken.yaml').input.properties.object).toMatchObject({ enum: ['Machine__c'] })
  })
})

describe('something that is there already', () => {
  const FILE = 'ontology/actions/taken.yaml'
  const { own } = of(salesforce, 'make-record')
  const made = after(refund, takeAction(refund, salesforce, taken('salesforce', 'make-record', { own: ownOf(chooseOwn(withRead(nothingOf('Machine__c'), READ, own), 'input', 'Note__c', true), own, new Set()) }), DAY)!.commands)
  const about = ownIn(made, valueOf(made, FILE), systems)!

  test('says what it has, without asking anybody', () => {
    expect([about.app, about.own, ownIn(made, valueOf(made, FILE), undefined), ownIn(made, valueOf(made, 'ontology/actions/refund.yaml'), systems)]).toEqual(['salesforce', own, null, null])
    const now = choiceIn(valueOf(made, FILE), own)
    expect([now.kind, [...now.takes].sort(), now.fields.find(({ name }) => name === 'Contract_Level__c')]).toEqual(['Machine__c', ['Contract_Level__c', 'Note__c', 'Subject'], { name: 'Contract_Level__c', title: 'Contract level', type: 'choice' }])
    expect(changeOwn(FILE, valueOf(made, FILE), about, now)).toEqual([])
  })
  test('a field comes and another one goes, and what somebody wrote into one that stays is kept', () => {
    const mine = after(made, [{ do: 'setField', file: FILE, path: ['input', 'properties', own.input!, 'properties', 'Note__c', 'description'], value: 'Two sentences.' }])
    const now = withRead(choiceIn(valueOf(mine, FILE), own), [...READ, { name: 'Count__c', title: 'Count', type: 'integer' }], own)
    const next = chooseOwn(chooseOwn(now, 'input', 'Count__c', true), 'input', 'Contract_Level__c', false)
    const files = after(mine, changeOwn(FILE, valueOf(mine, FILE), about, next))
    const group = valueOf(files, FILE).input.properties[own.input!] as ObjectData
    expect(group.properties).toEqual({ Note__c: { type: 'string', title: 'Note', maxLength: 255, description: 'Two sentences.' }, Subject: expect.anything(), Count__c: { type: 'integer', title: 'Count' } })
    expect(group.required).toEqual(['Subject'])
    // and nothing else of the action is touched
    expect({ ...valueOf(files, FILE), input: null }).toEqual({ ...valueOf(mine, FILE), input: null })
  })
  test('another kind of record brings its own fields', () => {
    const files = after(made, changeOwn(FILE, valueOf(made, FILE), about, withRead(nothingOf('Visit__c'), [NOTE], own)))
    expect(valueOf(files, FILE).input.properties.object).toMatchObject({ enum: ['Visit__c'] })
    // nothing is needed and nothing is chosen: the place stays, because the action cannot be without it
    expect(valueOf(files, FILE).input.properties[own.input!]).toEqual(valueOf(made, FILE).input.properties[own.input!]!)
  })
  test('a read gets its first one, in each entry of its list, and loses its last one', () => {
    const { own: gives } = of(hubspot, 'find-contacts')
    const READS = 'ontology/reads/taken.yaml'
    const bare = after(refund, takeAction(refund, hubspot, taken('hubspot', 'find-contacts', { gives: ['contact'], limit: 5, own: ownOf(firstChoice(gives), gives, new Set()) }), DAY)!.commands)
    const it = ownIn(bare, valueOf(bare, READS), systems)!
    const next = chooseOwn(withRead(choiceIn(valueOf(bare, READS), gives), [{ name: 'score', title: 'Score', type: 'integer' }], gives), 'output', 'score', true)
    const files = after(bare, changeOwn(READS, valueOf(bare, READS), it, next))
    const items = (valueOf(files, READS).output as unknown as { items: ObjectData }).items
    expect(items).toMatchObject({ properties: { contact: {}, more: { properties: { score: { type: 'integer', title: 'Score', nullable: true } } } }, required: ['contact'] })
    const [again] = [choiceIn(valueOf(files, READS), gives)]
    expect([...again.gives]).toEqual(['score'])
    expect(valueOf(after(files, changeOwn(READS, valueOf(files, READS), it, chooseOwn(again, 'output', 'score', false))), READS)).toEqual(valueOf(bare, READS))
  })
  test('one that somebody broke by hand is left alone', () => {
    for (const value of [null, 7, {}, { input: [] }, { input: { properties: 'none' } }, { input: { properties: { more: 5 } } }]) expect(() => changeOwn(FILE, value, about, choiceIn(value, own))).not.toThrow()
  })
})
