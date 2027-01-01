/**
 * One check (SCN-7): the fingerprints of the new lines of a branch are compared with the set and, where an admin entered one, by the outside service. The organisation's
 * rules say what each hit means, and the record is written before the runner has its answer.
 *
 * Nobody compared is never "nothing found": without a set and without a service the state is `not_checked`, and `partly` when one of two gave no answer or
 * there was more code than one question takes.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { PublicCodeHit, PublicCodeState, PublicCodeWhy } from '@nexgile/platform-client'
import type { RunnerPublicCodeCheck, RunnerPublicCodeCheckRequest } from '@nexgile/platform-client/internal'
import { type CodeHit, compare, type OpenProject } from '@nexgile/shared/public-code/compare'
import type { Prints } from '@nexgile/shared/public-code/fingerprints'
import { byKind, licenceKind } from '@nexgile/shared/public-code/licences'
import { ApiError } from '../../http/errors.ts'
import type { PublicCodeEnv } from './env.ts'
import { askService } from './outside.ts'
import { keyOf, putCheck, putServiceProblem, readSettings, repositoryIn, type SettingsRow } from './store.ts'

const MAX_HITS = 100

type Found = CodeHit & { file: number; foundBy: 'set' | 'service' }

/** Four numbers for each fingerprint, as the runner sends them. A list that is out of order is no file's. */
export function readPrints(flat: readonly number[], tokens: number): Prints {
  const count = flat.length / 4
  const p: Prints = { hash: new Float64Array(count), from: new Uint32Array(count), to: new Uint32Array(count), token: new Uint32Array(count), tokens }
  for (let i = 0; i < count; i++) {
    const [hash, from, to, token] = flat.slice(i * 4, i * 4 + 4) as [number, number, number, number]
    if (!Number.isSafeInteger(hash) || from < 1 || to < from || !Number.isSafeInteger(to) || !Number.isSafeInteger(token) || (i > 0 && token <= p.token[i - 1]!)) {
      throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.files', message: 'has fingerprints that are not in the order of the file' }] })
    }
    p.hash[i] = hash; p.from[i] = from; p.to[i] = to; p.token[i] = token
  }
  return p
}

/** Both named the same lines: one entry, under the licence that asks for least, with the other project beside it. */
function together(ours: Found[], theirs: Found[]): Found[] {
  const out = [...ours]
  for (const t of theirs) {
    const at = out.findIndex((o) => o.file === t.file && Math.min(o.to, t.to) - Math.max(o.from, t.from) + 1 > (Math.min(o.to - o.from, t.to - t.from) + 1) / 2)
    const o = out[at]
    if (!o) { out.push(t); continue }
    if (o.project.name.toLowerCase() === t.project.name.toLowerCase()) continue
    const [first, second] = byKind(t.project.licence, o.project.licence) < 0 ? [t, o] : [o, t]
    out[at] = { ...first, also: [...first.also, { project: second.project, path: second.path }, ...second.also].slice(0, 5) }
  }
  return out
}

const projectJson = (p: OpenProject) => ({ name: p.name, version: p.version, licence: p.licence, url: p.url || null })

export function judged(found: readonly Found[], paths: readonly string[], settings: Pick<SettingsRow, 'rules' | 'allowed'>): PublicCodeHit[] {
  const allowed = new Set(settings.allowed.map((name) => name.toLowerCase()))
  return found.map((h) => {
    const kind = licenceKind(h.project.licence)
    const isAllowed = [h.project, ...h.also.map((a) => a.project)].some((p) => allowed.has(p.name.toLowerCase()))
    return {
      path: paths[h.file]!, from: h.from, to: h.to, alike: h.alike, project: projectJson(h.project), theirPath: h.path, theirFrom: h.theirFrom, theirTo: h.theirTo,
      also: h.also.map((a) => projectJson(a.project)), kind, action: isAllowed ? 'nothing' as const : settings.rules[kind], isAllowed, foundBy: h.foundBy, lines: [],
    }
  })
}

/** The last line of each file that has a fingerprint: what a service says of lines after it is said of no line that it was asked about. */
export const lastLinesOf = (wfp: string): Map<number, number> => new Map(wfp.split(/^file=/m).flatMap((file) => {
  const n = /^[0-9a-f]+,\d+,(\d+)\./.exec(file)?.[1]
  return n === undefined ? [] : [[Number(n), Number(/\n(\d+)=[0-9a-f,]+\s*$/.exec(file)?.[1] ?? 0)]]
}))

