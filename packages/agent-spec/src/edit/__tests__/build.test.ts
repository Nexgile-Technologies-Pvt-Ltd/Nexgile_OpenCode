/** Whole workflows, made from an empty project with commands alone, in the small steps in which a person makes them. */
import { describe, expect, test } from 'bun:test'
import { bytes, good, text } from '../../check/__tests__/helpers.ts'
import type { PackageFiles } from '../../files/index.ts'
import { partOfPath, type Json } from '../../schema/index.ts'
import { edit, undo, type Command, type Edited, type ListAt } from '../index.ts'
import type { Fields } from '../raw.ts'
import { done, findings, refund, valueIn } from './helpers.ts'

const fieldsOf = (value: Fields, ...without: string[]) => Object.entries(value).filter(([name]) => !without.includes(name)) as [string, Json][]

/** The commands that lead to these files: each file with its title, then field after field, each step at the end of its list. */
function commandsFor(target: PackageFiles): Command[] {
  const commands: Command[] = []
  const addSteps = (workflow: string, list: ListAt, steps: Fields[]) => {
    const file = `workflows/${workflow}.yaml`
    for (const step of steps) {
      const id = step.id as string
      commands.push({ do: 'addStep', workflow, where: { endOf: list }, step: { id, kind: step.kind as 'wait', title: step.title as string } })
      const set = (path: (string | number)[], value: Json) => commands.push({ do: 'setField', file, step: id, path, value })
      for (const [name, value] of fieldsOf(step, 'id', 'kind', 'title', 'branches', 'otherwise', 'on_failure', 'steps')) set([name], value)
      ;(step.branches as Fields[] | undefined)?.forEach(({ steps: inner, ...branch }, index) => {
        set(['branches', index], { ...(branch as { [name: string]: Json }), steps: [] })
        addSteps(workflow, { step: id, path: ['branches', index, 'steps'] }, inner as Fields[])
      })
      if (step.steps) addSteps(workflow, { step: id, path: ['steps'] }, step.steps as Fields[])
      for (const name of ['otherwise', 'on_failure']) {
        const way = step[name] as Fields | string | undefined
        if (typeof way === 'string') set([name], way)
        else if (way) {
          if ((way.steps as Fields[]).length === 0) set([name, 'steps'], [])
          addSteps(workflow, { step: id, path: [name, 'steps'] }, way.steps as Fields[])
          for (const [inner, value] of fieldsOf(way, 'steps')) set([name, inner], value)
        }
      }
    }
  }
  for (const file of target.keys()) {
    const { part, id } = partOfPath(file)!
    const value = file.endsWith('.cedar') ? text(target.get(file)) : valueIn(target, file)
    if (part === 'connections' || part === 'models') for (const [name, entry] of fieldsOf((value as Fields)[part] as Fields)) commands.push({ do: 'addThing', part, id: name, value: entry })
    else if (id === undefined) for (const [name, inner] of fieldsOf(value as Fields)) commands.push({ do: 'setField', file, path: [name], value: inner })
    else if (typeof value === 'string') commands.push({ do: 'addThing', part, id, value })
    else {
      commands.push({ do: 'addThing', part, id, value: { title: value.title as string } })
      const steps = part === 'workflows' ? ['steps', 'on_failure'] : []
      for (const [name, inner] of fieldsOf(value, 'id', 'name', 'title', ...steps)) commands.push({ do: 'setField', file, path: [name], value: inner })
      if (part !== 'workflows') continue
      addSteps(id, { path: ['steps'] }, value.steps as Fields[])
      if (value.on_failure) addSteps(id, { path: ['on_failure', 'steps'] }, (value.on_failure as Fields).steps as Fields[])
    }
  }
  return commands
}

const EMPTY: PackageFiles = new Map([['agent-package.yaml', bytes('format: nexgile.agents/v1\nname: refund\nversion: "0.1.0"\ntitle: New project\nowner: person:someone\n')]])
const without = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (name, inner: unknown) => (name === 'after' && Array.isArray(inner) && inner.length === 0 ? undefined : inner)))

describe('from an empty project', () => {
  const build = (target: PackageFiles) => {
    let files = EMPTY
    const steps: Extract<Edited, { ok: true }>[] = []
    for (const command of commandsFor(target)) {
      const next = done(edit(files, command))
      steps.push(next)
      files = next.files
    }
    return { files, steps }
  }
  test('the refund: the same as the example, and the check finds nothing', () => {
    const { files, steps } = build(refund)
    expect(steps.length).toBeGreaterThan(100)
    expect([...files.keys()].sort()).toEqual([...refund.keys()].sort())
    for (const file of refund.keys()) if (!file.endsWith('.cedar')) expect([file, valueIn(files, file)]).toEqual([file, valueIn(refund, file)])
    expect(findings(files)).toEqual([])
    expect(text(files.get('workflows/refund.yaml'))).toMatchSnapshot()
  })
  test('and back, one change after the other, to the empty project', () => {
    const { files, steps } = build(refund)
    let now = files
    for (const { change } of steps.reverse()) {
      const undone = undo(now, change)
      if (!undone.ok) throw new Error(JSON.stringify(undone.places))
      now = undone.files
    }
    expect([...now].map(([file, content]) => [file, text(content)])).toEqual([...EMPTY].map(([file, content]) => [file, text(content)]))
  }, 30_000)
  test.each(['credit', 'complaints', 'everything'])('the example "%s", with branches side by side, loops and ways for failure', (name) => {
    const target = good(name)
    const { files } = build(target)
    for (const file of target.keys()) if (!file.endsWith('.cedar')) expect([file, without(valueIn(files, file))]).toEqual([file, without(valueIn(target, file))])
    expect(findings(files)).toEqual(findings(target))
  }, 30_000)
})
