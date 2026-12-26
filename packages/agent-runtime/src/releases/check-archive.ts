/**
 * Checks a package beside the work of the Runtime. Whoever writes a package decides how long its check takes, and a mistake in a program that
 * writes packages is enough for a small one that takes minutes. What passes here in its time can be opened by the Runtime itself, because
 * the start of a run asks less than the check.
 */
import { fileURLToPath } from 'node:url'
import { type OwnProcessOptions, ownProcess } from '../own-process/index.ts'
import { sha256 } from '../store/index.ts'
import type { ReleaseProblem } from './types.ts'

const MOST_MS = 30_000
/** Studio gives the same check as much, and needs more (`platform-api/src/studio/reading/pool.ts`): what it releases can be installed. */
const MOST_MEMORY = 1024 * 1024 * 1024
/** The codes of an answer that says nothing about the package. */
const NOT_DONE = new Set(['takes_too_long', 'no_memory', 'not_checked'])
/** Archives whose answer is remembered. */
const MOST_KEPT = 100
const CHILD = fileURLToPath(new URL('./check-child.ts', import.meta.url))

/** What keeps the package in this archive from running here. Nothing: it can run. */
export type ArchiveCheck = (archive: Uint8Array) => Promise<readonly ReleaseProblem[]>

export function createArchiveCheck({ child = CHILD, atOnce = 1, mostMs = MOST_MS, mostMemory = MOST_MEMORY, ...options }: Partial<OwnProcessOptions> = {}): ArchiveCheck {
  const checks = ownProcess({ child, atOnce, mostMs, mostMemory, ...options })
  /** By the digest of the archive. The same bytes come again: with each try of a draft, and with each start from the watched folder. */
  const kept = new Map<string, Promise<readonly ReleaseProblem[]>>()

  async function check(archive: Uint8Array): Promise<ReleaseProblem[]> {
    const answer = await checks.run(archive)
    if (answer.ok) return JSON.parse(answer.said) as ReleaseProblem[]
    if (answer.why === 'too_much') {
      const message = `The check of this package was ended, because it took more than ${mostMs / 1000} seconds or too much memory. Make its largest files smaller, and let its steps hand on less.`
      return [{ file: '', code: 'takes_too_long', message }]
    }
    if (answer.why === 'no_room') {
      const message = 'This Runtime has too little memory for the check of this package, which may be right. Give the container of the Runtime more memory, or make the package smaller.'
      return [{ file: '', code: 'no_memory', message }]
    }
    return [{ file: '', code: 'not_checked', message: 'The check of this package has ended before it was done. Try it once more. When it happens again, this package needs more memory than this Runtime has.' }]
  }

  return (archive) => {
    const digest = sha256(archive)
    let problems = kept.get(digest)
    if (!problems) {
      problems = check(archive)
      kept.set(digest, problems)
      if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
      // the next time, the machine may have less to do
      const forget = () => kept.delete(digest)
      problems.then(([first]) => { if (first && NOT_DONE.has(first.code)) forget() }, forget)
    }
    return problems
  }
}

/** For the whole program, so that not too many are checked at the same time. */
export const problemsInArchive: ArchiveCheck = createArchiveCheck()

/** `agents/reader.yaml:3: There is no ...` */
export const sayProblem = ({ file, line, message }: ReleaseProblem): string => (file === '' ? message : `${file}${line === undefined ? '' : `:${line}`}: ${message}`)
