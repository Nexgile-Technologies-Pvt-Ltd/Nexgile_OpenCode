/**
 * A workbench (TOL-4, #2153): a sealed box with a shell that stays open for the time of a step, on which an agent works as a person does at a computer.
 * The service of the boxes keeps it, so it lives on when a copy of the Runtime ends. When the box itself ends, another one gets the folder as it was
 * after the last command. docs/agents/workbench.md is the guide.
 *
 * What is done in it stays in it, but for the addresses that the area and the package both name. So it is always a box with a kernel of its own.
 */
import type { BoxRefusal } from './boxes.ts'

/** What is in the box beside the shell. An image of its own for each. */
export const BENCH_IMAGES = ['general', 'python', 'node', 'java'] as const
export type BenchImage = (typeof BENCH_IMAGES)[number]

/** Where packages come from: one form of address for each kind of them. */
export const PACKAGE_KINDS = ['npm', 'pypi', 'maven'] as const
export type PackageKind = (typeof PACKAGE_KINDS)[number]

/** A mirror of the area. The box asks a door of its own box, and only the service asks the mirror. */
export interface PackageSource {
  kind: PackageKind
  /** `https://registry.npmjs.org`, `https://pypi.org/simple`, `https://repo.maven.apache.org/maven2`. */
  address: string
  /** The names that may be loaded, with what they need themselves: `left-pad`, `@acme/*`, `org.apache.commons:*`. Null: whatever the mirror has. */
  only: readonly string[] | null
  /** Hosts to which the mirror may send for a file, beside itself. */
  hosts: readonly string[]
  /** Goes to the mirror, and never into the box. */
  login?: { name: string; password: string }
}

/** A repository of the area. The box asks a door of its own box, and only the service asks the server. */
export interface RepositorySource {
  /** Its place behind the door: the connection, and the name on the server. `code/acme/shop`. */
  path: string
  /** `https://github.com/acme/shop.git`: the box knows it by this name, and gets there only through the door. */
  address: string
  /** With the login. They go to the server, and never into the box. */
  headers: { [name: string]: string }
  /** The authority of the company for this server. */
  ca?: string
  /** It stands in the test of a package: all of it comes along, and no server is asked. */
  given?: GivenRepository
}
export interface GivenRepository {
  mainBranch: string
  /** Where each of them stands, by the whole name: `refs/heads/main`. */
  refs: { [name: string]: string }
  /** The objects, as a pack of Git in Base64. */
  pack: string
}

export interface BenchLimits {
  /** In bytes, of everything that the commands need together. */
  memory: number
  /** In bytes, of the folder. */
  disk: number
  processes: number
  /** Of a processor. */
  processors: number
}

export interface BenchCall {
  /** Of the area, the run and the step. */
  id: string
  image: BenchImage
  /** The hosts that its commands may reach by https. */
  sites: readonly string[]
  never: readonly string[]
  packages: readonly PackageSource[]
  repositories: readonly RepositorySource[]
  /** Whose commits are made there. Every program of the box writes them so. Null: nobody works in a repository. */
  author: { name: string; email: string; committer: string } | null
  limits: BenchLimits
  /** So long it is kept without an ask, in seconds. */
  keepSeconds: number
}
export type BenchOpened = { kind: 'open'; isNew: boolean; startMs: number } | { kind: 'refused'; code: BoxRefusal; message: string }

/** An entry of the folder. `size`, `time` (of its last change, in milliseconds) and `mode` as the system of the box says them. */
export type BenchEntry =
  | { path: string; kind: 'file'; mode: number; size: number; time: number }
  | { path: string; kind: 'folder'; mode: number }
  | { path: string; kind: 'link'; to: string }

/**
 * What can be asked. `run`, `write` and `change` do something, and whoever asks again with the same `id` or key gets the same answer. The text of a command,
 * the content of a file and what is looked for stand in the body.
 */
