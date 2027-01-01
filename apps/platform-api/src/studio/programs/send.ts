/**
 * A build server sends the whole package of a project (OPN-1, docs/agents/build-server.md). It is checked first, and one with a mistake is not
 * kept. Then it is a version like every other one: `saveVersion` holds the locks, the limits and the record, and nobody's change is lost
 * without a word. Its tests begin in a connected Runtime, as if the person of the token had pressed the button.
 */
import type { OrgTx } from '@nexgile/db'
import { isNotePath } from '@nexgile/agent-spec/schema'
import type { StudioChangedSince, StudioPackageChecked, StudioPackageMistakes, StudioSend, StudioSent, StudioSentTests, StudioTestPlace } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { approvedHere } from '../ontology/catch-up.ts'
import { holdProject, knownVersion, openProject, saveVersion, type StudioActor } from '../projects/service.ts'
import { filesOf, sentVersionOf, setSentVersion, type ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { runTests } from '../releases/test-runs.ts'
import { lastRun, placesOf } from '../releases/test-runs-view.ts'
import { casesOfRelease } from '../tests/service.ts'
import { isOnlyDecided, withApprovals } from './approvals.ts'
import type { Received } from './receive.ts'

type Package = Extract<Received, { ok: true }>

/** The package in the archive. 400 with every mistake that somebody has to repair, each with its file and line. */
async function packageIn(archive: Uint8Array): Promise<Package> {
  const received = await packageReading().receive({ archive })
  if (received.ok) return received
  const { mistakes, total } = received
  const { file, line, message } = mistakes[0] ?? { file: '', message: 'More is wrong than the check can name.' }
  const place = file === '' ? '' : `${file}${line === undefined ? '' : `, line ${line}`}: `
  const details: StudioPackageMistakes = { reason: 'package', mistakes, total }
  throw new ApiError('validation_failed', `${total === 1 ? 'The package has a mistake' : `The package has ${total} mistakes. The first one`}: ${place}${message}`, { details })
}

export async function checkSent(tx: OrgTx, projectId: string, archive: Uint8Array): Promise<StudioPackageChecked> {
  await openProject(tx, projectId)
  const { files, check, left } = await packageIn(archive)
  return { files: files.length, check, left }
}

const wrongField = (field: 'runtime' | 'area', message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path: `body.${field}`, message }] })
const namesOf = (places: readonly StudioTestPlace[]): string => places.slice(0, 10).map(({ name, area }) => `"${name}", area "${area}"`).join('; ')

type Where = { place: StudioTestPlace } | { why: 'no_place' | 'several_places'; message: string }

/** Where the tests run: the place that the request names, or the only one that there is. */
function placeFor(places: readonly StudioTestPlace[], { runtime, area }: { runtime?: string | undefined; area?: string | undefined }): Where {
  const ofRuntime = places.filter(({ runtimeId, name }) => runtime === undefined || runtimeId === runtime || name === runtime)
  if (runtime !== undefined && ofRuntime.length === 0) throw wrongField('runtime', `No connected Runtime of this name or id runs tests. ${places.length === 0 ? 'There is none at all.' : `There are: ${namesOf(places)}.`}`)
  const fits = ofRuntime.filter((place) => area === undefined || place.area === area)
  if (area !== undefined && fits.length === 0) throw wrongField('area', `No connected Runtime has an area of this name for tests. ${ofRuntime.length === 0 ? 'There is none at all.' : `There are: ${namesOf(ofRuntime)}.`}`)
  if (fits.length === 1) return { place: fits[0]! }
  if (fits.length === 0) return { why: 'no_place', message: 'No connected Runtime takes tests. Connect one, or run the tests with nexgile-agents test --report and send the report.' }
  return { why: 'several_places', message: `The tests can run in more than one place: ${namesOf(fits)}. Name one of them with the fields "runtime" and "area".` }
}

