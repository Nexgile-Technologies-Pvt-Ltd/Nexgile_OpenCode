/**
 * How "Write it for me" goes on (MCH-4, docs/cloud/environments.md):
 *
 *   writing ──▶ building ──▶ opening ──▶ proposed        (a person merges the pull request; then the environment is there)
 *      ▲            │
 *      └────────────┘   the build failed: the model hears why and writes again, `tries` builds in all
 *
 * - One worker has a proposal at a time (`claimProposal`), and what a step found counts only while it still has it. Nothing is kept in a process: one that
 *   is killed in the middle loses its claim after `HELD_MS`, and the next look does the step again. A question that was asked by then is paid twice.
 * - The tries are builds of a hidden environment, on the machines and with the rules of every build (advance.ts). They leave no copy, and nothing starts from them.
 * - The model has no tool. What it answers is read as a description (question.ts), and only then tried.
 * - Every end is one row in the audit log and one message to the person who asked. Logs carry ids, numbers, states and codes: never a text of the repository,
 *   of the model or of a build.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { ENVIRONMENT_PROPOSAL_LIMITS as LIMITS, environmentName, type EnvironmentBuildFailure, type EnvironmentProposalFailure } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { orgSuspended } from '../../authz/halted.ts'
import { peopleWho } from '../../authz/own-roles.ts'
import { ApiError } from '../../http/errors.ts'
import { RESOURCE_CLASSES } from '../../modules/runners/provider.ts'
import { isKeptFrom, type ModelAnswer, ModelRefused, type WikiModel } from '../../wiki/model.ts'
import { connected, SourceError } from '../../wiki/source.ts'
import { repositoryById, type RepositoryRow } from '../../wiki/store.ts'
import { startBuild } from '../due.ts'
import { ENVIRONMENTS_ACTOR } from '../env.ts'
import { createEnvironment } from '../service.ts'
import { ClaimLostError, putRepositories, readBuildOfNumber, readEnvironmentRow, readLog, type BuildRow } from '../store.ts'
import type { ProposalsEnv } from './env.ts'
import { openPullRequest } from './pull-request.ts'
import { againBecause, firstQuestion, nextQuestion, readAnswer, type FailedTry, type Proposed, type Question, type WhatIsKnown } from './question.ts'
import { readRepository } from './read.ts'
import { claimProposal, insertTrialEnvironment, keepProposal, saveProposal, type ProposalChanges, type ProposalPlace, type ProposalRow, type StoredTry } from './store.ts'

export const PROPOSE_JOB = 'environments.propose'
/** A step without a sign of life for so long is over: another worker does it again. */
export const HELD_MS = 60_000
const KEEP_EVERY_MS = 15_000
/** The end of a build says so itself (`lookAtTrial`); this look is for the case that it did not. */
const LOOK_AT_BUILD_MS = 60_000
/** After an answer that did not come: how long until the next question. */
const WAITS_MS = [15_000, 60_000, 180_000, 600_000, 1_200_000] as const
const ANSWER_TOKENS = 6_000
/** An address on the internet did not answer: the same text is tried once more after this pause, and the model is asked only when that is no better. */
const SAME_AGAIN_MS = 30_000
const SAME_AGAIN = 'The same text once more, because an address on the internet did not answer.'
/** Lines of the log that the model may see, before they are cut to its limit. */
const LOG_LINES = 1_200
const MINUTE = 60_000
const DAY = 86_400_000
/** An open pull request is looked at after every push to the default branch, and now and then, for so long. */
const FOLLOWED_DAYS = 60

/** Builds that another text can help. The others fail whatever the description says. */
const FIXABLE: ReadonlySet<EnvironmentBuildFailure> = new Set([
  'description', 'needs_admin', 'secret_missing', 'secret_too_short', 'step_failed', 'step_timeout', 'check_failed', 'check_timeout', 'build_timeout', 'network', 'disk_full', 'secret_on_disk',
])

const later = (at: Date, ms: number): Date => new Date(at.getTime() + ms)

interface Held {
  env: ProposalsEnv
  orgId: string
  proposal: ProposalRow
  claim: string
  signal: AbortSignal
}

/** Whether the next step can be done at once. */
type Next = boolean

