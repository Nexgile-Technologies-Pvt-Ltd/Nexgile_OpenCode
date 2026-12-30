/**
 * The alerts of one page for one person (PGE-6): what is open on it (read.ts) without what somebody hid (answers.ts), what they may do about
 * each, and whom they tell when they may do nothing.
 *
 * - Everybody with a role on the project sees them. A guest has none: what is open is for who works on the page.
 * - Hiding one for everybody is an editor's, and stands in the history of the page and in the audit log; each person hides for themselves.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { PAGE_ALERT_LIMITS, type AnswerPageAlertBody, type PageAlert, type PageAlertKind, type PageAlerts, type PageAlertTold } from '@nexgile/platform-client'
import { keeperOf } from '../../drift/differences/looked-after.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { allowedSpecsActions, findLiveProject, isReadOnly, projectPeople, type SpecsAction, type SpecsProjectRef } from '../authz.ts'
import { catchUpDocumentFacts } from '../document-facts.ts'
import { documentLink } from '../document-link.ts'
import { fullDepthOn } from '../full-depth.ts'
import type { SpecsChangeActor } from '../store.ts'
import { answersOf, hiddenOf, hideAlert, lockAlert, notHidden, rememberTold, showAgain, TOLD_CHARS, toldOf } from './answers.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { alertsReader, findAlerts, isAnyBehind, type AlertsEnv, type AlertsReader, type FoundAlert } from './read.ts'

export interface PageAlertsEnv extends AlertsEnv {
  db: Pick<Db, 'withOrg'>
  deps: Pick<AppDeps, 'flags' | 'now'>
  events: SpecsEventContext
  notifier: SpecsNotifier
}

export interface AlertsAsked {
  actor: SpecsChangeActor
  orgId: string
  documentId: string
}

/** What a person needs to do something about each kind; one of them is enough. */
export const RIGHTS: Readonly<Record<PageAlertKind, readonly SpecsAction[]>> = {
  difference: ['workItem.write', 'suggestion.decide'],
  contradiction: ['workItem.write', 'suggestion.decide'],
  flags: ['document.suggest'],
  value_elsewhere: ['document.suggest'],
  untested: ['workItem.write'],
  source_changed: ['document.suggest'],
  summary_behind: ['document.suggest'],
  design_behind: ['document.suggest'],
  work_behind: ['workItem.write'],
  ready: ['document.edit'],
}

interface Page {
  project: SpecsProjectRef
  specId: string | null
  allowed: ReadonlySet<SpecsAction>
  isGuest: boolean
  /** RPL-9: its system was switched off, so nobody can do anything about an alert, or be told of one. */
  isReadOnly: boolean
  reader: AlertsReader
}

const NONE: PageAlerts = { items: [], total: 0, hidden: [], missing: [] }

async function pageOf(tx: OrgTx, env: PageAlertsEnv, { actor, documentId }: AlertsAsked): Promise<Page> {
  const [doc] = await tx.named('specs.alerts.page')<{ projectId: string; specId: string | null }>`
    select d.project_id as "projectId", d.spec_id as "specId" from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = ${documentId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)`
  const project = doc && (await findLiveProject(tx, doc.projectId))
  if (!doc || !project) throw new ApiError('not_found')
  const { role, allowed, areas, guest } = await allowedSpecsActions(tx, actor, project)
  return { project, specId: doc.specId, isReadOnly: await isReadOnly(tx, project.id), allowed: new Set(allowed), isGuest: role === null || guest === true, reader: { ...alertsReader(env.deps, tx.orgId, { userId: actor.userId, seesPart: areas === true }), hasValuePanel: fullDepthOn(env.deps.flags, tx.orgId, actor.userId) } }
}

const mayDo = (page: Page, kind: PageAlertKind) => RIGHTS[kind].some((action) => page.allowed.has(action))

function alertJson(alert: FoundAlert, page: Page, told: PageAlert['told']): PageAlert {
  const { documentId: _documentId, causes, since, ...facts } = alert
  return { ...facts, count: causes.length, since: new Date(since).toISOString(), mayAct: mayDo(page, alert.kind), told }
}

/** The page as the person sees it, in the transaction of the caller. */
async function see(tx: OrgTx, env: PageAlertsEnv, page: Page, { actor, documentId }: AlertsAsked): Promise<PageAlerts> {
  if (page.isGuest || page.isReadOnly) return NONE
  const { reader } = page
  const { items: found, missing } = await findAlerts(env, tx, page.project.id, [documentId], reader)
  const rows = await answersOf(tx, [documentId], actor.userId, { all: true })
  const items = notHidden(found, rows, reader.now)
  return {
    items: items.slice(0, PAGE_ALERT_LIMITS.items).map((alert) => alertJson(alert, page, toldOf(alert, rows, actor.userId))),
    total: items.length,
    hidden: hiddenOf(rows, found, { userId: actor.userId, mayEdit: page.allowed.has('document.edit'), now: reader.now }),
    missing,
  }
}

const about = ({ actor }: AlertsAsked, name: string) => ({ userId: actor.userId, name: `specs.alerts.${name}` })
interface Seen {
  projectId: string
  alerts: PageAlerts
}