async function begin(env: ReleaseEnv, tx: OrgTx, actor: StudioActor, projectId: string, version: number, hasTests: boolean, where: Where | null): Promise<StudioSentTests> {
  const not = (why: Extract<StudioSentTests, { state: 'not_started' }>['why'], message: string, run: Extract<StudioSentTests, { state: 'not_started' }>['run'] = null): StudioSentTests => ({ state: 'not_started', why, message, run })
  if (!where) return not('not_asked', 'The request said "tests=no".')
  // a run that ended without a report, or that somebody stopped, says nothing about this version
  const last = await lastRun(env, tx, projectId)
  if (last?.version === version && (last.state === 'waiting' || last.state === 'running' || last.state === 'done')) return { state: 'started', isNew: false, run: last }
  if (!hasTests && (await casesOfRelease(tx, await openProject(tx, projectId))).locked.length === 0) return not('no_tests', 'The package has no tests, and the project has neither locked cases nor other cases of test sets that run with a release.')
  if ('why' in where) return not(where.why, where.message)
  if (last && (last.state === 'waiting' || last.state === 'running')) {
    return not('others_run', `The tests of version ${last.version} run at the moment, and a project has one run at a time. Wait for them or stop them, then start those of version ${version}.`, last)
  }
  const { runtimeId, area } = where.place
  return { state: 'started', isNew: true, run: await runTests(env, tx, actor, projectId, { version, runtimeId, area }) }
}

/** The version that the package was made from. 409 when somebody changed something since the last package, and the request does not know of it. */
async function baseOf(tx: OrgTx, project: ProjectRow, said: string | undefined, hasNotes: boolean): Promise<number> {
  if (said === 'newest') return project.version
  if (said !== undefined) {
    const base = Number(said)
    if (base !== project.version) await knownVersion(tx, project.id, base)
    return base
  }
  const sent = await sentVersionOf(tx, project.id)
  // nothing is there that anybody could lose
  if (sent === project.version || project.fileCount === 0) return project.version
  // nor when people only approved something, or wrote on the pictures: both stay (`withApprovals`)
  if (sent !== null && (await isOnlyDecided(tx, project, sent, { hasNotes }))) return project.version
  const details: StudioChangedSince = { reason: 'changed_since', currentVersion: project.version, sentVersion: sent }
  const what = sent === null ? `Version ${project.version} did not come from a program` : `Somebody changed the project after version ${sent}, which a program sent last. The newest one is version ${project.version}`
  throw new ApiError('conflict', `${what}. Take what is in it into your package, and say so with the field "base": the number of the version from which the package was made, or "newest" to put it in the place of whatever is there.`, { details })
}

export async function sendPackage(env: ReleaseEnv, tx: OrgTx, actor: StudioActor, projectId: string, { base: said, message, tests, runtime, area }: z.output<typeof StudioSend>, archive: Uint8Array): Promise<StudioSent> {
  // the check comes before the lock: a large package takes seconds, and somebody else may want to save meanwhile
  await openProject(tx, projectId)
  const { files: sent, tests: cases, check, left } = await packageIn(archive)
  // a wrong name is told before anything is kept
  const where = tests === 'no' ? null : placeFor((await placesOf(env, tx)).filter(({ isThere }) => isThere), { runtime, area })

  const project = await holdProject(tx, projectId)
  // notes on the pictures are for people: a package without any does not take them away
  const hasNotes = sent.some(([path]) => isNotePath(path))
  const base = await baseOf(tx, project, said, hasNotes)
  const files = await withApprovals(tx, project, sent)
  const paths = new Set(files.map(([path]) => path))
  const deleted = (await filesOf(tx, projectId, base, { notes: hasNotes })).map(({ path }) => path).filter((path) => !paths.has(path))
  const { saved, version: { version }, joined } = await saveVersion(env, tx, actor, projectId, {
    base, message, named: message !== '', files: files.map(([path, content]) => ({ path, content })), deleted, areRead: true,
  })
  await setSentVersion(tx, projectId, joined === null && base === project.version ? version : null)
  const { approved, notApproved } = await approvedHere(tx, await openProject(tx, projectId))
  return { version, saved, joined, check, map: { approved: approved.length, notApproved: notApproved.length }, left, tests: await begin(env, tx, actor, projectId, version, cases > 0, where) }
}