const inOrg = <T>({ env, orgId }: Pick<Held, 'env' | 'orgId'>, work: (tx: OrgTx, at: Date) => Promise<T>): Promise<T> => env.db.withOrg(orgId, (tx) => work(tx, new Date(env.now())), { name: 'environments.propose' })

/** Takes a proposal as far as it goes now. */
export async function workOnProposal(env: ProposalsEnv, orgId: string, proposalId: string, signal: AbortSignal): Promise<void> {
  // every try has a few steps; more than all of them in a row is a mistake
  for (let i = 0; i < 4 * LIMITS.tries && !signal.aborted; i++) {
    const taken = await inOrg({ env, orgId }, (tx, at) => claimProposal(tx, proposalId, at, HELD_MS))
    if (!taken) return
    const stop = new AbortController()
    const timer = setInterval(() => {
      inOrg({ env, orgId }, (tx, at) => keepProposal(tx, proposalId, taken.claim, later(at, HELD_MS))).then((goesOn) => {
        if (!goesOn) stop.abort()
      }, () => undefined)
    }, KEEP_EVERY_MS)
    const held: Held = { env, orgId, proposal: taken.proposal, claim: taken.claim, signal: AbortSignal.any([signal, stop.signal]) }
    let next: Next
    try {
      next = await stepOf(held)
    } catch (error) {
      if (error instanceof ClaimLostError) return
      if (signal.aborted) return void (await inOrg(held, (tx, at) => saveProposal(tx, held.proposal, held.claim, {}, at)).catch(() => undefined))
      next = await failedStep(held, error)
    } finally {
      clearInterval(timer)
    }
    if (!next) return
  }
}

async function stepOf(held: Held): Promise<Next> {
  const { env, orgId, proposal: p } = held
  if (p.state === 'proposed') return lookAtPullRequest(held)
  if (!p.isActive) return inOrg(held, async (tx) => (await saveProposal(tx, p, held.claim, {}, null), false))
  if (p.stopAskedAt || !env.machines || !env.flagOn(orgId) || (await inOrg(held, orgSuspended))) return inOrg(held, (tx, at) => stopped(held, tx, at))
  if (p.state === 'writing') return write(held)
  if (p.state === 'building') return inOrg(held, (tx, at) => heard(held, tx, at))
  return open(held)
}

/** A step that broke off: the same again a little later, or its end when it was the last time. */
async function failedStep(held: Held, error: unknown): Promise<Next> {
  const { env, orgId, proposal: p, signal } = held
  if (signal.aborted) {
    // somebody asked for the end while the model was writing: the next look ends it
    await inOrg(held, (tx, at) => saveProposal(tx, p, held.claim, error instanceof ModelRefused ? { usd: p.usd + error.usd } : {}, at))
    return true
  }
  const refused = error instanceof ModelRefused ? error : null
  const source = error instanceof SourceError ? error : null
  const why = refused ? (refused.isOnlyThought ? 'thought' : refused.problem) : source ? source.problem : 'failed'
  env.logger.warn('A step of a proposal for an environment did not go well', {
    event: 'environment_proposal_step_failed', org_id: orgId, proposal_id: p.id, state: p.state, reason: why, ...(refused || source ? {} : { error_message: error instanceof Error ? error.message.slice(0, 500) : 'error' }),
  })
  const usd = p.usd + (refused?.usd ?? 0)
  const isPassing = refused ? refused.isPassing : source ? source.problem === 'host' : true
  const wait = WAITS_MS[p.waits]
  if (isPassing && wait !== undefined && p.state !== 'proposed') {
    return inOrg(held, async (tx, at) => {
      const known = refused?.againAt?.getTime() ?? source?.retryAt ?? 0
      await saveProposal(tx, p, held.claim, { waits: p.waits + 1, usd }, new Date(Math.min(at.getTime() + 60 * MINUTE, Math.max(at.getTime() + wait, known))))
      return false
    })
  }
  if (p.state === 'proposed') return inOrg(held, async (tx, at) => (await saveProposal(tx, p, held.claim, {}, later(at, 6 * 60 * MINUTE)), false))
  const code: EnvironmentProposalFailure = refused ? (refused.problem === 'budget' ? 'budget' : refused.problem === 'no_model' ? 'no_model' : 'model') : source ? (p.state === 'opening' ? 'pull_request' : 'repository') : 'internal'
  return inOrg(held, (tx, at) => failed(held, tx, at, code, SAYS[why] ?? SAYS.failed!, { usd }))
}

