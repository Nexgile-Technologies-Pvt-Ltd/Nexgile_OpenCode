/**
 * What Nexgile Code and the CodeGraph helper process (`../host/host.cjs`) say to each other: one JSON object a line.
 */

/** The engine's tools a chat can use. All of them only read. */
export const CODE_GRAPH_TOOLS = ['nxgraph_explore', 'nxgraph_callers', 'nxgraph_callees', 'nxgraph_impact'] as const
export type CodeGraphTool = (typeof CODE_GRAPH_TOOLS)[number]

export function isCodeGraphTool(name: string): name is CodeGraphTool {
  return (CODE_GRAPH_TOOLS as readonly string[]).includes(name)
}

/** `host.cjs build <this as JSON>`. */
export interface BuildRequest {
  /** The folder to index (absolute). */
  root: string
  /** Where the finished graph goes (absolute): `graph.json` and one `graph-<generation>.db`. */
  store: string
  /** `ENGINE_ID`: a graph another engine wrote is built again instead of updated. */
  engineId: string
  /** The commit `root` is at, kept in the manifest. */
  commit?: string | null
  /** Build from nothing even when a graph could be updated. */
  force?: boolean
  /** The process ends itself above this much memory (0: no limit). */
  maxRssMb?: number
  /** A repository with more files is not indexed (0: no limit). */
  maxFiles?: number
  timeoutMs?: number
  niceness?: number
  /** The engine's settings (`NXGRAPH_*` only). */
  env?: Record<string, string>
  /**
   * File endings the engine does not know by itself, each with its dot, and its name of the language to read them as
   * (`graphEndings` of the code index's table). What the repository's own `nxgraph.json` says of an ending wins.
   */
  endings?: Record<string, string>
}

/** `graph.json`: the published graph of a store. */
export interface GraphManifest {
  engineId: string
  /** The folder it was indexed from. */
  root: string
  commit: string | null
  /** The database's file name, inside the store. */
  file: string
  bytes: number
  files: number
  symbols: number
  links: number
  /** When the database was written. */
  builtAt: number
  /** When the folder was last compared with it (a check that found no change moves only this). */
  checkedAt: number
}

export const BUILD_FAILURES = [
  /** It passed `maxRssMb` and ended itself. */
  'memory',
  /** More files than `maxFiles`. */
  'too_large',
  'timeout',
  'disk_full',
  'not_writable',
  /** The home folder or a drive's root. */
  'unsafe_folder',
  /** The project has something of its own where a build works. */
  'folder_in_use',
  'bad_request',
  'engine_error',
] as const
export type BuildFailure = (typeof BUILD_FAILURES)[number]

export type BuildMessage =
  | { type: 'started'; mode: 'full' | 'update' }
  /** `rssMb`: the memory the build holds at this moment. */
  | { type: 'progress'; phase: string; current: number; total: number; rssMb?: number }
  | { type: 'done'; mode: 'full' | 'update'; changed: boolean; manifest: GraphManifest; durationMs: number; peakRssMb: number }
  /** `files`: how many the repository has, with `too_large`. */
  | { type: 'failed'; code: BuildFailure; files?: number }

/** `host.cjs pack <this as JSON>`: writes the portable form of a graph (`../host/portable.cjs`). It answers with one `PackMessage`. */
export interface PackRequest {
  /** The graph's database (absolute). */
  database: string
  /** The file to write (absolute). */
  out: string
  /** A file with the paths to leave out, as a JSON array: those the agent may not see. */
  hidden?: string
}

export type PackMessage = { type: 'done'; version: number; files: number; bytes: number } | { type: 'failed'; code: BuildFailure }

/** One question for `host.cjs serve`, on its stdin. */
export interface AskRequest {
  id: number
  /** The graph's database (absolute). */
  database: string
  /** The folder the asker works in: source is read from here. */
  view: string
  /**
   * `files`: the paths of every file in the graph as a JSON array, for leaving out those the asker may not see.
   * `uses`: what uses a thing, as data for people (`UsesArguments` → `UsesOfThing` as JSON, `../host/uses.cjs`).
   * `reach`: what a change reaches from all its starts (`ReachArguments` → `ReachOfChange` as JSON, `../host/reach.cjs`).
   * `settings`: the tables that look like settings (`{ hidden }` → `SettingTables` as JSON, `../host/settings.cjs`).
   * `flags`: where the code reads feature flags (`{ names, hidden }` → `FlagReads` as JSON, `../host/flags.cjs`).
   * `unused`: code that is probably never used (`{ hidden }` → `UnusedCode` as JSON, `../host/unused.cjs`).
   * `jobs`: the batch jobs of the code (`{ names, hidden }` → `JobsOfCode` as JSON, `../host/jobs.cjs`).
   * `comments`: the reasons in the comments of one file (`{ file }` → `GraphComment[]` as JSON).
   */
  tool: CodeGraphTool | 'files' | 'uses' | 'reach' | 'settings' | 'flags' | 'unused' | 'jobs' | 'comments'
  args: Record<string, unknown>
}

