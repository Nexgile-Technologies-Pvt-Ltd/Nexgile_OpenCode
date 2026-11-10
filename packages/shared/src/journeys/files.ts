/**
 * Which files are saved journeys (BRW-09): Playwright tests in an `e2e` folder, the files
 * `run_journeys` reruns and Record test writes.
 *
 * A journey is named the way its runner finds it: `*.spec.ts` / `*.test.ts` (and their JavaScript
 * forms) for Playwright Test. Python is recognised so the result can say it is not rerun yet.
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export type JourneyLanguage = 'typescript' | 'javascript' | 'python'

/** A path with a folder named `e2e` in it (`e2e/…`, `tests/e2e/…`, `apps/web/e2e/…`). */
const E2E_FOLDER = /(^|\/)e2e\//

const BY_LANGUAGE: ReadonlyArray<[JourneyLanguage, RegExp]> = [
  ['typescript', /\.(spec|test)\.(ts|tsx|mts|cts)$/i],
  ['javascript', /\.(spec|test)\.(js|jsx|mjs|cjs)$/i],
  ['python', /(^|\/)(test_[^/]*|[^/]*_test)\.py$/i],
]

/**
 * The characters a journey's path may have. A path goes into a command line and a generated
 * config, so anything a shell or a `RegExp` reads as syntax is refused rather than escaped.
 */
const SAFE_PATH = /^[A-Za-z0-9 ._@+/-]+$/

/** The folders a project keeps its journeys in, in the order they are looked for. */
export const JOURNEY_FOLDERS = ['e2e', 'tests/e2e', 'test/e2e'] as const

/** The language a journey file is written in, or undefined when it is not a journey file. */
export function journeyLanguage(relativePath: string): JourneyLanguage | undefined {
  if (!E2E_FOLDER.test(relativePath)) return undefined
  return BY_LANGUAGE.find(([, pattern]) => pattern.test(relativePath))?.[0]
}

/** `file` relative to the folder, with `/`; undefined when it is outside it. */
export function toJourneyPath(cwd: string, file: string): string | undefined {
  const absolute = resolve(cwd, file)
  const rel = relative(cwd, absolute)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return undefined
  return rel.split(sep).join('/')
}

/** The project's journey folder: the first of `JOURNEY_FOLDERS` that exists, else `e2e`. */
export function journeyFolder(cwd: string): string {
  for (const folder of JOURNEY_FOLDERS) {
    try {
      if (statSync(join(cwd, folder)).isDirectory()) return join(cwd, folder)
    } catch {
      // not there
    }
  }
  return join(cwd, 'e2e')
}

export type JourneyFilesCheck = { ok: true; language: JourneyLanguage; files: string[] } | { ok: false; message: string }

/**
 * The files of one `run_journeys` call, checked: inside the folder (after links are followed),
 * journey files, existing, and all run by one runner. Duplicates are dropped; the order is kept.
 */
export function checkJourneyFiles(cwd: string, files: readonly string[]): JourneyFilesCheck {
  const checked: string[] = []
  let language: JourneyLanguage | undefined
  let realRoot: string
  try {
    realRoot = realpathSync(cwd)
  } catch {
    realRoot = resolve(cwd)
  }

  for (const file of files) {
    const rel = toJourneyPath(cwd, file)
    if (!rel) return { ok: false, message: `${file} is outside the chat's folder. Journeys are saved in its e2e folder.` }
    if (!SAFE_PATH.test(rel)) {
      return { ok: false, message: `${rel} has characters a journey's path may not have. Use letters, digits, spaces, ".", "_", "-", "@", "+" and "/".` }
    }
    const fileLanguage = journeyLanguage(rel)
    if (!fileLanguage) {
      return { ok: false, message: `${rel} is not a saved journey. A journey is a Playwright test in an e2e folder: e2e/<name>.spec.ts (TypeScript) or e2e/<name>.spec.js (JavaScript).` }
    }
    const absolute = resolve(cwd, rel)
    if (!existsSync(absolute)) return { ok: false, message: `${rel} does not exist. Save the journey first, then rerun it.` }
    let real: string
    try {
      real = realpathSync(absolute)
    } catch {
      return { ok: false, message: `${rel} could not be read.` }
    }
    const fromRoot = relative(realRoot, real)
    if (!fromRoot || fromRoot.startsWith('..') || isAbsolute(fromRoot)) return { ok: false, message: `${rel} links outside the chat's folder.` }
    if (!statSync(real).isFile()) return { ok: false, message: `${rel} is not a file.` }
    if (fileLanguage === 'python') {
      return { ok: false, message: `${rel} is a Python journey. run_journeys reruns Playwright Test journeys (TypeScript and JavaScript) only; run pytest yourself for this one.` }
    }
    if (language && fileLanguage !== language) language = 'typescript'
    else language ??= fileLanguage
    if (!checked.includes(rel)) checked.push(rel)
  }

  if (!language || checked.length === 0) return { ok: false, message: 'Name at least one saved journey file.' }
  return { ok: true, language, files: checked }
}
