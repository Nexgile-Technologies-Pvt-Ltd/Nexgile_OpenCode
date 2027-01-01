/**
 * A sealed box (SBX-1, #2072): one container for one program. It has no network, no rights, no secret and no setting of the Runtime, and it
 * is thrown away after its call. docs/agents/sealed-box.md is the guide, docs/security/sealed-box-threat-model.md says what holds it.
 *
 * What a program does in a box changes nothing outside of it. So a call that was lost can be made again, and nothing happens twice.
 */

import type { BenchImage } from './benches.ts'
import type { READER } from './readers.ts'

export const BOX_LANGUAGES = ['python', 'javascript'] as const
export type BoxLanguage = (typeof BOX_LANGUAGES)[number]
/** No program at all: the text of the call says which page of the web a browser opens, and what it does there (CNX-10, #2018). It has a box of its own. */
export const BROWSER = 'browser'
/** Neither: the browser stays open, and gets one act after the other (SBX-4, #2075, `computers.ts`). */
export const COMPUTER = 'computer'
/** The same for a shell with a folder (TOL-4, #2153, `benches.ts`). */
export const WORKBENCH = 'workbench'

/** What a call can reach the end of. The same words stand in the record, in the Console and in the problem of a step. */
export const BOX_LIMITS = ['time', 'memory', 'processes', 'disk', 'output', 'files'] as const
export type BoxLimit = (typeof BOX_LIMITS)[number]

/** How boxes are made here. `gvisor`: a kernel of its own stands between the program and the machine. `container`: only the kernel of the machine does. `e2b`: in a machine of its own, outside of this network (APP-4). */
export const BOX_WAYS = ['gvisor', 'container', 'e2b'] as const
export type BoxWay = (typeof BOX_WAYS)[number]

export interface BoxLimits {
  seconds: number
  /** In bytes, of the program with everything that it starts. */
  memory: number
  processes: number
  /** In bytes, of everything that it writes. */
  disk: number
  /** In bytes, of what it prints and of its errors together. */
  output: number
  /** How many files may come out. */
  files: number
}

export interface BoxFile {
  /** In the folder of the program: `prices.csv`, `charts/may.png`. */
  name: string
  bytes: Uint8Array
}

export interface BoxCall {
  language: BoxLanguage | typeof BROWSER | typeof COMPUTER | typeof WORKBENCH | typeof READER
  /** The text of the program. It works in a folder with `files`. */
  program: string
  files: readonly BoxFile[]
  /** The hosts that it may reach, `prices.example.com` or `*.example.com`, by https and http. Empty: it has no network at all. A browser takes `*` for every host, and https alone. */
  sites: readonly string[]
  /** Hosts out of `sites` that it may not reach all the same. */
  never?: readonly string[]
  limits: BoxLimits
  /** Whose program it is. That of a model does not run in a box of the way `container`. */
  writtenBy: 'people' | 'agent'
  /** The box is made for this call: from this image, with so much of a processor. Without it, as the service makes its boxes. */
  made?: { image: string; processors: number }
}

export interface BoxTimes {
  /** For a free place. */
  waitedMs: number
  /** From the free place to the first line of the program. */
  startMs: number
  /** Of the program itself. */
  tookMs: number
}

/** Why no program was run. Nothing has happened. */
export const BOX_REFUSALS = ['no_box', 'too_weak', 'busy', 'too_large', 'bad_call'] as const
export type BoxRefusal = (typeof BOX_REFUSALS)[number]
/** The same for a program of a run, with the reasons that this Runtime itself has: no part `sealed_box`, no switch, the rules for content, no time left. */
export const CODE_REFUSALS = ['not_here', 'not_allowed', 'content', 'overdue', ...BOX_REFUSALS] as const
export type CodeRefusal = (typeof CODE_REFUSALS)[number]

export type BoxEnd =
  /** It came to its end by itself, with an error when `code` is not 0. `files`: those that are new or changed. */
  | { kind: 'ended'; code: number | null; signal: number | null; output: string; errors: string; files: BoxFile[]; times: BoxTimes }
  | { kind: 'broke_off'; limit: BoxLimit; output: string; errors: string; times: BoxTimes }
  /** The box died or said what no box says. */
  | { kind: 'lost'; message: string; times: BoxTimes }
  | { kind: 'refused'; code: BoxRefusal; message: string }

export interface Boxes {
  /**
   * Runs a program in a new box and throws the box away. Whatever goes wrong is an answer.
   *
   * - Repeat: it runs again, in another box. The same program with the same files gives the same, unless it asks for the time or a random number.
   * - Restart: a call whose answer was lost is made again. Nothing outside of the box has changed, so nothing happens twice.
   * - Cancel: the box is taken away with everything in it, and the promise rejects with the reason of `signal`. It rejects for nothing else.
   */
  run(call: BoxCall, signal?: AbortSignal): Promise<BoxEnd>
}

/** One line of what was tried from the inside, by our own program, before anything else ran here. */
export interface BoxTrial {
  /** `network`, `files`, `secrets`, `rights`. */
  about: BoxTrialKind
  /** What it tried: `169.254.169.254`, `/etc/shadow`. */
  what: string
  refused: boolean
}
export const BOX_TRIAL_KINDS = ['network', 'files', 'secrets', 'rights'] as const
export type BoxTrialKind = (typeof BOX_TRIAL_KINDS)[number]

/** How the service that makes boxes is. */
export interface BoxState {
  /** Null: no code is run here, and `why` says for what reason. */
  way: BoxWay | null
  why: string | null
  /** What a call may have at most. */
  limits: BoxLimits
  atWork: number
  /** Boxes at the same time. */
  most: number
  waiting: number
  /** 95 of 100 of the last boxes began within this time. Null: there was none yet. */
  startMs: number | null
  trials: BoxTrial[]
  triedAt: string | null
}
/** The service as whoever runs a program there asks it. */
export type AskedBoxes = Boxes & {
  /** Null: nobody can say how the service is. */
  state(): Promise<BoxState | null>
  /** The same question, and why there is no state. `why` is null when the service does not answer at all. */
  look?(): Promise<{ state: BoxState } | { state: null; why: string | null }>
}
/** The same of the boxes with a browser, of the computers that stay open, of the workbenches and of the browsers that read pages, where the service makes them. Null: it makes none. */
export type ServiceState = BoxState & { browser: BoxState | null; computers: BoxState | null; benches: BenchesState | null; readers: BoxState | null }
/** `images`: what is in the workbenches that it can make. */
export type BenchesState = BoxState & { images: BenchImage[]; processors: number }
