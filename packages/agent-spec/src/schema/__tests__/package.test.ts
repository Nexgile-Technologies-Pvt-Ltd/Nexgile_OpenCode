import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import { PACKAGE_LIMITS as L, PACKAGE_PARTS, PART_NAMES, emptyPackage, filePath, partOfPath, readPackageParts, type AgentPackage, type PartName } from '../index.ts'
import { bookRefund, smallestAgent, smallestWorkflow } from './examples.ts'
import { fixture, fixtureNames } from './fixtures.ts'

const manifest = { format: 'nexgile.agents/v1' as const, name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: 'role:a' }
const problemsOf = (value: AgentPackage) => {
  const result = readPackageParts(value)
  return result.ok ? [] : result.problems.map(({ file, path, code }) => `${file} ${path.join('.')} ${code}`)
}

describe('the example packages', () => {
  test('each one is valid', () => {
    expect(fixtureNames.sort()).toEqual(['everything', 'refund', 'smallest'])
    for (const name of fixtureNames) expect([name, problemsOf(fixture(name))]).toEqual([name, []])
  })

  test('each field of the format is used in at least one of them', () => {
    const used = new Map<object, Set<string>>()
    const place = new Map<object, string>()
    const seen = new Set<unknown>()
    type Def = { type: string; shape?: Record<string, z.core.$ZodType>; element?: z.core.$ZodType; valueType?: z.core.$ZodType; options?: z.core.$ZodType[]; getter?: () => z.core.$ZodType; innerType?: z.core.$ZodType }
    const defOf = (schema: z.core.$ZodType) => schema._zod.def as unknown as Def
    const inside = (schema: z.core.$ZodType): [string, z.core.$ZodType][] => {
      const def = defOf(schema)
      if (def.shape) return Object.entries(def.shape)
      return [def.element, def.valueType, def.getter?.(), def.innerType, ...(def.options ?? [])].filter((one) => one !== undefined).map((one) => ['', one])
    }
    const learn = (schema: z.core.$ZodType, at: string) => {
      const def = defOf(schema)
      const key = def.shape ?? def
      if (seen.has(key)) return
      seen.add(key)
      if (def.shape) {
        used.set(def.shape, new Set())
        place.set(def.shape, at)
      }
      for (const [name, one] of inside(schema)) learn(one, name === '' ? at : `${at}.${name}`)
    }
    const mark = (schema: z.core.$ZodType, value: unknown) => {
      if (value === undefined || value === null) return
      const def = defOf(schema)
      if (def.shape) for (const [name, one] of Object.entries(value)) {
        used.get(def.shape)!.add(name)
        mark(def.shape[name]!, one)
      }
      else if (def.type === 'array') for (const one of value as unknown[]) mark(def.element!, one)
      else if (def.type === 'record') for (const one of Object.values(value)) mark(def.valueType!, one)
      else if (def.options) mark(def.options.find((option) => z.safeParse(option, value).success)!, value)
      else for (const [, one] of inside(schema)) mark(one, value)
    }
    for (const part of PART_NAMES) learn(PACKAGE_PARTS[part].schema, part)
    for (const name of fixtureNames) {
      const value = fixture(name)
      for (const part of PART_NAMES) {
        const content = value[part]
        for (const one of PACKAGE_PARTS[part].after === undefined ? [content] : Object.values(content as object)) mark(PACKAGE_PARTS[part].schema, one)
      }
    }
    expect(used.size).toBeGreaterThan(60)
    const unused = [...used].flatMap(([shape, fields]) => Object.keys(shape).filter((field) => !fields.has(field)).map((field) => `${place.get(shape)}.${field}`))
    expect(unused).toEqual([])
  })
})

describe('a package as a whole', () => {
  test('only agents, only a workflow or only a map is a package, nothing is not', () => {
    const empty = emptyPackage(manifest)
    expect(problemsOf(empty)).toEqual(['agent-package.yaml  missing'])
    expect(problemsOf({ ...empty, policies: { a: 'permit (principal, action, resource);' } })).toEqual(['agent-package.yaml  missing'])
    expect(problemsOf({ ...empty, agents: { a: smallestAgent } })).toEqual([])
    expect(problemsOf({ ...empty, workflows: { w: smallestWorkflow } })).toEqual([])
    const all = fixture('everything')
    for (const part of ['agents', 'workflows', 'objects', 'links', 'reads', 'rules', 'actions'] as const) expect(problemsOf({ ...empty, [part]: all[part] }), part).toEqual([])
    for (const part of ['connections', 'models', 'skills', 'tests'] as const) expect(problemsOf({ ...empty, [part]: all[part] }), part).toEqual(['agent-package.yaml  missing'])
  })

  test('the name of a file is the id in it', () => {
    expect(problemsOf({ ...emptyPackage(manifest), agents: { b: smallestAgent } })).toEqual(['agents/b.yaml id wrong_value'])
    expect(problemsOf({ ...emptyPackage(manifest), agents: { B: smallestAgent } })).toEqual(['agents/B.yaml  wrong_value'])
    expect(problemsOf({ ...emptyPackage(manifest), agents: { a: smallestAgent }, skills: { a: { name: 'b', description: 'B', body: 'B' } } })).toEqual(['skills/a/SKILL.md name wrong_value'])
  })

  test('50 agents are possible, 51 are not', () => {
    const agents = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`a-${index}`, { ...smallestAgent, id: `a-${index}` }]))
    expect(problemsOf({ ...emptyPackage(manifest), agents: agents(L.agents) })).toEqual([])
    expect(problemsOf({ ...emptyPackage(manifest), agents: agents(L.agents + 1) })).toEqual(['agents/  too_large'])
  })

  test('a package without its head says so', () => {
    expect(problemsOf({ ...emptyPackage(manifest), manifest: undefined as never, agents: { a: smallestAgent } })).toEqual(['agent-package.yaml  missing'])
  })
})

describe('paths', () => {
  test('each path leads to its part and back', () => {
    for (const part of PART_NAMES) {
      const id = PACKAGE_PARTS[part].after === undefined ? undefined : 'some-id'
      expect(partOfPath(filePath(part, id))).toEqual(id === undefined ? { part } : { part, id })
    }
    expect(filePath('actions', 'book-refund')).toBe('ontology/actions/book-refund.yaml')
    expect(filePath('skills', 'letters')).toBe('skills/letters/SKILL.md')
  })

  test('other paths lead nowhere', () => {
    for (const path of ['', 'README.md', 'agents/a.yml', 'agents/.yaml', 'agents/a/b.yaml', 'agents', 'Agents/a.yaml', 'ontology/a.yaml', 'skills/a/other.md', 'skills/SKILL.md', '/agents/a.yaml', './agents/a.yaml', 'agent-package.yaml/x', 'constructor']) expect([path, partOfPath(path)]).toEqual([path, null])
    // The id is checked apart, so that the message can say what is wrong with it.
    expect(partOfPath('agents/__proto__.yaml')).toEqual({ part: 'agents', id: '__proto__' })
  })
})

test('the list of parts names the kinds of the type', () => {
  const names: Record<PartName, true> = { manifest: true, agents: true, workflows: true, objects: true, links: true, reads: true, rules: true, actions: true, policies: true, connections: true, models: true, skills: true, tests: true }
  expect(PART_NAMES).toEqual(Object.keys(names) as PartName[])
})