export type BenchAsk =
  /** It begins, and nobody waits for its end. `folder`: where it begins. Left out: where the last one ended. */
  | { do: 'run'; id: string; seconds: number; folder?: string; background?: boolean }
  /** `after`, `wait`: only when it has printed more than this, or when so many milliseconds are over. `most`: only so many bytes, from the end. */
  | { do: 'look'; id: string; after?: number; wait?: number; most?: number }
  | { do: 'stop'; id: string; why?: string }
  | { do: 'state' }
  | { do: 'read'; path: string; from?: number; lines?: number; most?: number }
  | { do: 'write'; path: string }
  /** `old`: so many bytes of the body are the text of before. The rest is the new one. */
  | { do: 'change'; path: string; old: number; all?: boolean }
  | { do: 'list'; path?: string; depth?: number; most?: number }
  | { do: 'find'; path?: string; name?: string; pattern?: boolean; any_case?: boolean; hidden?: boolean }
  /** Of a file as it is, for whoever hands it out. */
  | { do: 'bytes_of'; path: string; at?: number; most?: number }
  /** `list`: so many bytes of the body are a JSON with the entries. What their files hold stands behind it. */
  | { do: 'put_all'; list: number }
  | { do: 'put'; path: string; mode?: number; time?: number; first: boolean; last: boolean }
  /** What is new since `kept`: `{ entries, gone }` as JSON. */
  | { do: 'changes'; all?: boolean }
  /** What the changed files hold, one behind the other. */
  | { do: 'changed_bytes'; number: number; at: number; most: number }
  | { do: 'kept'; number?: number; asItIs?: boolean }
  | { do: 'begin_in'; folder: string }
  /** Git for the Runtime itself, without the hooks of the repository. The body is what it reads, and the answer has what it writes, up to `most` bytes. */
  | { do: 'git'; id: string; args: readonly string[]; folder: string; seconds: number; most: number }
/** `most` of Git: more does not come in one answer. */
export const MOST_OF_GIT = 60 * 1024 * 1024

export interface BenchLook {
  running: boolean
  code: number | null
  signal: number | null
  /** What ended it before its end: `time`, `memory`, `processes`, `disk`, `stopped`, or another word of whoever asked for that. */
  why: string | null
  ms: number
  /** Bytes that it has printed. Of a long text the body has the first `head` bytes and the last ones, and `gap` bytes between them are gone. */
  total: number
  head: number
  gap: number
  /** Where the next command begins. */
  folder: string
}
/** `is: 'no'`: it was not done, and `why` says it in words for whoever asked. */
export type BenchSaid = { kind: 'said'; is: 'done' | 'no'; why: string | null; head: { [name: string]: unknown }; body: Uint8Array }
/** `gone`: there is no such box any more, and what was at work in it neither. */
export type BenchAnswer = BenchSaid | { kind: 'gone'; why: string } | { kind: 'away'; why: string }

/** What the box wanted from outside. The service has seen it, and not the box. */
export type BenchNet =
  | { number: number; kind: 'reached' | 'refused'; host: string; port: number; why: string | null }
  /** `because`: it stands on the list, another one needs it, or nobody has made a list. */
  | { number: number; kind: 'package'; of: PackageKind; name: string; version: string; digest: string; bytes: number; because: 'listed' | 'needed' | 'open' }
  | { number: number; kind: 'package_refused'; of: PackageKind; name: string; why: string }
  /** The server gave commits that were the last ones of these branches. */
  | { number: number; kind: 'fetched'; repository: string; commits: Array<{ branch: string; commit: string }>; bytes: number }
  | { number: number; kind: 'repository_refused'; repository: string; why: string }

/** The service, as far as it keeps workbenches. */
export interface Benches {
  /**
   * Begins a workbench, or finds the one with this number. One that is there takes the addresses and packages of this call from now on.
   *
   * - Repeat: the same one. It is not begun twice.
   * - Restart: as a repeat. The service keeps it while the Runtime is away, for `keepSeconds` at most.
   * - Cancel: the promise rejects. One that had begun meanwhile is found the next time, or ends by itself.
   */
  open(call: BenchCall, signal?: AbortSignal): Promise<BenchOpened>
  /**
   * Asks its program. Several asks can be on their way at the same time.
   *
   * - Repeat: with the same key, what changes something is done once.
   * - Restart: as a repeat.
   * - Cancel: the promise rejects, and what was begun goes on in the box.
   */
  ask(id: string, key: string, ask: BenchAsk, body?: Uint8Array, signal?: AbortSignal): Promise<BenchAnswer>
  /**
   * What it wanted from outside, after the number `after`. A workbench that is gone has none.
   *
   * - Repeat: the same again. It only looks.
   * - Restart: as a repeat. The service keeps the list for as long as the workbench.
   * - Cancel: it cannot be cancelled.
   */
  net(id: string, after: number): Promise<BenchNet[]>
  /**
   * Ends it with everything in it.
   *
   * - Repeat: nothing happens.
   * - Restart: it is ended again, or ends by itself.
   * - Cancel: it cannot be cancelled.
   */
  close(id: string): Promise<void>
}
