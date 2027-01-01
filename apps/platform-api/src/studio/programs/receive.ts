/**
 * A package that a program sends whole (OPN-1): what is in the archive, and what the check says about it. Pure: it runs in a process of its own
 * (`../reading`), because the archive comes from outside and a large package takes seconds.
 */
import { bytesOfWords, wordsOf } from '@nexgile/agent-spec/files'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { takeIn, type NotTaken } from '@nexgile/agent-spec/as-file'
import { checkPackage, WAITS_FOR_A_PERSON, type Finding } from '@nexgile/agent-spec/check'
import type { FileProblem } from '@nexgile/agent-spec/files'
import type { StudioFinding, StudioPackageCheck, StudioPackageLeft, StudioPackageMistakes } from '@nexgile/platform-client'
import { STUDIO_ASSISTANT_LIMITS } from '@nexgile/platform-client/schemas/studio-assistant'
import { STUDIO_PIPELINE_LIMITS as L } from '@nexgile/platform-client/schemas/studio-pipeline'
import type { Texts } from '../reading/tasks.ts'

export interface ReceiveTask {
  archive: Uint8Array
}
export type Received =
  /** `tests`: how many cases the package brings. */
  | { ok: true; files: Texts; tests: number; check: StudioPackageCheck; left: StudioPackageLeft }
  | { ok: false; mistakes: StudioPackageMistakes['mistakes']; total: number }

const HOW = 'Pack the folder with the file agent-package.yaml: tar -czf package.tar.gz -C <folder> .'

/** What is wrong with the archive itself, in one sentence, and what to do. */
function archiveSays(taken: Exclude<NotTaken, { why: 'files' }>): { code: string; message: string; fix: string } {
  switch (taken.why) {
    case 'no_package':
      return { code: 'no_package', message: 'There is no agent-package.yaml in this archive.', fix: HOW }
    case 'several':
      return { code: 'several_packages', message: `There is more than one package in this archive: ${taken.folders.slice(0, 5).join(', ')}.`, fix: 'Send each one to its own project.' }
    case 'empty':
      return { code: 'no_package', message: 'This archive is empty.', fix: HOW }
    case 'too_large':
    case 'too_much':
    case 'too_many':
      return { code: 'too_large', message: 'This archive has more in it than a package can have: 2,000 files, 1 MB for a file, 20 MB for all of them.', fix: 'Leave out what is no part of the package.' }
    case 'locked':
      return { code: 'no_archive', message: 'This archive needs a password.', fix: HOW }
    case 'damaged':
      return { code: 'no_archive', message: 'This archive cannot be read, or a part of it is missing.', fix: HOW }
    default:
      return { code: 'no_archive', message: 'This is no archive that can be read here. A package comes as .tar.gz, .tar or .zip.', fix: HOW }
  }
}

const cut = (text: string): string => (text.length > STUDIO_ASSISTANT_LIMITS.findingChars ? `${text.slice(0, STUDIO_ASSISTANT_LIMITS.findingChars - 1)}…` : text)
export const findingOf = ({ code, severity, file, line, path, message, fix }: Finding): StudioFinding => ({ code, severity, file: cut(file), ...(line !== undefined && { line }), path: path.slice(0, 100), message: cut(message), fix: cut(fix) })
const mistakeOf = ({ code, file, line, path, message }: FileProblem): StudioPackageMistakes['mistakes'][number] => ({ code, file: cut(file), ...(line !== undefined && { line }), path: path.slice(0, 100), message: cut(message), fix: '' })

/** An entry of the map that nobody approved yet is no mistake: a person approves it in Studio. */
export function isSound(files: Texts): boolean {
  const { findings, errors } = checkPackage(new Map(files.map(([path, content]) => [path, bytesOfWords(content)])), { cedar, apps: ALL_FACTS, most: Infinity })
  return errors === findings.filter(({ severity, code }) => severity === 'error' && WAITS_FOR_A_PERSON.has(code)).length
}

export function receive({ archive }: ReceiveTask): Received {
  const taken = takeIn('package', archive)
  if (!taken.ok) {
    if (taken.why === 'files') return { ok: false, mistakes: taken.problems.slice(0, L.findings).map(mistakeOf), total: taken.problems.length }
    return { ok: false, mistakes: [{ file: '', path: [], ...archiveSays(taken) }], total: 1 }
  }
  if (taken.kind !== 'package') return { ok: false, mistakes: [{ file: '', path: [], ...archiveSays({ ok: false, why: 'other', what: 'unknown' }) }], total: 1 }
  const { findings, errors, warnings } = checkPackage(taken.files, { cedar, apps: ALL_FACTS, most: Infinity })
  const all = findings.filter(({ severity }) => severity === 'error')
  // an entry of the map that nobody approved yet is no mistake of a program: a person approves it in Studio
  const mistakes = all.filter(({ code }) => !WAITS_FOR_A_PERSON.has(code))
  // more errors than the check keeps: nobody knows what the others are
  const total = mistakes.length + errors - all.length
  if (total > 0) return { ok: false, mistakes: mistakes.slice(0, L.findings).map((one) => { const { severity: _, ...rest } = findingOf(one); return rest }), total }
  const warned = findings.filter(({ severity }) => severity === 'warning')
  return {
    ok: true,
    files: [...taken.files].map(([path, bytes]): [string, string] => [path, wordsOf(bytes)]),
    tests: [...taken.files.keys()].filter((path) => path.startsWith('tests/')).length,
    check: { warnings, findings: warned.slice(0, L.findings).map(findingOf) },
    left: { total: taken.left.length + taken.hidden, files: taken.left.slice(0, L.left).map(({ path, why }) => ({ file: cut(path), why })) },
  }
}
