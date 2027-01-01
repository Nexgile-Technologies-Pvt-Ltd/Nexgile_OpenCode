/**
 * What becomes of a project that somebody puts in the app store (#1775): its files without who had approved its entries, what a page says about
 * it, and what keeps it out. A package with an error is no beginning for anybody, and a secret, the address of a system or the name of a
 * person has no place in what a whole organisation copies. Pure: it runs in a process of its own (`../reading`).
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { type KnownPerson, privatePlaces, type StoreSummary, summaryOf, withoutApprovals } from '@nexgile/agent-spec/app-store'
import { checkPackage, WAITS_FOR_A_PERSON } from '@nexgile/agent-spec/check'
import { bytesOfWords, readPackage, wordsOf } from '@nexgile/agent-spec/files'
import type { StudioStoreRefusal } from '@nexgile/platform-client'
import { STUDIO_STORE_LIMITS as L } from '@nexgile/platform-client/schemas/studio-store'
import type { Texts } from '../reading/tasks.ts'

export interface ShelveTask {
  files: Texts
  /** Everybody in the organisation. */
  people: KnownPerson[]
}
export type Shelved = { ok: true; files: Texts; summary: StoreSummary } | { ok: false; refusal: StudioStoreRefusal }

export function shelve({ files, people }: ShelveTask): Shelved {
  const bytes = withoutApprovals(new Map(files.map(([path, content]) => [path, bytesOfWords(content)])))
  // an entry that nobody approved yet is approved in the project of whoever begins with it
  const errors = checkPackage(bytes, { cedar, apps: ALL_FACTS, most: Infinity }).findings.filter(({ severity, code }) => severity === 'error' && !WAITS_FOR_A_PERSON.has(code))
  const read = readPackage(bytes)
  if (errors.length > 0 || !read.ok) {
    const places = errors.slice(0, L.places).map(({ file, line, message }) => ({ file, line: line ?? null, what: 'mistake' as const, text: message }))
    return { ok: false, refusal: { reason: 'mistakes', places, total: errors.length } }
  }
  const { places, rest } = privatePlaces(bytes, people)
  if (places.length > 0) return { ok: false, refusal: { reason: 'private', places: places.slice(0, L.places), total: places.length + rest } }
  return { ok: true, files: [...bytes].map(([path, content]): [string, string] => [path, wordsOf(content)]).sort(([a], [b]) => (a < b ? -1 : 1)), summary: summaryOf(read.package.model) }
}
