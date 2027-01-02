/** What a new step and a new thing say (STU-5): nothing that is a decision, and nothing that the check calls wrong instead of missing. */
import { describe, expect, setSystemTime, test } from 'bun:test'
import { edit } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage } from '@nexgile/agent-spec/files'
import { formAt, type FormField } from '@nexgile/agent-spec/forms'
import { GROUP_OF_PART, type NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import { readScript } from '@nexgile/agent-spec/scripts'
import { filePath, PART_NAMES, STEP_KINDS } from '@nexgile/agent-spec/schema'
import type { StudioGapsGroup } from '@nexgile/platform-client'
import { idOf, idsOf, isNamed, LISTED_PARTS, newScript, newStep, newThing, partsListed, startsOn, takesSkillFiles, today } from '../new-things'
import { nameOfThing, placeOfThing, thingOfName, titleOfThing, valueOfThing } from '../things'
import { example } from './examples'

const files = example('everything')
const missing = (field: FormField | null): string[] => (field?.input.kind === 'group' ? field.input.fields.filter(({ isRequired, isIdle, value }) => isRequired && !isIdle && value === undefined).map(({ name }) => String(name)) : [])

describe('a new step', () => {
  test.each([...STEP_KINDS])('of the kind "%s" says what it is, and asks for everything else', (kind) => {
    const done = edit(files, { do: 'addStep', workflow: 'everything', where: { startOf: { path: ['steps'] } }, step: newStep(kind, 'The new one') })
    if (!done.ok) throw new Error(done.problem.message)
    const value = (lookAt(done.files, 'workflows/everything.yaml')!.value as { steps: Record<string, unknown>[] }).steps[0]!
    // Lists of steps to be filled are no decision
    expect(Object.keys(value).filter((name) => !['branches', 'steps'].includes(name))).toEqual(['id', 'title', 'kind'])
    expect({ missing: missing(formAt(done.files, 'workflows/everything.yaml', ['steps', 0])) }).toMatchSnapshot()
    // Both have their own lists: a branch that is added to one is not in the next new step
    expect(newStep(kind, 'a')).toEqual({ ...newStep(kind, 'b'), title: 'a' })
  })
})

describe('a new step with code', () => {
  test.each([['python', 'scripts/work-out-the-days.py'], ['javascript', 'scripts/work-out-the-days.js']] as const)('in %s brings its file, and the check asks only for what comes out', (language, path) => {
    const make = (all: typeof files) => {
      const { file, step } = newScript(language, 'Work out the days', all, '2027-01-31')
      const withFile = edit(all, file)
      if (!withFile.ok) throw new Error(withFile.problem.message)
      const done = edit(withFile.files, { do: 'addStep', workflow: 'everything', where: { startOf: { path: ['steps'] } }, step })
      if (!done.ok) throw new Error(done.problem.message)
      return { ...done, changed: [...withFile.change.keys(), ...done.change.keys()] }
    }
    const done = make(files)
    expect(done.changed).toEqual([path, 'workflows/everything.yaml'])
    expect((lookAt(done.files, 'workflows/everything.yaml')!.value as { steps: unknown[] }).steps[0]).toEqual({ id: 'work-out-the-days', title: 'Work out the days', kind: 'script', language, script: 'work-out-the-days' })
    expect(done.step).toEqual(['steps', 0])
    expect(missing(formAt(done.files, 'workflows/everything.yaml', ['steps', 0]))).toEqual(['output'])
    // What it begins with is a program that the box takes
    expect(readScript(language, new TextDecoder().decode(done.files.get(path)))).toMatchObject({ problem: null, run: {} })
    // a second one of the same title has a file of its own
    expect(make(done.files).changed).toEqual([path.replace('.', '-2.'), 'workflows/everything.yaml'])
  })
})

describe('the kinds that a project lists', () => {
  const ALL = new Set<NewPartsGroup>(Object.values(GROUP_OF_PART))
  const WITHOUT = new Set<NewPartsGroup>()

  test('with every switch off they are those of before, and a new kind of the format names its group', () => {
    expect(partsListed(example('refund'), WITHOUT)).toEqual(['manifest', 'agents', 'workflows', 'objects', 'links', 'reads', 'rules', 'actions', 'policies', 'connections', 'models', 'skills', 'documents', 'facts', 'tests'])
    expect(takesSkillFiles(example('refund'), WITHOUT)).toBe(false)
  })
  test('each switch brings the kinds of its group', () => {
    expect(partsListed(example('refund'), ALL)).toEqual([...LISTED_PARTS])
    const more = (group: NewPartsGroup) => partsListed(example('refund'), new Set([group])).filter((part) => !partsListed(example('refund'), WITHOUT).includes(part))
    expect({ dat: more('dat'), fil: more('fil'), qua: more('qua'), sbx: more('sbx'), map: more('map') }).toEqual({ dat: ['numbers', 'examples', 'tables'], fil: ['templates'], qua: ['judges', 'personas', 'wishes'], sbx: ['python', 'javascript'], map: ['things', 'words', 'matches'] })
    expect(takesSkillFiles(example('refund'), new Set(['lib']))).toBe(true)
  })
  test('a project that has a thing of a kind goes on with it while its switch is off', () => {
    const files = new Map(example('refund')).set('judges/tone.yaml', new Uint8Array()).set('skills/refunds/references/prices.csv', new Uint8Array())
    const listed = partsListed(files, WITHOUT)
    expect(listed).toContain('judges')
    expect(listed).not.toContain('personas')
    expect(partsListed(example('deliveries'), WITHOUT)).toContain('python')
    expect(takesSkillFiles(files, WITHOUT)).toBe(true)
  })
})

describe('a new thing', () => {
  const day = '2027-01-31'
  // a file of a skill has a path in place of a name, a template is a file of Word, and the dialog "New file" makes both
  test.each(PART_NAMES.filter((part) => isNamed(part) && part !== 'skillFiles' && part !== 'templates'))('in "%s" is there under its name, and asks for what is a decision', (part) => {
    const id = idOf('Something new', part, new Set(idsOf(files, part)))
    const done = edit(files, { do: 'addThing', part, id, value: newThing(part, id, { title: 'Something new', files, day, workflow: 'everything', timeZone: 'Europe/Berlin' }) })
    if (!done.ok) throw new Error(done.problem.message)
    const thing = { part, id }
    expect(id).toBe('something-new')
    expect(idsOf(done.files, part)).toContain(id)
    expect(valueOfThing(done.files, thing)).toBeDefined()
    if (part !== 'policies' && part !== 'notes') expect(titleOfThing(done.files, thing)).toBe(['skills', 'models', 'facts', 'python', 'javascript', 'tables'].includes(part) ? 'something-new' : 'Something new')
    const { file, path } = placeOfThing(thing)
    expect({ value: valueOfThing(done.files, thing), missing: missing(formAt(done.files, file, path)) }).toMatchSnapshot()
    // A second one of the same title gets a name of its own
    expect(idOf('Something new', part, new Set(idsOf(done.files, part)))).toBe('something-new-2')
    expect(thingOfName(nameOfThing(thing))).toEqual(thing)
    // Nothing else of the package is different
    expect([...done.change.keys()]).toEqual([file])
  })
  test('the head of a package asks for what it is for and who is responsible, and nothing in it is wrong', () => {
    const done = edit(new Map(), { do: 'setField', file: filePath('manifest'), path: [], value: newThing('manifest', 'refunds', { title: 'Refunds', files: new Map(), day }) })
    if (!done.ok) throw new Error(done.problem.message)
    expect(readPackage(done.files).problems.filter(({ file }) => file === filePath('manifest')).map(({ code, path }) => [code, path.join('.')])).toEqual([['missing', 'description'], ['missing', 'owner']])
    expect([thingOfName('manifest'), thingOfName('manifest/x'), thingOfName('actions'), thingOfName('actions/a/b'), thingOfName('toString/a'), thingOfName(null)]).toEqual([{ part: 'manifest', id: '' }, null, null, null, null, null])
  })
})

describe('the first day of a new entry', () => {
  const clocks = (agent: string | null, workflow: string | null) => new Map(Object.entries({
    ...(agent !== null && { 'agents/asker.yaml': `title: Asker\nchat: { time_zone: ${agent} }\n` }), 'agents/quiet.yaml': 'title: Quiet\n',
    ...(workflow !== null && { 'workflows/refund.yaml': `title: Refund\ntime_zone: ${workflow}\n` }), 'workflows/broken.yaml': 'title: [',
  }).map(([path, text]) => [path, new TextEncoder().encode(text)]))

  test.each([
    // the morning in Sydney, when the agent in Berlin still has the day before
    ['Australia/Sydney', '2027-01-01T20:00:00Z', clocks('Europe/Berlin', null), '2027-01-01', '2027-01-02'],
    // the morning in Berlin, when the workflow in Los Angeles still has the evening
    ['Europe/Berlin', '2027-01-02T07:00:00Z', clocks('Europe/Berlin', 'America/Los_Angeles'), '2027-01-01', '2027-01-02'],
    // all have the same day, and the project has no clock of its own
    ['Europe/Berlin', '2027-01-02T12:00:00Z', clocks('Europe/Berlin', 'America/Los_Angeles'), '2027-01-02', '2027-01-02'],
    ['Pacific/Kiritimati', '2027-01-01T12:00:00Z', clocks(null, null), '2027-01-01', '2027-01-02'],
    // the evening in America, when it is the next day in UTC
    ['America/Los_Angeles', '2027-01-02T03:00:00Z', clocks(null, null), '2027-01-01', '2027-01-01'],
    // what somebody wrote by hand may be no zone, and no text
    ['Europe/Berlin', '2027-01-02T07:00:00Z', clocks('Mars/Olympus', '7'), '2027-01-02', '2027-01-02'],
  ])('is over nowhere in the project: a person in %s at %s', (zone, now, project, first, here) => {
    const was = process.env.TZ
    try {
      process.env.TZ = zone
      setSystemTime(new Date(now))
      expect({ first: startsOn(project), here: today() }).toEqual({ first, here })
    } finally {
      setSystemTime()
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    }
  })
})
