/**
 * A journey scenario of `infra/dev/fixtures/journeys/<name>/` (its README gives the layout): the idea as a person would
 * write it, the repository it is about, and the acceptance tests the agent never sees. No Playwright here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const JOURNEYS_DIR = fileURLToPath(new URL('../../../../../../infra/dev/fixtures/journeys/', import.meta.url))

export interface JourneyFact {
  id: string
  text: string
}

export interface JourneyScenario {
  name: string
  title: string
  project: { name: string; key: string; description: string }
  /** The spec's name, as the person types it in New spec. */
  spec: string
  /** The fake GitHub's fixture repository that gives the journey its copy; its files are replaced by `files`. */
  repository: string
  idea: string
  /** What the idea says, one fact each: the requirements must cover them, and the acceptance tests are named by them. */
  facts: JourneyFact[]
  /** What the idea leaves open: good requirements ask or say what they assumed. */
  open: string[]
  /** The names the design must build on. */
  interface: string[]
  /** Files the idea says must not change. */
  unchanged: string[]
  /** More work items than this and the journey stops before coding (a runaway plan costs real money). */
  maxItems: number
  budgetUsd: number
  /** Path → text, a `.fixture` suffix taken off. */
  files: Record<string, string>
  acceptance: Record<string, string>
}

/** Every file under `dir` by its path from it, without the `.fixture` suffix that keeps it out of this repository's tests. */
function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      const full = join(at, name)
      if (statSync(full).isDirectory()) walk(full)
      else out[relative(dir, full).replaceAll('\\', '/').replace(/\.fixture$/, '')] = readFileSync(full, 'utf8')
    }
  }
  walk(dir)
  return out
}

export function loadJourney(name: string, root = JOURNEYS_DIR): JourneyScenario {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`"${name}" is not a journey's name`)
  const dir = join(root, name)
  const meta = JSON.parse(readFileSync(join(dir, 'journey.json'), 'utf8')) as Omit<JourneyScenario, 'name' | 'idea' | 'files' | 'acceptance'>
  const scenario: JourneyScenario = { ...meta, name, idea: readFileSync(join(dir, 'idea.md'), 'utf8').trim(), files: filesOf(join(dir, 'repository')), acceptance: filesOf(join(dir, 'acceptance')) }
  const missing = scenario.unchanged.filter((p) => !(p in scenario.files))
  if (missing.length > 0) throw new Error(`${name}: "unchanged" names files the repository does not have: ${missing.join(', ')}`)
  return scenario
}
