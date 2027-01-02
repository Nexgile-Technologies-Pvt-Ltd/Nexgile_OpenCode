/**
 * One feedback item, `/o/:orgSlug/specs/:projectKey/feedback/FB-12` (SAG-05 step 6): its text as plain text, who sent
 * it and through what, its metadata as a table, its files (images shown, the rest downloaded), the item it duplicates,
 * its links, and when it was sent and last changed.
 *
 * People who may triage change its status and theme, mark it a duplicate of another item (by key) or take that back,
 * and add or remove links. They and, for an hour, the item's sender add files (`FeedbackFiles`). Every change sends the version they saw (`updatedAt`): when someone changed the item
 * meanwhile the page shows it as it is now and says so, and nothing of theirs was changed.
 *
 * An outsider's name and email reach only people who may triage (the server leaves them out for the others). When the sender asks
 * for it, those people delete them (FDB-3): from this message and from every other one of the same address in the project.
 *
 * A message from the customer's own application (BTN-1) also says what it is (problem, wish, praise), how often the same words
 * came, what the application says about the page and the device, and which files did not arrive (`FromApplication`).
 *
 * An alarm from production (BTN-4) says how often it came and what was merged before it began (`FromProduction`), what an agent found out about it (`AlarmIncidents`), and is read again each
 * minute while it is open.
 *
 * Quotes (FB-1): the quoted parts of the text are marked, and the item's quotes are listed with their themes. People
 * who may triage select words in the text (or type them) and **Quote in theme**; they remove a quote from the list.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react'
import { Inbox, Layers3, Link2, ListChecks, MessageCircleQuestion, MessageSquareReply, Quote, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type FeedbackAttachment, type FeedbackItem, type FeedbackLink, type FeedbackStatus, type SpecProjectDetail, type Theme } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { ShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { PageBar } from '../components/PageBar'
import { notRead } from '../components/choices'
import type { SpecsProblem } from '../specs-errors'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LINK, SPECS_LINK_WRAP, SPECS_SECTION } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { useTitleFocus, WalkNote, WalkSteps } from '../components/walk/WalkSteps'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useProjectEvents, useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { useAnswerOrder } from '../hooks/answer-order'
import { WithProject } from '../pages/WithProject'
import { feedbackItemPath, feedbackPath, themePath, themesPath } from '../paths'
import { MentionedIn } from '../design-docs/MentionedIn'
import { AddFeedbackLink, FeedbackLinksView, removeFeedbackLink, withLink } from './FeedbackLinks'
import { ForgetSender } from './ForgetSender'
import { changeItem, findItemByKey } from './lookups'
import { detailsOf, feedbackProblem, isFeedbackEvent, isFeedbackKey, mayTriage, quoteProblem, SETTABLE_STATUSES, SOURCE_KEYS, STATUS_KEYS, submitterWords, type FeedbackProblem } from './model'
import { ALARMS_REFRESH_MS } from './alarm-model'
import { FeedbackFiles } from './FeedbackFiles'
import { FromApplication, KindBadge } from './FromApplication'
import { AlarmIncidents } from './AlarmIncidents'
import { FromProduction } from './FromProduction'
import { mayAddFiles } from './files'
import { MoveDialog, MoveNotice, movableItem, useMoves, type Movable, type MoveResult } from './desk/moves'
import { FeedbackProblemNotice, LabelledSelect, StatusBadge } from './parts'
import { BodyDiagrams, QuotedBody, QuoteForm, QuoteList, unsentQuote, useBodySelection } from './quotes'
import { ThemeOptions } from './ThemeOptions'
import { useAppliedFeedback } from '../agent/chat/applied'
import { useAgentContext } from '../agent/chat/drawer-state'
import { serverNow } from '../../server-clock'
import { useNow } from '../../shell/use-now'
import { keepUnsent, useUnsentText } from '../../studio/unsent'
import { useFeedbackWalk, useOpensNext, useThemes, type FeedbackWalk } from './walk'

export interface FeedbackItemViewProps {
  orgSlug: string
  projectKey: string
  item: FeedbackItem
  themes: readonly Theme[]
  /** Says that the themes could not be read, with Retry. */
  themesUnread?: ReactNode
  canTriage: boolean
  now: number
  busy?: boolean
  problem?: FeedbackProblem | null
  /** Someone changed the item meanwhile: it shows as it is now. */
  conflict?: boolean
  linkBusy?: string | null
  addLink?: ReactNode
  /** The item's files, with **Add files** for its sender and people who may triage (`FeedbackFiles`). */
  files?: ReactNode
  /** The text's element, where a selection becomes the words to quote. */
  bodyRef?: RefObject<HTMLParagraphElement>
  /** **Quote in theme**, for people who may triage. */
  quoteForm?: ReactNode
  /** Nobody knows yet whether there is a theme that a quote can go to. */
  isQuoteFormOnTheWay?: boolean
  /** The documents that mention it. */
  mentionedIn?: ReactNode
  /** AUT-6: what an agent found out about the alarm. */
  lookedInto?: ReactNode
  /** **Delete name and address**, for people who may triage (FDB-3). */
  forget?: ReactNode
  /** FDB-2: it stands beside the list, which leads to the other pages. */
  isBeside?: boolean
  /** EAS-3: a page of its own, gone through from a list: what is done with the message, below its text. */
  decide?: ReactNode
  /** EAS-3: in the box where it is sorted. */
  opensNext?: ReactNode
  /** **Move into a theme…**, beside the list: for a message that is in none. */
  onSort?(): void
  /** The quote just made (its theme's key), or the quote being removed. */
  quoted?: string | null
  quoteBusy?: string | null
  onRemoveQuote?(quoteId: string): void
  onStatus(status: FeedbackStatus): void
  onTheme(themeId: string | null): void
  onDuplicate(key: string): void
  onRemoveLink(linkId: string): void
}

