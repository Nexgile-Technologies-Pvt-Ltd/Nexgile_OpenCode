/** What a new step and a new thing say (STU-5): nothing that is a decision, and nothing that the check calls wrong instead of missing. */
import { describe, expect, test } from 'bun:test'
import { edit } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage } from '@nexgile/agent-spec/files'
import { formAt, type FormField } from '@nexgile/agent-spec/forms'
import { filePath, PART_NAMES, STEP_KINDS } from '@nexgile/agent-spec/schema'
import { idOf, idsOf, isNamed, newStep, newThing } from '../new-things'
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

describe('a new thing', () => {
  const day = '2027-01-31'
  test.each(PART_NAMES.filter(isNamed))('in "%s" is there under its name, and asks for what is a decision', (part) => {
    const id = idOf('Something new', part, new Set(idsOf(files, part)))
    const done = edit(files, { do: 'addThing', part, id, value: newThing(part, id, { title: 'Something new', files, day, workflow: 'everything', timeZone: 'Europe/Berlin' }) })
    if (!done.ok) throw new Error(done.problem.message)
    const thing = { part, id }
    expect(id).toBe('something-new')
    expect(idsOf(done.files, part)).toContain(id)
    expect(valueOfThing(done.files, thing)).toBeDefined()
    if (part !== 'policies' && part !== 'notes') expect(titleOfThing(done.files, thing)).toBe(part === 'skills' || part === 'models' || part === 'facts' ? 'something-new' : 'Something new')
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