/**
 * A comment the engine keeps apart: one that begins with a mark (`NOTE:`, `WHY:`, `HACK:`, `TODO` and the like), or names
 * an ADR or RFC (`CITE`). The engine's text, at most 500 characters.
 */
export interface GraphComment {
  line: number
  marker: string
  text: string
}

export interface UsesArguments {
  symbol: string
  /** One of an answer's `matches`. */
  match?: string
  /** Only code whose own lines hold this word. */
  column?: string
  steps?: number
  /** Positions in the answer to `files`: neither answered nor followed. */
  hidden?: number[]
}

/** A thing that a name names. */
export interface UsesThing {
  match: string
  name: string
  what: string
  file: string | null
  line: number | null
  in: string | null
  places: number
  uses?: number
}

export interface UsesOfThing {
  name: string
  target: UsesThing | null
  column: { name: string; without: number; cut: boolean } | null
  matches: UsesThing[]
  matchesTotal: number
  similar: UsesThing[]
  /** Nearest first, at most 5,000 (`more`: there are others). */
  rows: Array<{ name: string; what: string; file: string; line: number; how: 'writes' | 'reads' | 'calls' | 'runs' | 'uses'; steps: number; through: string | null; in: string | null; test: boolean }>
  /**
   * Code that calls something of the thing's name on what has no type in the code: it may be the thing, and the graph has
   * no link. The nearest first, tests last; empty for a column.
   */
  maybe: UsesOfThing['rows']
  more: boolean
}

/**
 * Where a change starts: a name (as `UsesArguments`), lines of a file with the routine they are said to be in, a file, or a package from outside by the names
 * that it is imported with (`inside`: what stands between it and a part of it, `/` when left out). Of a package, `things` are the lines that load it.
 */
export type ReachStart = { imports: string[]; inside?: string } | { symbol: string; column?: string; match?: string } | { file: string; from?: number; to?: number; routine?: string }

export interface ReachArguments {
  /** At most 200. */
  starts: ReachStart[]
  steps?: number
  /** How far away a test still counts for `tests` of a start; `steps` when left out. */
  testSteps?: number
  /** Positions in the answer to `files`: neither answered nor followed. */
  hidden?: number[]
}

export const REACH_RISKS = ['unknown', 'low', 'medium', 'high', 'critical'] as const
export type ReachRisk = (typeof REACH_RISKS)[number]

export interface ReachOfChange {
  /** One for each start, in their order. */
  starts: Array<{
    /** `choose`: the name has several things (`matches`). `late`: the time was over before its turn. */
    state: 'found' | 'choose' | 'not_found' | 'late'
    /** What it stands for, at most 20 of `thingsTotal`. */
    things: Array<UsesThing & { end: number | null }>
    thingsTotal: number
    column: { name: string; without: number; cut: boolean } | null
    matches: UsesThing[]
    matchesTotal: number
    /** Pieces of code that use it: themselves, and also through others. */
    direct: number
    total: number
    /** Pieces of test code that use it so, at most `testSteps` away. */
    tests: number
    /** Which ones, at most 500. */
    testedBy: Array<{ file: string; name: string }>
    /** The routes that lead to it as near (0: it is the route), named as the engine does: `GET /orders/{id:int}`. At most 100. */
    routes: Array<{ name: string; steps: number }>
    /** The engine's level for a change to it. */
    risk: ReachRisk
    more: boolean
  }>
  /** Nearest first, at most 5,000 (`more`: there are others). `from`: the first ten starts it uses, by their place. */
  rows: Array<UsesOfThing['rows'][number] & { start: number; end: number; print: string; from: number[] }>
  /** The repository's other routes, at most 2,000; none when no route leads to a start. */
  otherRoutes: string[]
  more: boolean
}

/** Tables that code reads and does not write, or whose names and columns look like settings; the likeliest first. */
export interface SettingTables {
  /** Tables that the repository declares or its code names. */
  tables: number
  /** At most 50; `more` says how many others there are. */
  candidates: Array<{
    name: string
    why: Array<'never_written' | 'name' | 'columns'>
    /** Where a script creates it; null when none does. */
    file: string | null
    line: number | null
    columns: string[]
    /** Pieces of code that read it, without tests, and the first three. */
    readers: number
    readBy: Array<{ name: string; file: string; line: number }>
  }>
  more: number
}