function Section({ title, children, name, icon: Icon }: { title: string; children: ReactNode; name: string; icon: LucideIcon }) {
  return (
    <section className={SPECS_SECTION} aria-label={title} data-feedback-section={name}>
      <h3 className={SPECS_HEADING}><Icon aria-hidden="true" className={SPECS_HEADING_ICON} />{title}</h3>
      {children}
    </section>
  )
}

const unsentDuplicate = (itemId: string) => `feedback.${itemId}.duplicate`

function DuplicateForm({ itemId, busy, onDuplicate }: { itemId: string; busy: boolean; onDuplicate(key: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [key, setKey] = useUnsentText(unsentDuplicate(itemId))
  const valid = isFeedbackKey(key.trim().toUpperCase())
  return (
    <form
      noValidate
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (valid) onDuplicate(key.trim().toUpperCase())
      }}
      data-feedback-duplicate-form=""
    >
      <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1.5">
        <label htmlFor={`${id}-dup`} className="text-label-sm font-medium">{t('specs.feedback.item.duplicateOf')}</label>
        <input id={`${id}-dup`} value={key} onChange={(event) => setKey(event.target.value)} placeholder={t('specs.feedback.item.duplicatePlaceholder')} autoComplete="off" spellCheck={false} maxLength={12} className={`${SPECS_FIELD} font-mono uppercase`} disabled={busy} data-feedback-duplicate-key="" />
      </div>
      <SecondaryButton type="submit" className={`${SPECS_CONTROL} shrink-0 text-label-sm`} disabled={busy || !valid}>{t('specs.feedback.item.markDuplicate')}</SecondaryButton>
    </form>
  )
}