/** In words, for the person who asked: what was wrong with the model or with the Git host. */
const SAYS: Readonly<Record<string, string>> = {
  credentials: 'The provider refused the key of the AI connection.',
  balance: 'The account at the AI provider has no credit left.',
  busy: 'The AI provider did not answer, again and again.',
  model: 'The AI provider does not know the model of the connection.',
  answer: 'The AI provider did not answer the question.',
  thought: 'The model thought for so long that there was no room left for its answer. Try again, or let the organisation use a model that answers sooner.',
  budget: 'A budget for AI is used up.',
  host: 'The Git host did not answer, again and again.',
  host_access: 'The Git host does not let Nexgile do this with the repository.',
  no_branch: 'The repository has no default branch, so there is nothing to read.',
  plain_server: 'This Git server has no way to read single files and to open pull requests.',
  failed: 'Something went wrong here. Nothing of it is your fault: try again later.',
}

// ---- writing: read the repository, ask the model ----

async function write(held: Held): Promise<Next> {
  const { env, orgId, proposal: p } = held
  const { repository, offer, last } = await inOrg(held, async (tx) => ({ repository: await repositoryById(tx, p.repositoryId), offer: await env.offerOf(tx), last: await lastTry(tx, p) }))
  if (!repository) return inOrg(held, (tx, at) => failed(held, tx, at, 'repository', 'The repository is not connected any more.'))
  const tried = p.tries.at(-1)
  if (tried?.failure === 'network' && p.tries.at(-2)?.text !== tried.text) {
    return settle(held, repository, { text: tried.text, reasons: p.reasons, hosts: [] }, false, null, { waits: 0 }, SAME_AGAIN)
  }
  const model = await env.models.of(orgId, null, { userId: p.askedBy, repositoryIds: [p.repositoryId] })
  if (!model) return inOrg(held, (tx, at) => failed(held, tx, at, 'no_model', 'The organisation has no AI connection that this service can ask.'))
  const at = connected(env.sources, orgId, repository)
  // Twenty minutes of builds for a pull request that cannot be opened help nobody
  if (p.tries.length === 0) await connected({ ...env.sources, host: env.writeHost }, orgId, repository).host.assertCanWrite?.(at.ref)
  const all = await readRepository(env.sources, at, p.folder)
  // CTL-13: a file that a rule for messages names is none for a model
  const read = { ...all, files: all.files.filter((file) => !isKeptFrom(model, file.path)) }
  if (read.isEmpty) return inOrg(held, (tx, now) => failed(held, tx, now, 'nothing', 'The repository has no files.', { commitSha: read.commit }))
  const size = RESOURCE_CLASSES[p.resourceClass]
  const known: WhatIsKnown = {
    repository: repository.fullName, folder: p.folder, files: read.files, paths: read.paths, hosts: offer.hosts, hasPackages: offer.hasPackages, hasDatabases: offer.hasDatabases, secrets: offer.secrets,
    machine: `${size.cpus} processors and ${Math.round(size.memoryMiB / 1024)} GB of memory`,
  }
  const tries = failedTries(p.tries, last)
  let question = tries.length > 0 ? nextQuestion(known, tries) : firstQuestion(known)
  let asked: ProposalChanges = { model: model.name, commitSha: read.commit }
  // An answer that cannot be used is said back, in the same step: it costs no machine
  for (let left = LIMITS.questions - p.questions; ; left--) {
    const so = { ...p, ...asked }
    if (left <= 0) return inOrg(held, (tx, now) => failed(held, tx, now, tried ? 'tries' : 'answer', tried ? `The model found no other way. The last try said: ${tried.message ?? 'The build failed.'}` : 'The answers of the model could not be used.', asked))
    if (so.usd + model.mostUsd(question, ANSWER_TOKENS) > LIMITS.usd) return inOrg(held, (tx, now) => failed(held, tx, now, 'cost', `The next question could cost more than the US$${LIMITS.usd} that one proposal may cost.`, asked))
    const answer = await ask(held, model, question, so)
    asked = { ...asked, waits: 0, questions: so.questions + 1, usd: so.usd + answer.usd, tokensIn: so.tokensIn + answer.tokensIn, tokensOut: so.tokensOut + answer.tokensOut }
    const said = readAnswer(answer.text, known, read.others, (secret) => read.files.some((file) => file.text.includes(secret)))
    const why = !said.ok ? said.why : said.proposed.text === p.tries.at(-1)?.text ? 'It is the same file as the one that failed.' : null
    if (said.ok && !why) return settle(held, repository, said.proposed, said.isNothing, read.before, asked)
    env.logger.info('An answer for an environment could not be used', { event: 'environment_proposal_answer_refused', org_id: orgId, proposal_id: p.id, questions: asked.questions, cut: answer.isCut })
    question = againBecause(tries.length > 0 ? nextQuestion(known, tries) : firstQuestion(known), answer.text, why!)
  }
}

