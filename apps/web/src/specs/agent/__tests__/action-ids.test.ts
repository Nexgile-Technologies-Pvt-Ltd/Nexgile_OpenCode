/**
 * The registries check an id only when a page registers it, in a browser (the modules register under `window`), and a
 * wrong one takes the Specs area down (AGT-4.3's `agent.addToChat` did). So every literal id the web app registers is
 * checked here against the same rule, and no two are the same.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { REGISTRY_ID } from '../../editor/registries'

const SRC = join(import.meta.dir, '../../..')
const REGISTERED = /register(SpecDocumentAction|SpecSidePanel)\(\{\s*id:\s*'([^']*)'/g

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === '__tests__' || name === 'node_modules') return []
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

/** A source's path under `src`, with `/` on every system (Windows joins with a backslash, #834). */
const sourcePath = (path: string): string => relative(SRC, path).split(sep).join('/')

describe('registered ids', () => {
  const found = sources(SRC).flatMap((path) => [...readFileSync(path, 'utf8').matchAll(REGISTERED)].map((m) => ({ path: sourcePath(path), registry: m[1]!, id: m[2]! })))

  test('a path reads with / whichever separator the system joins with', () => {
    expect(sourcePath(join(SRC, 'specs', 'agent', 'index.ts'))).toBe('specs/agent/index.ts')
  })

  test('the scan finds the agent’s actions, Add to chat among them', () => {
    expect(found.filter((f) => f.path === 'specs/agent/index.ts').map((f) => f.id)).toContain('agent.add-to-chat')
    expect(found.length).toBeGreaterThan(10)
  })

  test('every literal id is lower-case words with dots or hyphens, and unique in its registry', () => {
    expect(found.filter((f) => !REGISTRY_ID.test(f.id))).toEqual([])
    const seen = new Set<string>()
    const twice = found.filter((f) => {
      const key = `${f.registry} ${f.id}`
      if (seen.has(key)) return true
      seen.add(key)
      return false
    })
    expect(twice).toEqual([])
  })

  test('the rule refuses the forms that broke a page', () => {
    for (const bad of ['agent.addToChat', 'Agent.chat', 'agent..chat', 'agent.', '.agent', 'agent chat', 'agent_chat', '1agent']) expect(REGISTRY_ID.test(bad)).toBe(false)
    for (const good of ['agent.add-to-chat', 'agent.chat', 'tables.insert', 'a']) expect(REGISTRY_ID.test(good)).toBe(true)
  })
})
