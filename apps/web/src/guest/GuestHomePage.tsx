/**
 * What an organisation shared with a guest, `/shared/:orgSlug` (SGN-2.2): what waits for their approval first, then
 * the rest, each with what they may do and until when. Questions they were asked (SCP-6) and change requests that they
 * are to decide (SCP-3) come before the documents; the ones they decided stay listed below. Read again on window focus
 * and every minute, so a document given a moment ago shows, and one taken back goes.
 *
 * At the end somebody who was given a file of evidence (LNK-4) finds out whether it is still as it was made: the file is made for people
 * outside, and only the organisation can say so.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GuestChangeRequestList, GuestDocument, GuestQuestionSetList } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../pages/page-parts'
import { nameProps } from '../shell/display'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { shownState } from '../specs/change-requests/model'
import { ChangeStateBadge } from '../specs/change-requests/parts'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../specs/components/parts'
import { SwitchedOffBadge } from '../specs/components/SwitchedOff'
import type { SpecsClient } from '../specs/hooks/useSpecsProject'
import { CheckEvidenceDialog } from '../specs/connections/CheckEvidenceDialog'
import { projectPath } from '../specs/paths'
import { sharedFileName } from '../specs/shares/model'
import { specsProblem } from '../specs/specs-errors'
import { GuestTree } from './GuestTree'
import { GUEST_RECHECK_MS } from './recheck'
import { GUEST_ROLE_KEYS, lastDay, LIST_STATE_KEYS, splitDocuments, waitsForMe } from './model'
import type { GuestOrg, GuestOrgProject } from './orgs'
import { guestChangePath, guestDocumentPath, guestQuestionsPath } from './paths'

type Change = GuestChangeRequestList['items'][number]
type Questions = GuestQuestionSetList['items'][number]
type Loaded = { status: 'loading' } | { status: 'ready'; items: GuestDocument[]; changes: Change[]; questions: Questions[] } | { status: 'error'; error: unknown }

export function GuestHomePage({ org, client = platform }: { org: GuestOrg; client?: SpecsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [list, setList] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const params = { orgId: org.orgId }
      const [{ items }, changes, questions] = await Promise.all([
        client.call('guest.documents.list', { params }),
        // the documents show also when these cannot be read
        client.call('guest.changeRequests.list', { params }).then((r) => r.items, () => null),
        client.call('guest.questionSets.list', { params }).then((r) => r.items, () => null),
      ])
      if (mine === round.current) setList((before) => ({ status: 'ready', items, changes: changes ?? (before.status === 'ready' ? before.changes : []), questions: questions ?? (before.status === 'ready' ? before.questions : []) }))
    } catch (error) {
      if (mine !== round.current) return
      // the last access ended: an empty list says it
      if (specsProblem(error).gone) setList({ status: 'ready', items: [], changes: [], questions: [] })
      else setList(before => (before.status === 'ready' ? before : { status: 'error', error }))
    }
  }, [client, org.orgId])

  useEffect(() => {
    void load()
    const again = () => void load()
    const timer = setInterval(again, GUEST_RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  const parts = splitDocuments(list.status === 'ready' ? list.items : [])
  const changes = list.status === 'ready' ? list.changes : []
  const questions = list.status === 'ready' ? list.questions : []
  // RPL-9: what waits in a project that can only be read asks for nothing now, and is read further down
  const toAnswer = questions.filter((q) => !q.readOnly)
  const resting = { questions: questions.filter((q) => q.readOnly), changes: changes.filter((c) => c.state === 'in_review' && c.readOnly) }
  const toDecide = changes.filter((c) => c.state === 'in_review' && !c.readOnly)
  const decided = changes.filter((c) => c.state !== 'in_review')
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 font-sans text-foreground sm:py-8" data-guest-home={org.slug}>
      <div className="flex flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none">{t('web.guest.home.title')}</h1>
        <p className="text-label-sm text-foreground/70">{t('web.guest.home.description', { org: org.name })}</p>
      </div>
      {/* known at once: what is still being read stands below, or a project would move away under a press */}
      {(org.projects?.length ?? 0) > 0 && <ProjectList items={org.projects!} org={org} />}
      {list.status === 'loading' && <SkeletonRows rows={3} label={t('web.guest.home.loading')} />}
      {list.status === 'error' && <SpecsProblemNotice problem={specsProblem(list.error)} onRetry={() => void load()} />}
      {list.status === 'ready' && list.items.length === 0 && !org.projects?.length && questions.length === 0 && (
        <div data-guest-empty="">
          <Notice tone="info">{t('web.guest.home.empty', { org: org.name })}</Notice>
        </div>
      )}
      {toAnswer.length > 0 && <QuestionList id="guest-questions" title={t('web.guest.home.questions')} items={toAnswer} org={org} />}
      {toDecide.length > 0 && <ChangeList id="guest-changes" title={t('web.guest.home.changes')} items={toDecide} org={org} />}
      {parts.waiting.length > 0 && <DocumentList id="guest-waiting" title={t('web.guest.home.waiting')} items={parts.waiting} org={org} />}
      {parts.others.length > 0 && <GuestTree id="guest-others" title={t(parts.waiting.length > 0 ? 'web.guest.home.others' : 'web.guest.home.all')} items={parts.others} org={org} />}
      {parts.resting.length > 0 && <GuestTree id="guest-documents-resting" title={t('web.guest.home.documentsRest')} items={parts.resting} org={org} />}
      {resting.questions.length > 0 && <QuestionList id="guest-questions-resting" title={t('web.guest.home.questionsRest')} items={resting.questions} org={org} />}
      {resting.changes.length > 0 && <ChangeList id="guest-changes-resting" title={t('web.guest.home.changesRest')} items={resting.changes} org={org} />}
      {decided.length > 0 && <ChangeList id="guest-decided" title={t('web.guest.home.decided')} items={decided} org={org} />}
      {list.status === 'ready' && list.items.length > 0 && <Evidence org={org} client={client} />}
    </div>
  )
}

