/**
 * An outside service for public code that an admin entered (SCN-7): it takes fingerprints in the format WFP and answers which open files are like them
 * (`POST <address>/scan/direct`, https://docs.scanoss.com; several products speak it, and one can run in the company's own network).
 *
 * What goes there: for each file a number in place of its name, the end of the name, its length, the MD5 of its new lines and hashes of 30 letters
 * each. No code, no name of a file, a repository, an organisation or a person. What comes back is data from outside: names and licences are shown as text
 * and cut to a length, and nothing in them decides beside the licence.
 */
import { z } from 'zod'
import type { CodeHit, OpenProject } from '@nexgile/shared/public-code/compare'
import { MIN_ALIKE, MIN_LINES } from '@nexgile/shared/public-code/compare'
import { safeFetch, type SafeFetchOptions } from '../../http/safe-fetch.ts'

/** The service reads up to 64 KB at a time. */
const PART_CHARS = 60_000
const PARTS_AT_ONCE = 4
const MAX_PARTS = 40
const ANSWER_BYTES = 10 * 1024 * 1024
/** A pull request does not wait longer for it. */
export const SERVICE_MS = 12_000

export type ServiceProblem = 'service_away' | 'service_refused'
export interface ServiceAnswer {
  hits: Array<CodeHit & { file: number }>
  /** What came may be less than all. */
  problem: ServiceProblem | null
}

const Text = z.string().catch('')
const Match = z.object({
  id: z.string(), lines: Text, oss_lines: Text, matched: Text, component: Text, vendor: Text, version: Text, url: Text, file: Text,
  licenses: z.array(z.object({ name: Text, source: Text })).catch([]),
})
const Answer = z.record(z.string(), z.array(z.unknown()))

const cut = (text: string, most: number): string => text.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, most)

/** `1-30,45-60`, or `all`. */
function ranges(text: string, last: number): Array<[number, number]> {
  if (text === 'all') return [[1, last]]
  return text.split(',').slice(0, 200).flatMap((part): Array<[number, number]> => {
    const m = /^(\d{1,9})(?:-(\d{1,9}))?$/.exec(part.trim())
    return m ? [[Number(m[1]), Number(m[2] ?? m[1])]] : []
  })
}
/** What the project says of itself counts more than what stands in the head of one file. */
function licenceOf(licences: ReadonlyArray<{ name: string; source: string }>): string {
  const said = licences.filter((l) => l.name && l.source === 'component_declared')
  const names = [...new Set((said.length ? said : licences.filter((l) => l.name)).map((l) => cut(l.name, 100)))]
  return names.slice(0, 5).join(' AND ') || 'unknown'
}

/** The matches of one answer. `lastLine`: up to where a file of ours was asked about. */
export function readAnswer(json: unknown, lastLine: (file: number) => number): ServiceAnswer['hits'] {
  const answer = Answer.safeParse(json)
  if (!answer.success) throw new Error('odd answer')
  return Object.entries(answer.data).flatMap(([name, matches]) => {
    const file = Number(/^(\d{1,9})(?:\.|$)/.exec(name)?.[1] ?? Number.NaN)
    const best = matches.map((m) => Match.safeParse(m)).find((m) => m.success)?.data
    if (!Number.isInteger(file) || !best || (best.id !== 'snippet' && best.id !== 'file')) return []
    const theirs = ranges(best.oss_lines, lastLine(file))
    const project: OpenProject = { name: cut(best.component, 300) || 'unknown', version: cut(best.version, 200), from: 'service', licence: licenceOf(best.licenses), url: /^https?:\/\//i.test(best.url) ? cut(best.url, 2_048) : '' }
    const alike = best.id === 'file' ? 100 : Math.min(100, Math.max(1, Math.round(Number.parseFloat(best.matched)) || MIN_ALIKE))
    return ranges(best.id === 'file' ? 'all' : best.lines, lastLine(file)).map(([from, to]) => [from, Math.min(to, lastLine(file))] as const).flatMap(([from, to], i) =>
      to - from + 1 < MIN_LINES ? [] : [{ file, from, to, alike, project, path: cut(best.file, 4_096), theirFrom: theirs[i]?.[0] ?? 0, theirTo: theirs[i]?.[1] ?? 0, also: [] }])
  })
}

/** The files of a WFP in parts that the service takes; one file is never cut in two. */
function partsOf(wfp: string): string[] {
  const parts: string[] = []
  for (const file of wfp.split(/^(?=file=)/m)) {
    if (!file) continue
    if (parts.length && parts.at(-1)!.length + file.length <= PART_CHARS) parts[parts.length - 1] += file
    else parts.push(file)
  }
  return parts
}

export async function askService(rules: Omit<SafeFetchOptions, 'headers' | 'method' | 'body' | 'out'>, service: { address: string; key: string | null }, wfp: string, lastLine: (file: number) => number): Promise<ServiceAnswer> {
  const url = new URL(service.address)
  url.pathname = `${url.pathname.replace(/\/(?:scan\/direct\/?)?$/, '')}/scan/direct`
  const until = AbortSignal.timeout(SERVICE_MS)
  const parts = partsOf(wfp)
  let problem: ServiceProblem | null = parts.length > MAX_PARTS ? 'service_away' : null
  const hits: ServiceAnswer['hits'] = []
  const waiting = parts.slice(0, MAX_PARTS)
  const work = async (): Promise<void> => {
    for (let part = waiting.shift(); part !== undefined; part = waiting.shift()) {
      const edge = `nexgile-${crypto.randomUUID()}`
      try {
        const answer = await safeFetch(url.href, {
          out: 'public_code',
          ...rules, method: 'POST', maxBytes: ANSWER_BYTES, timeoutMs: SERVICE_MS, signal: until, sensitiveHeaders: ['x-api-key', 'x-session'],
          headers: { accept: 'application/json', 'user-agent': 'code-check', 'content-type': `multipart/form-data; boundary=${edge}`, ...(service.key ? { 'x-api-key': service.key, 'x-session': service.key } : {}) },
          body: `--${edge}\r\nContent-Disposition: form-data; name="format"\r\n\r\nplain\r\n--${edge}\r\nContent-Disposition: form-data; name="file"; filename="code.wfp"\r\nContent-Type: text/plain\r\n\r\n${part}\r\n--${edge}--\r\n`,
        })
        if (answer.status !== 200) {
          problem = answer.status === 401 || answer.status === 403 || answer.status === 404 ? 'service_refused' : 'service_away'
          return
        }
        hits.push(...readAnswer(answer.json(), lastLine))
      } catch {
        problem = 'service_away'
        return
      }
    }
  }
  await Promise.all(Array.from({ length: PARTS_AT_ONCE }, work))
  return { hits, problem }
}
