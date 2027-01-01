/** Which places of the made-up set a search found, and the numbers of a whole run. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CodeSearchKind } from '@nexgile/platform-client'
import { PLACES, type Place } from './places.ts'

export const PROGRAMS_DIR = join(import.meta.dir, 'programs')

export interface Found {
  /** In the list of findings. */
  id?: string
  kind: string
  path: string | null
  startLine: number | null
  endLine: number | null
  severity: string
  confidence: string
  title: string
  description: string | null
  steps: readonly string[]
}

export interface Result {
  search: CodeSearchKind
  program: string
  /** `completed`, or why the search did not come to its end. */
  status: string
  findings: readonly Found[]
  /** What the page said before the search began, and what it cost. */
  expectedUsd: number | null
  costUsd: number
  minutes: number
}

interface Spot { file: string; line: number }

/** The line at which `at` stands, counted from 1. */
function lineOf(program: string, file: string, at: string, root: string): number {
  const text = readFileSync(join(root, program, file), 'utf8')
  const lines = text.split(at).slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join(at).split('\n').length)
  if (lines.length !== 1) throw new Error(`${program}: ${JSON.stringify(at)} stands on ${lines.length} lines of ${file}`)
  return lines[0]!
}

/** Every line at which the place can be shown. */
export const spotsOf = (place: Place, root = PROGRAMS_DIR): Spot[] =>
  [{ file: place.file, at: place.at }, ...(place.or ?? [])].map(({ file, at }) => ({ file, line: lineOf(place.program, file, at, root) }))

/** Lines between a finding and the place at the most: an agent also points to the head of the function. */
const NEAR = 8

/** The lines of the way that a finding tells: every step begins with its file and line. */
const wayOf = (finding: Found): Spot[] =>
  finding.steps.flatMap((step) => {
    const [, file, line] = /^(\S+):(\d+)(?:\s|$)/.exec(step) ?? []
    return file ? [{ file, line: Number(line) }] : []
  })

/**
 * The place that a finding speaks of: of those of its own kind, the one nearest to its line or to a line of its way (a guessable code is found where it does
 * its damage, and the way begins where it is made); else the one of any kind that is nearest to its line. The same holds for the harmless places. Null: none
 * of the set, so a person reads it: it can be a mistake of the agent, or a weakness that the set does not know. A person also reads the words of the others
 * before a number is told to anybody.
 */
export function placeOf(program: string, finding: Found, places: readonly Place[] = PLACES, root = PROGRAMS_DIR): Place | null {
  if (finding.path === null || finding.startLine === null) return null
  const own = { file: finding.path, from: finding.startLine, to: finding.endLine ?? finding.startLine }
  const nearest = (isWanted: (place: Place) => boolean, lines: ReadonlyArray<typeof own>): Place | null =>
    places
      .filter((place) => place.program === program && isWanted(place))
      .flatMap((place) => spotsOf(place, root).flatMap((s) => lines.filter((l) => l.file === s.file).map((l) => ({ place, away: Math.max(l.from - s.line, s.line - l.to, 0) }))))
      .filter((c) => c.away <= NEAR)
      .sort((x, y) => x.away - y.away)[0]?.place ?? null
  const way = wayOf(finding).map(({ file, line }) => ({ file, from: line, to: line }))
  return nearest((place) => place.kind === finding.kind, [own, ...way]) ?? nearest(() => true, [own])
}

export interface Numbers {
  /** Programs whose search came to its end. */
  completed: number
  weak: number
  found: number
  harmless: number
  reported: number
  /** Findings at no place of the set. */
  elsewhere: number
  expectedUsd: number
  costUsd: number
  /** How far the costs are from what was said before, as a part of it, each program for itself; the largest. */
  farthest: number | null
}

/** A program whose search did not come to its end counts with what it found: its other weak places are not found. */
export function numbersOf(results: readonly Result[], places: readonly Place[] = PLACES, root = PROGRAMS_DIR): Numbers {
  const programs = new Set(results.map((r) => r.program))
  const met = results.flatMap((r) => r.findings.map((f) => placeOf(r.program, f, places, root)))
  const hit = new Set(met.filter((p) => p !== null).map((p) => p.id))
  const asked = places.filter((p) => programs.has(p.program))
  const differences = results.flatMap((r) => (r.expectedUsd ? [Math.abs(r.costUsd - r.expectedUsd) / r.expectedUsd] : []))
  return {
    completed: results.filter((r) => r.status === 'completed').length,
    weak: asked.filter((p) => p.isWeak).length,
    found: asked.filter((p) => p.isWeak && hit.has(p.id)).length,
    harmless: asked.filter((p) => !p.isWeak).length,
    reported: asked.filter((p) => !p.isWeak && hit.has(p.id)).length,
    elsewhere: met.filter((p) => p === null).length,
    expectedUsd: results.reduce((sum, r) => sum + (r.expectedUsd ?? 0), 0),
    costUsd: results.reduce((sum, r) => sum + r.costUsd, 0),
    farthest: differences.length > 0 ? Math.max(...differences) : null,
  }
}
