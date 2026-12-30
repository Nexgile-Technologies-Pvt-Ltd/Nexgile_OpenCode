/**
 * The scenarios of Studio (docs/test-scenarios/studio/README.md): each one is a row of the Excel sheet and a function that plays it against a
 * running stack. The words of the row and the check stand in one place, so the sheet never says something that was not done.
 */
export const AREAS = {
  access: 'Access and roles',
  projects: 'Projects',
  versions: 'Versions and saving',
  files: 'Files of a package',
  compare: 'Comparing versions',
  map: 'Business map',
  tables: 'Decision tables and expressions',
  tests: 'Test sets and settled cases',
  releases: 'Releases and signing',
  runtimes: 'Connected Runtimes',
  tries: 'Trying a draft',
  ground: 'Ground: documents, facts and company context',
  memory: 'Memory of agents',
  guard: 'Guard: words, patterns and topics',
  assistant: 'Assistant',
  git: 'Git',
  runtime: 'Runtime',
  console: 'Console',
  kit: 'Kit and command line',
  pages: 'Pages in the browser',
  store: 'App store and ready projects',
  agents: 'List of all agents',
  journeys: 'Whole journeys',
  operation: 'Speed, load and faults',
  talk: 'Talking with agents, and chat programs',
  bases: 'Knowledge bases',
  systems: 'Connections, MCP, databases',
  content: 'Rules for contents, and laws',
  programs: 'Studio and agents for programs',
  units: 'Business units and shared things',
  boxes: 'Files and the sealed box',
  watching: 'Runs, quality and money',
} as const
export type Area = keyof typeof AREAS

/** What kind of question a scenario asks. */
export type Kind = 'Function' | 'Negative' | 'Boundary' | 'Security' | 'Isolation' | 'Concurrency' | 'Resilience' | 'Data integrity' | 'Performance' | 'Accessibility' | 'Usability' | 'Compatibility' | 'Real model'
export type Priority = 'P0' | 'P1' | 'P2' | 'P3'

export interface Scenario {
  /** Stays the same for ever: results, issues and the sheet name it. */
  id: string
  area: Area
  kind: Kind
  priority: Priority
  title: string
  /** What the person or program does. */
  steps: string
  expected: string
  /** The issue that the scenario found, or that it keeps closed. */
  issue?: number
  /** What it needs beside the local stack. Without it the scenario counts as not run, with this reason. */
  needs?: () => string | null | Promise<string | null>
  /** How long it may take, when a model has to think several times. */
  minutes?: number
  /** Plays it. Answers with what was seen; throws when that is not what was expected. */
  run: () => Promise<string>
}

export interface Result {
  id: string
  status: 'pass' | 'fail' | 'not run'
  /** What was seen. */
  actual: string
  ms: number
  at: string
}

export class Failed extends Error {}

export function must(condition: unknown, sentence: string): asserts condition {
  if (!condition) throw new Failed(sentence)
}

export const short = (value: unknown, most = 400): string => {
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
  return text.length > most ? `${text.slice(0, most)}…` : text
}

export function same(actual: unknown, expected: unknown, what: string): void {
  if (!Bun.deepEquals(actual, expected)) throw new Failed(`${what}: expected ${short(expected)}, got ${short(actual)}`)
}