/** One question. `so`: the proposal with what the questions before it cost, which is kept also when this one breaks off. */
async function ask(held: Held, model: WikiModel, question: Question, so: ProposalRow): Promise<ModelAnswer> {
  try {
    return await model.ask(question, { signal: held.signal, maxTokens: ANSWER_TOKENS, mayCost: (usd) => so.usd + usd <= LIMITS.usd })
  } catch (error) {
    held.proposal = { ...so, questions: so.questions + (error instanceof ModelRefused && error.usd > 0 ? 1 : 0) }
    throw error
  }
}

async function settle(held: Held, repository: RepositoryRow, proposed: Proposed, isNothing: boolean, before: string | null, asked: ProposalChanges, changed = proposed.reasons[0] ?? null): Promise<Next> {
  const p = held.proposal
  const said: ProposalChanges = { ...asked, text: proposed.text, reasons: proposed.reasons, hosts: proposed.hosts }
  return inOrg(held, async (tx, at) => {
    if (isNothing) return failed(held, tx, at, 'nothing', 'The code needs nothing that has to be installed.', said)
    if (proposed.hosts.length > 0) return failed(held, tx, at, 'hosts', `This needs addresses that the network rules do not allow: ${proposed.hosts.join(', ')}.`, said)
    if (before?.trim() === proposed.text.trim() && p.tries.length === 0) return failed(held, tx, at, 'nothing', 'The description that is in the repository says it already.', said)
    let { environmentId } = p
    if (!environmentId || !(await readEnvironmentRow(tx, environmentId, { lock: true }))) {
      environmentId = await insertTrialEnvironment(tx, p, at)
      await putRepositories(tx, environmentId, [repository.id])
    }
    const build = await startBuild(held.env, tx, environmentId, { cause: 'person', askedBy: p.askedBy, at })
    if (!build) throw new Error('the hidden environment has a build already')
    const tried: StoredTry = { number: build.number, text: proposed.text, changed: p.tries.length > 0 ? changed : null, result: 'building', failure: null, message: null, seconds: null }
    await saveProposal(tx, p, held.claim, { ...said, state: 'building', environmentId, tries: [...p.tries, tried] }, later(at, LOOK_AT_BUILD_MS))
    return false
  })
}

/** What the newest failed build printed around its failure, with the colours and everything that looks like a secret taken out. */
async function lastTry(tx: OrgTx, p: ProposalRow): Promise<string> {
  const tried = p.tries.at(-1)
  const build = tried && p.environmentId ? await readBuildOfNumber(tx, p.environmentId, tried.number) : null
  if (!build) return ''
  const lines = await readLog(tx, build.id, Math.max(0, build.logSeq - LOG_LINES), LOG_LINES)
  const ofStep = build.errorStep === null ? [] : lines.filter((line) => line.step === build.errorStep)
  return redactSecretsInText(Bun.stripANSI((ofStep.length > 0 ? ofStep : lines).map((line) => line.text).join('\n')))
}

const failedTries = (tries: readonly StoredTry[], log: string): FailedTry[] =>
  tries.filter((t) => t.result === 'failed').map((t, i, all) => ({ text: t.text, message: redactSecretsInText(t.message ?? 'The build failed.'), log: i === all.length - 1 ? log : '' }))

// ---- building: what became of the try ----

