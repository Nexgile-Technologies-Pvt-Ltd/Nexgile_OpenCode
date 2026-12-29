/**
 * What a file holds that a person wants to take in, and what it would do to the project (FLW-8, docs/agents/package-as-file.md). Pure: it runs
 * beside the page (`reading-worker.ts`), because a large package takes seconds. Nothing of it is stored before the person has seen it.
 */
import type { AppCatalogue } from '@nexgile/agent-spec/apps'
import { takeIn, type NotTaken, type TakenPackage } from '@nexgile/agent-spec/as-file'
import { readBpmn, type BpmnRead } from '@nexgile/agent-spec/bpmn'
import { describeChanges, RISKS, shownValues, type Change } from '@nexgile/agent-spec/changes'
import type { Finding } from '@nexgile/agent-spec/check'
import { readDmn, type DmnRead } from '@nexgile/agent-spec/dmn'
import { lookAt, migratePackage, PackageMemory, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { noteLines } from '@nexgile/agent-spec/notes'
import type { CedarEngine } from '@nexgile/agent-spec/policy'
import { filePath, partOfPath, PART_NAMES, type PartName } from '@nexgile/agent-spec/schema'
import { STUDIO_COMPARISON_LIMITS, type StudioChange, type StudioComparison } from '@nexgile/platform-client'
import { answerFor } from '../code/checking'

export type Question =
  /** `timeZone`: where the person is, for the times of a drawing. `oneRow`: only decision tables in which one row decides. */
  | { do: 'open'; name: string; bytes: Uint8Array; timeZone: string; oneRow: boolean }
  /** The files of the project are those of the worker, and none for a new project. */
  | { do: 'judge'; after: PackageFiles }

export type Opened = TakenPackage | NotTaken | { ok: true; kind: 'bpmn'; found: BpmnRead } | { ok: true; kind: 'dmn'; found: DmnRead }

export interface PartCount {
  part: PartName
  count: number
}
export type TakenComparison = Pick<StudioComparison, 'changes' | 'total' | 'form' | 'unreadable' | 'notes'>
export interface Judged {
  findings: readonly Finding[]
  errors: number
  warnings: number
  /** What the files are, in the order of the package format. */
  parts: PartCount[]
  /** As the head of the package says it. */
  title: string | null
  /** The name of the package in the file, and in the project where it is another one. */
  name: string | null
  otherName: string | null
  added: string[]
  changed: string[]
  deleted: string[]
  /** Null: a new project, which has nothing before it. */
  comparison: TakenComparison | null
}
export type Answer = Opened | Judged

/** Mistakes that a page shows. `errors` and `warnings` count all of them. */
export const MOST_SHOWN = 200
/** Sentences of a comparison that stand in a dialog. The rest is counted, and the page of versions has all of them. */
export const MOST_CHANGES = 300

export function open(files: PackageFiles, { name, bytes, timeZone, oneRow }: Extract<Question, { do: 'open' }>): Opened {
  const taken = takeIn(name, bytes)
  if (!taken.ok || taken.kind === 'package') return taken
  if (taken.kind === 'dmn') return { ok: true, kind: 'dmn', found: readDmn(taken.bytes, { oneRow }) }
  const workflows = [...files.keys()].flatMap((path) => {
    const place = partOfPath(path)
    return place?.part === 'workflows' && place.id !== undefined ? [place.id] : []
  })
  return { ok: true, kind: 'bpmn', found: readBpmn(taken.bytes, { taken: new Set(workflows), timeZone }) }
}

const headOf = (files: PackageFiles): { name: string | null; title: string | null } => {
  const { name, title } = (lookAt(files, filePath('manifest'))?.value ?? {}) as { name?: unknown; title?: unknown }
  return { name: typeof name === 'string' ? name : null, title: typeof title === 'string' && title.trim() !== '' ? title.trim() : null }
}
const isSame = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let at = 0; at < a.length; at++) if (a[at] !== b[at]) return false
  return true
}

export function judge(before: PackageFiles, after: PackageFiles, { cedar, apps }: { cedar: CedarEngine | null; apps: AppCatalogue | null }): Judged {
  const memory = new PackageMemory()
  const raised = migratePackage(after)
  const read = readPackage(raised.ok ? raised.files : after, memory)
  const { findings, errors, warnings } = answerFor(read, cedar, apps, memory)
  const counts = new Map<PartName, number>()
  for (const path of after.keys()) {
    const part = partOfPath(path)?.part
    if (part) counts.set(part, (counts.get(part) ?? 0) + 1)
  }
  const [was, is] = [headOf(before), headOf(after)]
  const paths = [...after.keys()].sort()
  return {
    findings: findings.slice(0, MOST_SHOWN),
    errors,
    warnings,
    parts: PART_NAMES.flatMap((part) => (counts.has(part) ? [{ part, count: counts.get(part)! }] : [])),
    title: is.title,
    name: is.name,
    otherName: was.name !== null && is.name !== null && was.name !== is.name ? was.name : null,
    added: paths.filter((path) => !before.has(path)),
    changed: paths.filter((path) => before.has(path) && !isSame(before.get(path)!, after.get(path)!)),
    deleted: [...before.keys()].filter((path) => !after.has(path)).sort(),
    comparison: before.size === 0 ? null : comparisonOf(before, read, memory),
  }
}

function comparisonOf(before: PackageFiles, is: ReturnType<typeof readPackage>, memory: PackageMemory): TakenComparison {
  const raised = migratePackage(before)
  const { changes, total, form, unreadable } = describeChanges(readPackage(raised.ok ? raised.files : before, memory).package, is.package)
  const risk = ({ risk: one }: Change) => RISKS.indexOf(one)
  const first = changes.map((change, index) => ({ change, index })).sort((a, b) => risk(a.change) - risk(b.change) || a.index - b.index).slice(0, MOST_CHANGES)
  const notes = noteLines(before, is.package.files, { most: STUDIO_COMPARISON_LIMITS.notes, chars: STUDIO_COMPARISON_LIMITS.noteChars })
  return {
    total,
    form,
    unreadable,
    ...(notes.total > 0 && { notes }),
    // Nobody has made them yet, and the places are those of a file that is in no version
    changes: first.map(({ change: { path: _path, before: _before, after: _after, ...what }, change }): StudioChange => ({ ...what, ...shownValues(change, STUDIO_COMPARISON_LIMITS), line: {}, by: [], sure: true, touches: 0 }) as StudioChange),
  }
}