const OUTCOMES = { rewrite: 'rewrite', note: 'noted' } as const
export function outcomeOf(hits: readonly PublicCodeHit[], state: PublicCodeState, waitsForCheck: boolean): RunnerPublicCodeCheck['outcome'] {
  if (hits.some((h) => h.action === 'rewrite')) return OUTCOMES.rewrite
  if (state !== 'checked' && waitsForCheck) return 'held'
  return state !== 'checked' || hits.some((h) => h.action === 'note') ? OUTCOMES.note : 'free'
}

const OFF: RunnerPublicCodeCheck = { checkId: null, state: 'not_checked', outcome: 'free', hits: [] }

export async function checkCode(env: PublicCodeEnv, who: { orgId: string; workspaceId: string }, body: Required<RunnerPublicCodeCheckRequest>): Promise<RunnerPublicCodeCheck> {
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => env.db.withOrg(who.orgId, work, { name })
  if (!env.enabled(who.orgId)) return OFF
  const { settings, repository, key } = await inOrg('publicCode.runner_settings', async (tx) => {
    const s = await readSettings(tx)
    return { settings: s, repository: await repositoryIn(tx, who.workspaceId, body.repositoryId), key: s.isOn && s.hasKey ? await keyOf(tx, env.decryptForOrg) : null }
  })
  if (!repository) throw new ApiError('not_found', 'The repository is not in this workspace.')
  if (!settings.isOn) return OFF

  const paths = body.files.map((f) => f.path)
  const prints = body.files.map((f) => readPrints(f.prints, f.tokens))
  const { set, about, problem } = await env.sets.now()
  const whys = new Set<PublicCodeWhy>()
  const ours: Found[] = []
  if (set) {
    for (const [file, p] of prints.entries()) {
      ours.push(...compare(p, set).map((h) => ({ ...h, file, foundBy: 'set' as const })))
      // a large pull request does not keep the others of this process waiting
      if (file % 20 === 19) await Bun.sleep(0)
    }
  } else whys.add(problem)

  const { serviceAddress } = settings
  let theirs: Found[] = []
  let answered = false
  if (serviceAddress !== null) {
    const lastLines = lastLinesOf(body.wfp ?? '')
    const answer = body.wfp === null ? { hits: [], problem: 'service_away' as const } : body.wfp === '' ? { hits: [], problem: null } : await askService(env.fetchRules, { address: serviceAddress, key }, body.wfp, (file) => lastLines.get(file) ?? 0)
    theirs = answer.hits.flatMap((h) => (paths[h.file] === undefined ? [] : [{ ...h, foundBy: 'service' as const }]))
    if (answer.problem) whys.add(answer.problem)
    answered = answer.problem === null || theirs.length > 0
  }
  if (body.leftOut) whys.add('too_large')
  // without our own set the service is all there is, and the other way round: what is missing then is a part
  const state: PublicCodeState = !set && !answered ? 'not_checked' : whys.size > (set || serviceAddress === null ? 0 : 1) || (!set && serviceAddress !== null && whys.size > 1) ? 'partly' : whys.has('too_large') ? 'partly' : 'checked'
  const all = judged(together(ours, theirs), paths, settings).sort((a, b) => a.path.localeCompare(b.path, 'en') || a.from - b.from)
  // what the rules want to have written anew is never the part that is cut off
  const hits = all.length <= MAX_HITS ? all : [...all.filter((h) => h.action === 'rewrite'), ...all.filter((h) => h.action !== 'rewrite')].slice(0, MAX_HITS)
  const outcome = outcomeOf(hits, state, settings.waitsForCheck)
  const contentKey = createHash('sha256').update(JSON.stringify([body.files.map((f) => [f.path, f.prints]), settings.version, about?.sha256 ?? null, serviceAddress])).digest('hex')

  const checkId = await inOrg('publicCode.keep', async (tx) => {
    if (serviceAddress !== null) await putServiceProblem(tx, serviceAddress, whys.has('service_refused') ? 'service_refused' : whys.has('service_away') ? 'service_away' : null)
    return putCheck(tx, {
      id: Bun.randomUUIDv7(), repositoryId: repository.id, workspaceId: who.workspaceId, branch: body.branch, commit: body.commit, pullRequest: body.pullRequest, contentKey, state, whys: [...whys], outcome, hits,
      lines: body.files.reduce((sum, f) => sum + f.lines, 0), files: body.files.length, setMade: about?.made ?? null, service: serviceAddress === null ? null : new URL(serviceAddress).host,
    }, new Date(env.now()))
  })
  env.metrics.checks.inc({ state, outcome })
  return { checkId, state, outcome, hits: hits.map((h) => ({ path: h.path, from: h.from, to: h.to, alike: h.alike, project: h.project, theirPath: h.theirPath, also: h.also, action: h.action })) }
}