export async function readAlerts(env: PageAlertsEnv, asked: AlertsAsked): Promise<Seen> {
  const read = () =>
    env.db.withOrg(
      asked.orgId,
      async (tx) => {
        const page = await pageOf(tx, env, asked)
        // the rules of a feature that was changed this moment are read from its text first
        if (!page.isGuest) await syncFeatureRules(tx, asked.documentId, page.reader.now)
        return { projectId: page.project.id, isBehind: !page.isGuest && (await isAnyBehind(tx, [asked.documentId])), alerts: await see(tx, env, page, asked) }
      },
      about(asked, 'read'),
    )
  const first = await read()
  if (!first.isBehind) return first
  await catchUpDocumentFacts(env.db, asked.orgId, { documentId: asked.documentId }, 1)
  return read()
}

/** "Not now" with its reason, or the alert back. One that is gone by now needs no answer: nothing is kept, and the person sees what is there. */
export async function answerAlert(env: PageAlertsEnv, asked: AlertsAsked, kind: PageAlertKind, { answer }: AnswerPageAlertBody): Promise<Seen> {
  const { actor, documentId } = asked
  return env.db.withOrg(
    asked.orgId,
    async (tx) => {
      const page = await pageOf(tx, env, asked)
      if (page.isGuest) throw new ApiError('not_found')
      const { now } = page.reader
      const mayEdit = page.allowed.has('document.edit')
      await lockAlert(tx, documentId, kind)
      const record = (verb: 'specs.alert.hidden' | 'specs.alert.shown', count: number) =>
        recordSpecsEvent(tx, env.events, {
          projectId: page.project.id,
          verb,
          objectType: 'spec_document',
          objectId: documentId,
          documentId,
          eventType: 'alert.changed',
          ...(page.specId ? { specId: page.specId } : {}),
          ...eventActor(actor),
          ...(actor.meta ? { meta: actor.meta } : {}),
          data: { project_id: page.project.id, document_id: documentId, kind, count },
        })
      if (answer === 'show') {
        const { wasForAll, count } = await showAgain(tx, documentId, kind, { userId: actor.userId, mayEdit, now })
        if (wasForAll !== null) await record('specs.alert.shown', count)
      } else {
        const found = await findAlerts(env, tx, page.project.id, [documentId], page.reader, new Set([kind]))
        const alert = found.items.find((a) => a.kind === kind)
        if (!alert && found.missing.length > 0) throw new ApiError('unavailable', undefined, { headers: { 'Retry-After': '5' } })
        const forAll = answer === 'not_a_problem' && mayEdit
        if (alert && (await hideAlert(tx, { projectId: page.project.id, alert, userId: actor.userId, now }, answer, forAll, await answersOf(tx, [documentId], actor.userId))) && forAll) await record('specs.alert.hidden', alert.causes.length)
      }
      return { projectId: page.project.id, alerts: await see(tx, env, page, asked) }
    },
    about(asked, 'answer'),
  )
}

/** Tells the person who looks after the page, or the Owners and Admins of its project when nobody does; once, until something new comes to the alert. */
export async function tellKeeper(env: PageAlertsEnv, asked: AlertsAsked, kind: PageAlertKind): Promise<{ projectId: string; told: PageAlertTold }> {
  const { actor, documentId } = asked
  return env.db.withOrg(
    asked.orgId,
    async (tx) => {
      const page = await pageOf(tx, env, asked)
      if (page.isGuest) throw new ApiError('not_found')
      const { now } = page.reader
      await lockAlert(tx, documentId, kind)
      const alert = (await findAlerts(env, tx, page.project.id, [documentId], page.reader, new Set([kind]))).items.find((a) => a.kind === kind)
      if (!alert) throw new ApiError('conflict', 'This is settled by now.', { details: { reason: 'alert_gone' } })
      const answer = async (name: string | null, already: boolean) => ({ projectId: page.project.id, told: { name, already, alerts: await see(tx, env, page, asked) } })
      const before = toldOf(alert, await answersOf(tx, [documentId], actor.userId), actor.userId)
      if (before) return answer(before.name, true)
      const people = new Map([...(await projectPeople(tx, page.project))].filter(([id, person]) => id !== actor.userId && RIGHTS[kind].some((action) => person.actions.has(action))))
      const keeper = await keeperOf(tx, documentId, people)
      const recipients = keeper ? [keeper] : [...people.values()].filter((p) => p.role === 'owner' || p.role === 'admin').map((p) => p.id)
      const link = await documentLink(tx, documentId)
      if (recipients.length === 0 || !link) throw new ApiError('conflict', 'Nobody else can do something about it.', { details: { reason: 'nobody_to_tell' } })
      const [me] = await tx.named('specs.alerts.who')<{ name: string | null }>`select left(display_name, 200) as name from users where id = ${actor.userId}`
      await env.notifier.notify(tx, {
        type: 'specs.alert.told',
        orgId: tx.orgId,
        recipients,
        payload: { ...link, kind, count: alert.causes.length, actorName: me?.name ?? null },
        actorId: actor.userId,
        dedupeKey: `alert:${documentId}:${kind}:${actor.userId}:${new Bun.CryptoHasher('sha256').update(alert.causes.join('\n')).digest('hex').slice(0, 16)}`,
      })
      // somebody with a part of the project does not see who else is in it
      const name = page.reader.seesPart ? null : recipients.map((id) => people.get(id)!.name).filter((n) => n !== null).join(', ').slice(0, TOLD_CHARS) || null
      await rememberTold(tx, { projectId: page.project.id, alert, userId: actor.userId, now }, name)
      return answer(name, false)
    },
    about(asked, 'tell'),
  )
}