/** A place in the code: `name` the function around it, or the file. */
export interface FlagPlace {
  name: string
  file: string
  line: number
}

/** Where the code reads the feature flags of a list (DBR-5). */
export interface FlagReads {
  /** One for each name that was asked about, at most 2,000, in their order. */
  flags: Array<{
    name: string
    /** Places that read it, tests left out, and the first 20; `through`: the wrapper function or the constant it is read by. */
    reads: number
    at: Array<FlagPlace & { through: string | null }>
    tests: number
    /** Where a constant or a file that is no code has the name. */
    elsewhere: FlagPlace | null
    /** Places with a name put together from parts that this one fits, or with two or more words of its end or its start: `prefix + "ha-tracker.enable"`. */
    perhaps: number
  }>
  /** Names that the code asks for in the same way and the list does not have, at most 100. */
  unknown: Array<{ name: string; reads: number; at: FlagPlace[] }>
  unknownTotal: number
  /** Reads with a name that is made while the code runs, at most 100. `pattern`: its fixed parts (`pricing-…`), null without any. */
  unresolved: Array<FlagPlace & { pattern: string | null }>
  unresolvedTotal: number
  /** The functions that are asked for the flags. */
  readers: string[]
  /** Not every file, or not every name, was looked for. */
  cut: boolean
}

/** A piece of code of the answer about unused code; `in`: the package or class around it. */
export interface UnusedThing {
  name: string
  what: string
  /** What a list of calls would have it under; null: in none. */
  sort: 'route' | 'program' | 'routine' | null
  file: string
  line: number
  in: string | null
}

/** Code that nothing in the repository uses, as far as its code says (DBR-8). */
export interface UnusedCode {
  /**
   * By folder, at most 2,000. `why`: nothing names it; it is open to other code and none here takes it; only code of this list
   * uses it (`by`: the first of them); only tests do; nothing reaches its file; it handles a message that nothing sends.
   * `whole`: everything in its file is on this list.
   */
  found: Array<UnusedThing & { lines: number; why: 'nothing_uses' | 'open_unused' | 'only_unused' | 'only_tests' | 'file_alone' | 'never_sent'; by: string | null; whole: boolean }>
  foundTotal: number
  /**
   * What no code calls, but whose name stands somewhere: not claimed. At most 100; `at` has nulls for a file that is not named.
   * `at.name`: the name that stands there, when it is not the thing's own: something that a file declares, a value of an enum of C.
   */
  named: Array<UnusedThing & { at: { file: string | null; line: number | null; name?: string } }>
  namedTotal: number
  /**
   * Routes, jobs, programs and routines that are not claimed, which a list of calls can name; at most 3,000. `used`: something in the
   * code uses it, or its name stands somewhere; `runs`: the handler of a route; `service`: the folder of the service that a route is
   * of, the nearest above it with a build file (`''`: the root), null where there is none.
   */
  startable: Array<UnusedThing & { used: boolean; runs: { name: string; file: string; line: number } | null; service: string | null }>
  startableTotal: number
  files: number
  /** Not everything was looked at, or the lists have more. */
  cut: boolean
}

/** The batch jobs of the code with the data files that they read and write (DBR-6). */
export interface JobsOfCode {
  /** Of JCL, at most 5,000. */
  jobs: Array<{
    name: string
    file: string
    line: number
    /** By name, each at the first line of the job that says so, at most 500 of each. */
    reads: Array<{ file: string; line: number }>
    writes: Array<{ file: string; line: number }>
    /**
     * The programs of its steps, at most 100. `file` null: the code has none of this name, and no file of source code that is called like
     * it; `listed` false: the graph does not have this file. A procedure that is not there is `proc:NAME`.
     */
    programs: Array<{ name: string; file: string | null; line: number; listed?: false }>
  }>
  /**
   * The program or script of each name that was asked for and is there. `listed` false: the graph does not have this file. `also`: other
   * files that fit the name as well, such as the `backup.sh` of another folder, at most 5.
   */
  found: Array<{ name: string; file: string; line: number; listed: boolean; also?: string[] }>
  /** There are more jobs or files than are answered, or the folder was not looked through to its end. */
  cut: boolean
}

export type ServeMessage =
  | { type: 'ready'; pid: number }
  | { type: 'answer'; id: number; ok: true; text: string }
  | { type: 'answer'; id: number; ok: false; text?: string; code?: 'engine_error' }
  | { type: 'failed'; code: string }

/** One line of the helper's stdout, or null when it is not one of ours. */
export function parseHostLine<T extends { type: string }>(line: string): T | null {
  if (!line.startsWith('{')) return null
  try {
    const value = JSON.parse(line) as unknown
    return value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string' ? value as T : null
  } catch {
    return null
  }
}