function Evidence({ org, client }: { org: GuestOrg; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  return (
    <section aria-labelledby="guest-evidence" className="flex flex-col items-start gap-2 border-t border-border pt-6" data-guest-evidence="">
      <h2 id="guest-evidence" className="text-label-lg font-semibold">{t('specs.guests.evidence.title')}</h2>
      <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.guests.evidence.body', { org: org.name })}</p>
      <SecondaryButton className="h-9 px-3 text-label-sm" onClick={() => setOpen(true)} data-guest-evidence-check="">{t('specs.connections.evidence.check.open')}</SecondaryButton>
      {isOpen && (
        <CheckEvidenceDialog
          intro={t('specs.guests.evidence.intro', { org: org.name })}
          otherWords={name => t('specs.guests.evidence.other', { name, org: org.name })}
          ask={async sha256 => (await client.call('guest.evidence.check', { params: { orgId: org.orgId }, query: { sha256 } })).made}
          locale={i18n.language || 'en'}
          onClose={() => setOpen(false)}
        />
      )}
    </section>
  )
}

/** SGN-10: the projects they have a role on, which open as they do for a member. */
export function ProjectList({ items, org }: { items: readonly GuestOrgProject[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby="guest-projects" className="flex flex-col gap-2" data-guest-list="guest-projects">
      <h2 id="guest-projects" className="text-label-lg font-semibold">{t('specs.guests.home.projects')}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-project={item.key}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <ShellLink href={projectPath(org.slug, item.key)} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-guest-project-link="">
                <span {...nameProps(item.name, 200)} />
              </ShellLink>
              <span className="font-mono text-label-sm text-foreground/70">{item.key}</span>
              {item.switchedOffOn && <SwitchedOffBadge switchedOff={{ on: item.switchedOffOn }} />}
            </p>
            <p className="text-label-sm text-foreground/70">{t(GUEST_ROLE_KEYS[item.role])} · {t('web.guest.list.until', { date: lastDay(item.endsOn, i18n.language || 'en') })}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DocumentList({ id, title, items, org }: { id: string; title: string; items: readonly GuestDocument[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.documentId} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-row={item.documentId}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <ShellLink href={guestDocumentPath(org.slug, item.documentId)} className="min-w-0 break-words text-label-lg font-semibold underline-offset-2 hover:underline" data-guest-document-link="">
                <span {...nameProps(item.specTitle ? `${item.specTitle}: ${item.title}` : item.title, 200)} />
              </ShellLink>
              {item.kind === 'contract' && <span className="break-all font-mono text-label-sm text-foreground/70">{sharedFileName(item)}</span>}
            </p>
            <p className="text-label-sm text-foreground/70">
              {item.approval && <span className={waitsForMe(item.approval) ? 'font-medium text-foreground' : ''} data-guest-approval={item.approval}>{t(LIST_STATE_KEYS[item.approval])} · </span>}
              {t(GUEST_ROLE_KEYS[item.role])} · {t('web.guest.list.until', { date: lastDay(item.endsOn, i18n.language || 'en') })}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function QuestionList({ id, title, items, org }: { id: string; title: string; items: readonly Questions[]; org: Pick<GuestOrg, 'slug'> }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-questions-row={item.id}>
            <ShellLink href={guestQuestionsPath(org.slug, item.id)} className="w-fit min-w-0 max-w-full text-label-lg font-semibold underline-offset-2 wrap-anywhere hover:underline" data-guest-questions-link="">
              <span {...nameProps(item.title, 200)} />
            </ShellLink>
            <p className="text-label-sm text-foreground/70">
              {t('specs.questionSets.mine.answered', { count: item.questions, done: item.answered })}{!item.readOnly && <> · {t('specs.questionSets.mine.until', { date: lastDay(item.dueOn, i18n.language || 'en') })}</>}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ChangeList({ id, title, items, org }: { id: string; title: string; items: readonly Change[]; org: Pick<GuestOrg, 'slug'> }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2" data-guest-list={id}>
      <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
        {items.map(item => (
          <li key={item.id} className="flex flex-col gap-1 p-3 sm:p-4" data-guest-change-row={item.key}>
            <ShellLink href={guestChangePath(org.slug, item.id)} className="w-fit min-w-0 max-w-full text-label-lg font-semibold underline-offset-2 wrap-anywhere hover:underline" data-guest-change-link="">
              <span {...nameProps(item.title, 200)} />
            </ShellLink>
            <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-foreground/70">
              <span className="font-mono">{item.key}</span>
              <ChangeStateBadge state={shownState(item)} />
              <span className="min-w-0 wrap-anywhere" dir="auto">{item.projectName}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