export function FeedbackItemView(props: FeedbackItemViewProps) {
  const { t, i18n } = useTranslation()
  const { orgSlug, projectKey, item, themes, canTriage, now } = props
  const id = useId()
  // of an email it is said in words how many of its files did not come with it
  const filesLeftOut = item.source === 'email' ? Number(item.metadata.filesLeftOut ?? 0) : 0
  const metadata = Object.entries(item.metadata).filter(([key]) => !(filesLeftOut > 0 && key === 'filesLeftOut'))
  const shownThemes = themes.filter((th) => th.status !== 'archived' || th.id === item.theme?.id)
  const isPage = props.decide !== undefined
  const inTheme = item.theme && themes.find((th) => th.id === item.theme?.id)?.counts.total
  const sentWith = metadata.length > 0 && !item.application && (
    <Section title={t(isPage ? 'specs.feedback.walk.sentWith' : 'specs.feedback.item.metadata')} name="metadata" icon={Inbox}>
      <table className="w-full max-w-xl border-collapse text-left text-label-sm" data-feedback-metadata="">
        <thead className="sr-only">
          <tr><th scope="col">{t('specs.feedback.item.metadataKey')}</th><th scope="col">{t('specs.feedback.item.metadataValue')}</th></tr>
        </thead>
        <tbody>
          {metadata.map(([key, value]) => (
            <tr key={key} className="border-b border-border align-top">
              <th scope="row" className="py-1 pr-4 font-mono font-normal text-foreground/70">{key}</th>
              <td className="break-all py-1">{String(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  )
  const history = (
    <p className="text-label-sm text-foreground/70" data-feedback-history="">
      {t('specs.feedback.item.sent', { who: submitterWords(item.submitter, t), when: relativeTime(item.createdAt, now, i18n.language) ?? item.createdAt })}
      {item.updatedAt !== item.createdAt && ` ${t('specs.feedback.item.changed', { when: relativeTime(item.updatedAt, now, i18n.language) ?? item.updatedAt })}`}
      {item.times > 1 && !item.alarm && ` ${t('specs.feedback.item.cameAgain', { count: item.times, when: relativeTime(item.lastAt, now, i18n.language) ?? item.lastAt })}`}
    </p>
  )
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-feedback-item={item.key}>
      <div className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-label-sm">
          <span className="font-mono text-secondary" data-feedback-key="">{item.key}</span>
          <StatusBadge status={item.status} />
          {item.kind && <KindBadge kind={item.kind} />}
          <span>{t(SOURCE_KEYS[item.source])}</span>
          {item.theme && !isPage && (
            <ShellLink href={themePath(orgSlug, projectKey, item.theme.key)} className="break-words underline-offset-2 hover:underline">{item.theme.title}</ShellLink>
          )}
          {history}
        </div>
        {props.forget}
      </div>
      <div aria-live="polite" className="empty:sr-only">
        {props.conflict && <Notice tone="info">{t('specs.feedback.errors.versionConflict')}</Notice>}
        <FeedbackProblemNotice problem={props.problem && !props.problem.conflict ? props.problem : null} />
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <FromProduction item={item} orgSlug={orgSlug} projectKey={projectKey} now={now} />
          {props.lookedInto}
          {/* the text an outsider wrote: plain text, its line breaks kept, the quoted parts marked */}
          <QuotedBody body={item.body} quotes={item.quotes} {...(props.bodyRef ? { bodyRef: props.bodyRef } : {})} />
          <BodyDiagrams body={item.body} />
          {props.onSort && !item.theme && (
            <p><SecondaryButton className={`${SPECS_CONTROL} text-label-sm`} disabled={props.busy} onClick={props.onSort} data-feedback-sort="">{t('specs.feedback.desk.move.into')}</SecondaryButton></p>
          )}
          {item.replies && (
            <Section title={t('specs.feedback.item.replies')} name="replies" icon={MessageSquareReply}>
              <ul className="flex min-w-0 flex-col gap-3">
                {item.replies.map((r) => (
                  <li key={r.id} className="flex min-w-0 flex-col gap-1" data-feedback-reply={r.id}>
                    <p dir="auto" className="min-w-0 whitespace-pre-wrap rounded-lg border border-border bg-background px-3 py-2.5 text-label-sm leading-relaxed wrap-anywhere">{r.text}</p>
                    <p className="text-label-sm text-foreground/70">{t(r.byName ? 'specs.feedback.item.repliedBy' : 'specs.feedback.item.replied', { name: r.byName ?? '', when: relativeTime(r.at, now, i18n.language) ?? r.at })}</p>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {filesLeftOut > 0 && <p className="text-label-sm text-foreground/70" data-feedback-files-left-out="">{t('specs.feedback.item.filesLeftOut', { count: filesLeftOut })}</p>}
          {!isPage && <FromApplication item={item} />}
          {isPage && (
            <div className="flex min-w-0 flex-col gap-1.5" data-feedback-belongs="">
              <h3 className="text-label font-semibold">{t('specs.feedback.walk.belongs')}</h3>
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm">
                {item.theme ? <ShellLink href={themePath(orgSlug, projectKey, item.theme.key)} className={SPECS_LINK_WRAP}>{item.theme.title}</ShellLink> : <span className="text-foreground/70">{t('specs.feedback.filters.noTheme')}</span>}
                {inTheme !== undefined && inTheme !== null && <span className="text-foreground/70" data-feedback-in-theme="">{t('specs.feedback.walk.inTheme', { count: inTheme, n: formatNumber(inTheme) })}</span>}
              </p>
            </div>
          )}
          {props.decide}
          {item.application && props.files}

          {props.isQuoteFormOnTheWay && <div data-answer-waits="" />}
          {(item.quotes.length > 0 || props.quoteForm) && (
            <Section title={t('specs.feedback.quotes.itemQuotes')} name="quotes" icon={Quote}>
              <div aria-live="polite" className="empty:sr-only">{props.quoted && <Notice tone="info">{t('specs.feedback.quotes.quoted', { key: props.quoted })}</Notice>}</div>
              {item.quotes.length > 0 && <QuoteList orgSlug={orgSlug} projectKey={projectKey} quotes={item.quotes} of="item" canTriage={canTriage} busy={props.quoteBusy ?? null} onRemove={(quoteId) => props.onRemoveQuote?.(quoteId)} />}
              {props.quoteForm}
            </Section>
          )}

          {item.duplicateOf && (
            <p className="text-label-sm" data-feedback-duplicate-of="">
              {t('specs.feedback.item.duplicateOfLabel')}{' '}
              <ShellLink href={feedbackItemPath(orgSlug, projectKey, item.duplicateOf.key)} className="underline-offset-2 hover:underline">
                <span className="font-mono">{item.duplicateOf.key}</span> {item.duplicateOf.title}
              </ShellLink>
            </p>
          )}

          {!isPage && sentWith}

          {!item.application && props.files}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {isPage && <FromApplication item={item} />}
          {isPage && sentWith}
          {canTriage && (
            <Section title={t('specs.feedback.item.triage')} name="triage" icon={ListChecks}>
              <div className="flex flex-wrap items-end gap-3">
                <LabelledSelect inPanel id={`${id}-status`} label={t('specs.feedback.field.status')} value={item.status} disabled={props.busy} onChange={(event) => props.onStatus(event.target.value as FeedbackStatus)} data-feedback-set-status="">
                  {item.status === 'duplicate' && <option value="duplicate">{t(STATUS_KEYS.duplicate)}</option>}
                  {SETTABLE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
                </LabelledSelect>
                <LabelledSelect inPanel id={`${id}-theme`} label={t('specs.feedback.field.theme')} value={item.theme?.id ?? ''} disabled={props.busy} onChange={(event) => props.onTheme(event.target.value || null)} data-feedback-set-theme="">
                  <option value="">{t('specs.feedback.filters.noTheme')}</option>
                  <ThemeOptions themes={shownThemes} />
                </LabelledSelect>
              </div>
              {props.themesUnread}
              {item.status !== 'duplicate' && <DuplicateForm key={item.id} itemId={item.id} busy={Boolean(props.busy)} onDuplicate={props.onDuplicate} />}
              {props.opensNext}
            </Section>
          )}

          <Section title={t('specs.feedback.item.links')} name="links" icon={Link2}>
            <FeedbackLinksView orgSlug={orgSlug} projectKey={projectKey} links={item.links} canTriage={canTriage} busy={props.linkBusy} onRemove={props.onRemoveLink} />
            {props.addLink}
          </Section>
          {props.mentionedIn}
        </div>
      </div>
    </div>
  )
}

type Load = { status: 'loading' } | { status: 'notFound' } | { status: 'error'; problem: FeedbackProblem } | { status: 'ready'; item: FeedbackItem }

interface ItemControllerProps {
  org: CurrentOrg
  project: SpecProjectDetail
  itemKey: string
  client: SpecsClient
  /** What stands around the item: its place beside the list. */
  frame(title: string | null, children: ReactNode): ReactNode
  /** There is no such item, or the person may not see it. */
  missing: ReactNode
  isBeside?: boolean
  /** Asks into which theme it goes, an own one included (FDB-2). */
  onMove?(items: readonly Movable[]): void
  /** Its status or its theme changed here. */
  onChanged?(before: FeedbackItem, after: FeedbackItem): void
  /** Another value: the item was changed beside this page, so it is read again. */
  round?: unknown
  /** EAS-3: what was read of it beforehand, and the themes of the project: both are there at once, and read again. */
  first?: FeedbackItem | null
  firstThemes?: readonly Theme[] | null
  /** EAS-3: it was read, or changed here. */
  onItem?(item: FeedbackItem): void
  decide?(item: FeedbackItem, isBusy: boolean): ReactNode
  opensNext?: ReactNode
}

const NO_THEMES: readonly Theme[] = []

function ItemController({ org, project, itemKey, client, frame, missing, isBeside = false, onMove, onChanged, round, first = null, firstThemes, onItem, decide, opensNext }: ItemControllerProps) {
  const { t } = useTranslation()
  const canTriage = mayTriage(project)
  const me = useSession().session?.user.id ?? ''
  const [load, setLoad] = useState<Load>(first ? { status: 'ready', item: first } : { status: 'loading' })
  /** Null until they are read. */
  const [readThemes, setThemes] = useState<readonly Theme[] | null>(firstThemes ?? null)
  const themes = readThemes ?? NO_THEMES
  const [themesUnread, setThemesUnread] = useState<SpecsProblem | null>(null)
  const [themesRound, setThemesRound] = useState(0)
  const areThemesRead = useRef(false)
  const [busy, setBusy] = useState(false)
  const [linkBusy, setLinkBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [conflict, setConflict] = useState(false)
  const [now, setNow] = useNow()
  const [quoteBusy, setQuoteBusy] = useState<string | null>(null)
  const [quoteFailure, setQuoteFailure] = useState<FeedbackProblem | null>(null)
  const [quoted, setQuoted] = useState<string | null>(null)
  const [quoteForms, setQuoteForms] = useState(0)
  const bodyRef = useRef<HTMLParagraphElement>(null)
  const specs = useSpecsByName(org.orgId, project.id, client)
  const { picked, isTranslated, clear: clearPicked } = useBodySelection(bodyRef, load.status === 'ready' ? load.item.body : '')

  const order = useAnswerOrder()
  const known = useRef(first?.id ?? null)
  const read = useCallback(async () => {
    const counts = order.ask()
    try {
      const itemId = known.current ?? (await findItemByKey(client, org.orgId, project.id, itemKey))?.id
      if (!itemId) return counts() ? setLoad({ status: 'notFound' }) : undefined
      const answer = await client.call('specs.feedback.get', { params: { orgId: org.orgId, itemId } })
      if (!counts()) return
      known.current = itemId
      setLoad({ status: 'ready', item: answer.item })
      setNow(serverNow())
    } catch (error) {
      if (!counts()) return
      const found = feedbackProblem(error)
      // what is on the screen stays when only a later read fails, and the next one asks again
      setLoad((l) => (found.gone || found.notAllowed ? { status: 'notFound' } : l.status === 'ready' && found.retryable ? l : { status: 'error', problem: found }))
    }
  }, [client, itemKey, order, org.orgId, project.id, setNow])

  useEffect(() => {
    void read()
  }, [read])
  useAppliedFeedback(org.orgId, () => void read())
  const told = useRef(onItem)
  useEffect(() => void (told.current = onItem))
  useEffect(() => {
    if (load.status === 'ready') told.current?.(load.item)
  }, [load])
  const follow = () => {
    if (load.status !== 'ready') return
    const seen = load.item
    client.call('specs.feedback.get', { params: { orgId: org.orgId, itemId: seen.id } }).then(
      ({ item }) => {
        // what somebody changed here meanwhile is newer than this answer
        setLoad((current) => (current.status === 'ready' && current.item === seen ? { status: 'ready', item } : current))
        setNow(serverNow())
      },
      // the next minute, or the next change, asks again
      () => {},
    )
  }
  // an alarm came again, somebody moved the message or gave its theme another name: not everything of it is an event of the project
  usePeriodicRefresh(follow, ALARMS_REFRESH_MS)
  useProjectEvents(org.orgId, project.id, follow)
  // a theme that somebody else makes meanwhile is one to choose from as well
  useProjectEventsOf(org.orgId, project.id, isFeedbackEvent, () => setThemesRound((n) => n + 1))
  const seenRound = useRef(round)
  useEffect(() => {
    if (seenRound.current === round) return
    seenRound.current = round
    void read()
  }, [round, read])
  // a theme that was made for this message a moment ago is one to choose from too
  const itsTheme = load.status === 'ready' ? load.item.theme : null
  useEffect(() => {
    let isOver = false
    void client.call('specs.themes.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} }).then((answer) => {
      if (isOver) return
      areThemesRead.current = true
      setThemes(answer.items)
      setThemesUnread(null)
      // the ones that were read before stay when only a later look fails
    }, (error: unknown) => { if (!isOver && !areThemesRead.current) setThemesUnread(notRead('themes', error)) })
    return () => { isOver = true }
  }, [client, org.orgId, project.id, itsTheme?.id, itsTheme?.title, themesRound])
  // the agent drawer reads this item first (AGT-1)
  useAgentContext(load.status === 'ready' ? { context: { kind: 'feedbackItem', itemId: load.item.id }, label: `${load.item.key} ${load.item.title}` } : null)

  if (load.status === 'notFound') return missing
  if (load.status !== 'ready') return frame(null, load.status === 'loading' ? <SkeletonRows rows={3} label={t('specs.feedback.item.loading')} /> : <FeedbackProblemNotice problem={load.problem} onRetry={() => void read()} />)
  const item = load.item

  async function change(body: { status?: FeedbackStatus; themeId?: string | null; duplicateOf?: string | null }) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setConflict(false)
    try {
      const answer = await changeItem(client, org.orgId, item, body)
      order.changed()
      setLoad({ status: 'ready', item: answer.item })
      if (body.duplicateOf) keepUnsent(unsentDuplicate(item.id), null)
      onChanged?.(item, answer.item)
    } catch (error) {
      const found = feedbackProblem(error)
      const current = detailsOf(error)?.current as FeedbackItem | undefined
      if (found.conflict) {
        setConflict(true)
        if (current && typeof current === 'object' && current.id === item.id) setLoad({ status: 'ready', item: current })
        else await read()
      } else setProblem(found)
    } finally {
      setBusy(false)
    }
  }

  async function duplicate(key: string) {
    if (key === item.key) return setProblem({ key: 'specs.feedback.item.duplicateSelf' })
    setBusy(true)
    try {
      const other = await findItemByKey(client, org.orgId, project.id, key)
      setBusy(false)
      if (!other) return setProblem({ key: 'specs.feedback.item.noSuchItem', values: { key } })
      await change({ duplicateOf: other.id })
    } catch (error) {
      setBusy(false)
      setProblem(feedbackProblem(error))
    }
  }

  const withLinks = (links: readonly FeedbackLink[]) => setLoad({ status: 'ready', item: { ...item, links: [...links] } })

  // files are added beside other changes: a later answer never takes back a file an earlier one brought
  const withFiles = (files: FeedbackAttachment[]) =>
    setLoad((current) => {
      if (current.status !== 'ready') return current
      const missing = current.item.attachments.filter((a) => a.status === 'ready' && !files.some((f) => f.id === a.id))
      return { status: 'ready', item: { ...current.item, attachments: [...missing, ...files] } }
    })

  async function quote(input: { themeId: string; text: string; start: number; end: number }) {
    if (quoteBusy) return
    setQuoteBusy('new')
    setQuoteFailure(null)
    setQuoted(null)
    try {
      const { themeId, ...words } = input
      const answer = await client.call('specs.themeQuotes.create', { params: { orgId: org.orgId, themeId }, body: { itemId: item.id, ...words } }, { idempotencyKey: createIdempotencyKey() })
      const others = item.quotes.filter((q) => q.id !== answer.quote.id)
      const quotes = [...others, answer.quote].sort((a, b) => a.start - b.start || a.end - b.end || a.theme.key.localeCompare(b.theme.key))
      setLoad({ status: 'ready', item: { ...item, quotes } })
      setQuoted(answer.quote.theme.key)
      keepUnsent(unsentQuote(item.id), null)
      clearPicked()
      setQuoteForms((n) => n + 1)
      document.getSelection?.()?.removeAllRanges()
    } catch (error) {
      setQuoteFailure(quoteProblem(error))
    } finally {
      setQuoteBusy(null)
    }
  }

  async function unquote(quoteId: string) {
    if (quoteBusy) return
    setQuoteBusy(quoteId)
    setQuoteFailure(null)
    setQuoted(null)
    try {
      await client.call('specs.themeQuotes.delete', { params: { orgId: org.orgId, quoteId } })
      setLoad({ status: 'ready', item: { ...item, quotes: item.quotes.filter((q) => q.id !== quoteId) } })
    } catch (error) {
      const found = feedbackProblem(error)
      // already removed by someone else: it is gone either way
      if (found.gone) setLoad({ status: 'ready', item: { ...item, quotes: item.quotes.filter((q) => q.id !== quoteId) } })
      else setQuoteFailure(found)
    } finally {
      setQuoteBusy(null)
    }
  }

  // Beside the list a theme is made by moving the message into it: without one there is nothing to quote in
  const isQuoteFormOnTheWay = canTriage && isBeside && readThemes === null && themesUnread === null
  const canQuote = canTriage && (!isBeside || themes.some((theme) => theme.status !== 'archived'))
  return frame(
    item.title,
      <FeedbackItemView
        isBeside={isBeside}
        {...(decide ? { decide: decide(item, busy), opensNext } : {})}
        {...(canTriage && onMove && item.status !== 'duplicate' && item.status !== 'declined' ? { onSort: () => onMove([movableItem(item)]) } : {})}
        orgSlug={org.slug}
        projectKey={project.key}
        item={item}
        themes={themes}
        themesUnread={<SpecsProblemNotice problem={themesUnread} onRetry={() => setThemesRound((n) => n + 1)} />}
        canTriage={canTriage}
        now={now}
        busy={busy}
        problem={problem}
        conflict={conflict}
        linkBusy={linkBusy}
        addLink={canTriage ? <AddFeedbackLink key={item.id} client={client} orgId={org.orgId} projectId={project.id} from={{ kind: 'item', id: item.id }} specs={specs} onAdded={(link) => withLinks(withLink(item.links, link))} /> : null}
        files={<FeedbackFiles client={client} orgId={org.orgId} itemId={item.id} files={item.attachments} missing={item.application?.missingFiles ?? []} canAdd={!project.switchedOff && mayAddFiles(item, me, canTriage, now)} onFiles={withFiles} />}
        lookedInto={item.alarm && <AlarmIncidents client={client} orgId={org.orgId} orgSlug={org.slug} itemId={item.id} seen={item.lastAt + item.alarm.state} now={now} />}
        mentionedIn={<MentionedIn orgId={org.orgId} projectId={project.id} orgSlug={org.slug} projectKey={project.key} kind="feedback" itemRef={item.key} client={client} />}
        forget={canTriage ? <ForgetSender client={client} orgId={org.orgId} item={item} onItem={(next) => setLoad({ status: 'ready', item: next })} /> : null}
        bodyRef={bodyRef}
        isQuoteFormOnTheWay={isQuoteFormOnTheWay}
        quoteForm={canQuote ? <QuoteForm key={quoteForms} itemId={item.id} body={item.body} themes={themes} picked={picked} isTranslated={isTranslated} busy={quoteBusy === 'new'} problem={quoteFailure} onQuote={(input) => void quote(input)} /> : null}
        quoted={quoted}
        quoteBusy={quoteBusy}
        onRemoveQuote={(quoteId) => void unquote(quoteId)}
        onStatus={(status) => void change({ status })}
        onTheme={(themeId) => void change({ themeId })}
        onDuplicate={(key) => void duplicate(key)}
        onRemoveLink={(linkId) => {
          setLinkBusy(linkId)
          void removeFeedbackLink(client, org.orgId, linkId).then((found) => {
            setLinkBusy(null)
            if (found) setProblem(found)
            else withLinks(item.links.filter((l) => l.id !== linkId))
          })
        }}
      />,
  )
}

/** FDB-2: the item beside the list of themes and new messages. */
export function FeedbackItemPane({ org, project, client, itemKey, round, onMove, onChanged, onTitle, takesFocus, walk, themes }: Pick<ItemControllerProps, 'org' | 'project' | 'client' | 'itemKey' | 'round'> & { onMove(items: readonly Movable[]): void; onChanged(): void; onTitle(title: string | null): void; takesFocus: boolean; walk: FeedbackWalk; themes: readonly Theme[] | null }) {
  const { t } = useTranslation()
  return (
    <ItemController
      org={org}
      project={project}
      client={client}
      itemKey={itemKey}
      isBeside
      round={round}
      onMove={onMove}
      onChanged={onChanged}
      first={walk.walk.take(itemKey)}
      firstThemes={themes}
      onItem={walk.onItem}
      missing={<p className="p-4 text-label" role="status" data-desk-missing="">{t('specs.feedback.desk.missing', { key: itemKey })}</p>}
      frame={(title, children) => <ItemFrame title={title} onTitle={onTitle} takesFocus={takesFocus}>{children}</ItemFrame>}
    />
  )
}

function ItemFrame({ title, onTitle, takesFocus, children }: { title: string | null; onTitle(title: string | null): void; takesFocus: boolean; children: ReactNode }) {
  const isThere = title !== null
  // the agent beside it can be what took the list's room, with a question in its box
  const heading = useTitleFocus<HTMLHeadingElement>(isThere && takesFocus)
  useEffect(() => onTitle(title), [title, onTitle])
  return (
    <article className="flex min-w-0 flex-col gap-2" aria-labelledby={isThere ? 'desk-item-title' : undefined}>
      {isThere && (
        <h2 id="desk-item-title" ref={heading} tabIndex={-1} className="text-title wrap-anywhere outline-none" dir="auto">{title}</h2>
      )}
      {children}
    </article>
  )
}

/** EAS-3: a message as a page of its own, gone through from the list of all feedback, with the filters of that list. */
function WalkedItem({ org, project, itemKey, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const canTriage = mayTriage(project)
  const search = useShellSearch()
  const [connect, agent] = useSearchAndAgent(org, project)
  const [title, setTitle] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const themes = useThemes(client, org.orgId, project.id, round)
  const walked = useFeedbackWalk({ org, project, client, itemKey, search, themes })
  const { walk, state, back, name } = walked
  const [opensNext, setOpensNext] = useOpensNext()
  const [moving, setMoving] = useState<readonly Movable[] | null>(null)
  const again = useCallback(() => {
    setRound((n) => n + 1)
    void walk.look()
  }, [walk])
  const moves = useMoves(client, org.orgId, again)
  useProjectEvents(org.orgId, project.id, again)
  useAppliedFeedback(org.orgId, again)

  /** A button decided it: with the switch on the next one opens, whatever the list is of. */
  const decided = async (what: Promise<MoveResult | null>) => {
    const result = await what
    if (opensNext && result?.moved === 1) await walk.decided(true)
  }
  const changed = async (before: FeedbackItem, after: FeedbackItem) => {
    setRound((n) => n + 1)
    if (!opensNext) return void walk.look()
    if (await walk.decided()) moves.tell(movableItem(before), after.updatedAt)
  }
  const decide = (item: FeedbackItem, isBusy: boolean) => {
    if (!canTriage) return null
    const [one, isLocked] = [[movableItem(item)], isBusy || moves.saving.size > 0]
    const isOpen = item.status !== 'done' && item.status !== 'declined' && item.status !== 'duplicate'
    return (
      <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label={t('specs.feedback.walk.decide')} data-feedback-decide="">
        <PrimaryButton className={`${SPECS_CONTROL} text-label-sm`} disabled={isLocked} onClick={() => setMoving(one)} data-decide="theme">{t(opensNext ? 'specs.feedback.walk.themeNext' : item.theme ? 'specs.feedback.desk.move.other' : 'specs.feedback.desk.move.into')}</PrimaryButton>
        {isOpen && <SecondaryButton className={`${SPECS_CONTROL} text-label-sm`} disabled={isLocked} title={t('specs.feedback.walk.closeSays')} onClick={() => void decided(moves.close(one))} data-decide="close">{t(opensNext ? 'specs.feedback.walk.closeNext' : 'specs.feedback.walk.close')}</SecondaryButton>}
        {isOpen && <SecondaryButton className={`${SPECS_CONTROL} text-label-sm`} disabled={isLocked} onClick={() => void decided(moves.decline(one))} data-decide="decline">{t(opensNext ? 'specs.feedback.walk.declineNext' : 'specs.feedback.desk.move.decline')}</SecondaryButton>}
      </div>
    )
  }
  const bar = (
    <PageBar
      title={name}
      back={back}
      walk={<WalkSteps state={state} label={name} title={title} onPress={(way) => walk.press(way)} />}
      actions={[agent]}
      menu={[{ id: 'places', entries: [connect, { id: 'desk', label: t('specs.feedback.desk.nav'), icon: MessageCircleQuestion, href: feedbackPath(org.slug, project.key) }, { id: 'all-themes', label: t('specs.feedback.desk.menu.allThemes'), icon: Layers3, href: themesPath(org.slug, project.key) }] }]}
    />
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={title ?? itemKey} bar={bar}>
      <ShownAs name={title} />
      <WalkNote state={state} onPress={(way) => walk.press(way)} onLook={() => void walk.look()} list={<ShellLink href={back} className={SPECS_LINK}>{t('specs.walk.back')}</ShellLink>} />
      <ItemController
        key={itemKey}
        org={org}
        project={project}
        itemKey={itemKey}
        client={client}
        first={walk.take(itemKey)}
        firstThemes={themes}
        round={round}
        onItem={walked.onItem}
        onChanged={(before, after) => void changed(before, after)}
        decide={decide}
        opensNext={canTriage && (
          <label className="flex min-w-0 items-start gap-2 text-label-sm pointer-coarse:min-h-11 pointer-coarse:items-center">
            <input type="checkbox" role="switch" className="mt-0.5 size-4 shrink-0 pointer-coarse:mt-0" checked={opensNext} onChange={(event) => setOpensNext(event.target.checked)} data-opens-next="" />
            <span className="min-w-0">{t('specs.feedback.walk.opensNext')}</span>
          </label>
        )}
        missing={<p className="text-label" role="status" data-walk-missing="">{t('specs.feedback.desk.missing', { key: itemKey })}</p>}
        frame={(is, children) => <WalkedFrame title={is} onTitle={setTitle}>{children}</WalkedFrame>}
      />
      <div aria-live="polite" className="pointer-events-none sticky bottom-3 z-10 flex justify-center"><MoveNotice moves={moves} /></div>
      {moving && (
        <MoveDialog
          items={moving}
          themes={themes ?? []}
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          onClose={() => setMoving(null)}
          onMove={(to) => {
            setMoving(null)
            void decided(moves.move(moving, to))
          }}
        />
      )}
    </ProjectFrame>
  )
}

function WalkedFrame({ title, onTitle, children }: { title: string | null; onTitle(title: string | null): void; children: ReactNode }) {
  const heading = useTitleFocus<HTMLHeadingElement>(title !== null)
  useEffect(() => onTitle(title), [title, onTitle])
  return (
    <article className="flex min-w-0 flex-col gap-2" aria-labelledby={title === null ? undefined : 'walked-title'}>
      {title !== null && (
        <h1 id="walked-title" ref={heading} tabIndex={-1} className="text-title wrap-anywhere outline-none" dir="auto" data-names-page="">{title}</h1>
      )}
      {children}
    </article>
  )
}

export default function FeedbackItemPage({ projectKey, itemKey, client = platform }: { projectKey: string; itemKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <WalkedItem key={`${org.orgId}:${project.id}`} org={org} project={project} itemKey={itemKey} client={client} />} />
}