async function heard(held: Held, tx: OrgTx, at: Date): Promise<Next> {
  const p = held.proposal
  const tried = p.tries.at(-1)
  const build = tried && p.environmentId ? await readBuildOfNumber(tx, p.environmentId, tried.number) : null
  if (!build || build.state === 'stopped') return stopped(held, tx, at)
  if (build.state !== 'good' && build.state !== 'failed') return (await saveProposal(tx, p, held.claim, {}, later(at, LOOK_AT_BUILD_MS)), false)
  const tries = endedTry(p.tries, build)
  if (build.state === 'good') return (await saveProposal(tx, p, held.claim, { tries, state: 'opening', waits: 0 }, at), true)
  const message = build.errorMessage ?? 'The build failed.'
  if (!FIXABLE.has(build.errorCode!)) return failed(held, tx, at, 'build', message, { tries })
  if (tries.length >= LIMITS.tries) return failed(held, tx, at, 'tries', message, { tries })
  const isNetwork = build.errorCode === 'network'
  await saveProposal(tx, p, held.claim, { tries, state: 'writing', waits: isNetwork ? 1 : 0 }, isNetwork ? later(at, SAME_AGAIN_MS) : at)
  return !isNetwork
}

const endedTry = (tries: readonly StoredTry[], build: BuildRow): StoredTry[] => [
  ...tries.slice(0, -1),
  {
    ...tries.at(-1)!, result: build.state === 'good' ? 'good' : build.state === 'failed' ? 'failed' : 'stopped', failure: build.errorCode, message: build.errorMessage,
    seconds: build.startedAt && build.endedAt ? Math.round((build.endedAt.getTime() - build.startedAt.getTime()) / 1000) : null,
  },
]

// ---- opening: the pull request ----

async function open(held: Held): Promise<Next> {
  const { env, orgId, proposal: p, claim } = held
  const repository = await inOrg(held, (tx) => repositoryById(tx, p.repositoryId))
  if (!repository) return inOrg(held, (tx, at) => failed(held, tx, at, 'pull_request', 'The repository is not connected any more.'))
  const opened = await openPullRequest(env, orgId, repository, p, (branch) =>
    inOrg(held, async (tx, at) => {
      // written down first: a worker that dies between the branch and the pull request finds its own branch again
      if (!(await keepProposal(tx, p.id, claim, later(at, HELD_MS)))) throw new ClaimLostError()
      await tx.named('environments.proposal_branch')`update environment_proposals set pr_branch = ${branch} where org_id = ${tx.orgId} and id = ${p.id} and claim = ${claim}`
      held.proposal = { ...held.proposal, prBranch: branch }
    }))
  return inOrg(held, async (tx, at) => {
    if (!opened) return failed(held, tx, at, 'nothing', 'The description that is in the repository says it already.')
    return ended(held, tx, at, { state: 'proposed', prNumber: opened.number, prUrl: opened.url, prState: 'open', waits: 0 }, later(at, 10 * MINUTE))
  })
}

// ---- the end ----

const failed = (held: Held, tx: OrgTx, at: Date, errorCode: EnvironmentProposalFailure, errorMessage: string, more: ProposalChanges = {}): Promise<Next> =>
  ended(held, tx, at, { ...more, state: 'failed', errorCode, errorMessage: redactSecretsInText(errorMessage).slice(0, 2_000) }, null)

/** Somebody asked for the end, or the organisation has environments no longer. A build that runs is stopped too. */
async function stopped(held: Held, tx: OrgTx, at: Date): Promise<Next> {
  const p = held.proposal
  if (p.environmentId) await tx.named('environments.proposal_stops')`update environment_builds set stop_asked_at = coalesce(stop_asked_at, ${at}), look_at = ${at} where org_id = ${tx.orgId} and environment_id = ${p.environmentId} and is_active`
  const tries = p.tries.map((t) => (t.result === 'building' ? { ...t, result: 'stopped' as const } : t))
  return ended(held, tx, at, { state: 'stopped', tries }, null)
}

