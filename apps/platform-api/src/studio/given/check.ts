/**
 * What a program finds in a version that an organisation wants to give to the others (LIB-4): why it does not go out, and what the person at Nexgile who reads it next should look at. The files are
 * those of the organisation's own app store, so nobody's approval stands in them any more. Pure: it runs in a process of its own (`../reading`).
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { type KnownPerson, summaryOf, type StoreSummary } from '@nexgile/agent-spec/app-store'
import { checkPackage, WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { bytesOfWords, readPackage } from '@nexgile/agent-spec/files'
import { type Beside, lookForOthers } from '@nexgile/agent-spec/for-others'
import type { StudioGivenLicence, StudioGivenNote, StudioGivenRefusal, StudioGivenStop } from '@nexgile/platform-client'
import { STUDIO_GIVEN_LIMITS as L } from '@nexgile/platform-client/schemas/studio-given'
import type { Texts } from '../reading/tasks.ts'

export interface LookForOthersTask {
  files: Texts
  /** Everybody in the organisation. */
  people: KnownPerson[]
  licence: StudioGivenLicence
  beside: Beside
}
export type LookedForOthers = { ok: true; summary: StoreSummary; notes: StudioGivenNote[] } | { ok: false; refusal: StudioGivenRefusal }

const refusalOf = (stops: StudioGivenStop[], unnamed = 0): LookedForOthers => ({ ok: false, refusal: { reason: 'not_for_others', places: stops.slice(0, L.places), total: stops.length + unnamed } })

export function lookBeforeGiving({ files, people, licence, beside }: LookForOthersTask): LookedForOthers {
  const bytes = new Map(files.map(([path, content]) => [path, bytesOfWords(content)]))
  const findings = checkPackage(bytes, { cedar, apps: ALL_FACTS, most: Infinity }).findings.filter(({ code }) => !WAITS_FOR_A_PERSON.has(code))
  const mistakes = findings.filter(({ severity }) => severity === 'error').map(({ file, line, message }): StudioGivenStop => ({ code: 'mistake', file, line: line ?? null, text: message }))
  const read = readPackage(bytes)
  if (!read.ok) return refusalOf(mistakes)
  const { stops, notes, unnamed } = lookForOthers(bytes, read.package.model, people, licence, beside)
  if (mistakes.length + stops.length > 0) return refusalOf([...mistakes, ...stops], unnamed)
  const warnings = findings.filter(({ severity }) => severity === 'warning').map(({ file, line, message }): StudioGivenNote => ({ code: 'warning', file, line: line ?? null, text: message }))
  return { ok: true, summary: summaryOf(read.package.model), notes: [...warnings, ...notes].slice(0, L.places) }
}