async function ended({ env, orgId, proposal: before, claim }: Held, tx: OrgTx, at: Date, changes: ProposalChanges & { state: 'proposed' | 'failed' | 'stopped' }, lookAt: Date | null): Promise<Next> {
  const p = await saveProposal(tx, before, claim, { ...changes, endedAt: at }, lookAt)
  const details = {
    state: changes.state, tries: p.tries.length, questions: p.questions, usd: Math.round(p.usd * 10_000) / 10_000, seconds: Math.round((at.getTime() - p.askedAt.getTime()) / 1000),
    ...(p.errorCode ? { reason: p.errorCode } : {}), ...(p.prNumber ? { pull_request: p.prNumber } : {}),
  }
  await env.audit.record({ action: 'environment.proposal_ended', orgId: tx.orgId, actor: ENVIRONMENTS_ACTOR, target: { type: 'environment_proposal', id: p.id }, outcome: p.state === 'failed' ? 'failure' : 'success', details }, tx)
  env.logger.info('A proposal for an environment ended', { event: 'environment_proposal_ended', org_id: orgId, proposal_id: p.id, ...details })
  if (p.askedBy && p.state !== 'stopped') {
    const repository = await repositoryById(tx, p.repositoryId)
    const name = repository ? environmentName({ name: null, repositories: [repository], folder: p.folder }) : ''
    // somebody who may not see it any more hears nothing of it
    if (name && (await peopleWho(tx, 'environment.manage')).includes(p.askedBy)) {
      await env.notifier.notify(tx, {
        type: 'environment.proposal_ended', orgId: tx.orgId, recipients: [p.askedBy],
        payload: { proposalId: p.id, name: [...name].slice(0, 100).join(''), pullRequest: p.state === 'proposed' ? p.prNumber : null }, dedupeKey: `environment.proposal_ended:${p.id}`,
      })
    }
  }
  return false
}

// ---- afterwards: the pull request was merged, and the environment comes of it ----

async function lookAtPullRequest(held: Held): Promise<Next> {
  const { env, orgId, proposal: p, claim } = held
  const repository = await inOrg(held, (tx) => repositoryById(tx, p.repositoryId))
  const done = (changes: ProposalChanges, lookAt: Date | null) => inOrg(held, async (tx) => (await saveProposal(tx, p, claim, changes, lookAt), false))
  // One that was closed is looked at again only when the host tells of it: somebody opened it again
  if (!repository || !p.prState || p.prState === 'merged' || !p.prNumber) return done({}, null)
  const { host, ref } = connected(env.sources, orgId, repository)
  const found = host.readPullRequest ? await host.readPullRequest(ref, p.prNumber) : null
  if (!host.readPullRequest || found?.state === 'closed') return done(found ? { prState: 'closed' } : {}, null)
  if (found?.state !== 'merged') {
    const age = env.now() - p.endedAt!.getTime()
    return done(p.prState === 'closed' ? { prState: 'open' } : {}, age > FOLLOWED_DAYS * DAY ? null : new Date(env.now() + Math.min(6 * 60 * MINUTE, Math.max(10 * MINUTE, age / 4))))
  }
  return inOrg(held, async (tx) => {
    const { askedBy } = p
    let addedId: string | null = null
    // Who asked may have left or lost the right since: then a person adds it
    if (askedBy && env.machines && env.flagOn(orgId) && (await peopleWho(tx, 'environment.manage')).includes(askedBy)) {
      try {
        const added = await createEnvironment(env, tx, { userId: askedBy, actor: ENVIRONMENTS_ACTOR }, { repositoryId: p.repositoryId, folder: p.folder, resourceClass: p.resourceClass, timeZone: p.timeZone })
        addedId = added.id
      } catch (error) {
        // One of the same folder is there: its own push builds it. Or there are too many: the page says that it can be added.
        if (!(error instanceof ApiError) || error.status !== 409) throw error
      }
    }
    await saveProposal(tx, p, claim, { prState: 'merged', addedId }, null)
    return false
  })
}

/** Orders the next step of every proposal whose time has come. */
export async function orderProposals(env: Pick<ProposalsEnv, 'now'>, queue: JobQueue, due: readonly ProposalPlace[]): Promise<void> {
  // The same step is ordered once a minute at the most: a second job would only find that the first has it
  const minute = Math.floor(env.now() / MINUTE)
  for (const { orgId, proposalId, lookAt } of due) await queue.enqueue({ kind: PROPOSE_JOB, orgId, payload: { proposal_id: proposalId }, dedupeKey: `${PROPOSE_JOB}:${proposalId}:${lookAt.getTime()}:${minute}`, maxAttempts: 1 })
}
