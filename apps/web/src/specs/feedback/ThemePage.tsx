/**
 * One theme, `/o/:orgSlug/specs/:projectKey/feedback/themes/THM-3` (SAG-05 step 6): its description, status and counts,
 * its quotes (FB-1: the words people quoted from items, newest first, each linking back to its item), the items it
 * groups (newest first), and the specs and work items linked to it.
 *
 * FB-2: its Details: type, priority, feature, assignee, labels and brief (`theme-fields.tsx`), changed in place by
 * people who may triage, read by everyone else.
 *
 * SCP-8: its Business case (`theme-case.tsx`): the problem, the value, the cost and the decision.
 *
 * People who may triage edit its title, description and status, and turn it into work: **Create work item** makes an
 * SPC-10 work item whose description lists the theme's item keys and a link back, **Create spec** a feature spec; the
 * theme then links to what was made (the server also needs the person's right to make it). Each create sends one
 * `Idempotency-Key`, so a retried press makes one.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Inbox, Link2, Quote } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, THEME_STATUSES, type FeedbackLink, type FeedbackQuote, type FeedbackSummary, type SpecProjectDetail, type ThemeDetail, type ThemeStatus, type UpdateThemeBody } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_CONTROL, SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LIST, SPECS_SECTION } from '../components/specs-styles'
import { useSpecsByName, type SpecsClient } from '../hooks/useSpecsProject'
import { useAnswerOrder } from '../hooks/answer-order'
import { useOpened, writtenMeanwhile } from '../../shell/opened'
import { WithProject } from '../pages/WithProject'
import { feedbackItemPath, specPath, workItemPath } from '../paths'
import { MentionedIn } from '../design-docs/MentionedIn'
import { AddFeedbackLink, FeedbackLinksView, removeFeedbackLink, withLink } from './FeedbackLinks'
import { findThemeByKey } from './lookups'
import { feedbackProblem, mayTriage, THEME_STATUS_KEYS, type FeedbackProblem } from './model'
import { FeedbackNav, FeedbackProblemNotice, LabelledSelect, StatusBadge, ThemeStatusBadge } from './parts'
import { QuoteList } from './quotes'
import { ThemeCaseSection } from './theme-case'
import { ThemeDetails, useThemeChoices, type ThemeChoices } from './theme-fields'
import { countsWords, ThemeForm } from './ThemesPage'
import { useAppliedFeedback } from '../agent/chat/applied'
import { useAgentContext } from '../agent/chat/drawer-state'

export const THEME_ITEMS_PAGE = 100

export type Made = { kind: 'work_item'; key: string } | { kind: 'spec'; slug: string }

export interface ThemeViewProps {
  orgSlug: string
  projectKey: string
  theme: ThemeDetail
  items: readonly FeedbackSummary[] | null
  moreItems: boolean
  canTriage: boolean
  busy?: string | null
  problem?: FeedbackProblem | null
  made?: Made | null
  editing?: ReactNode
  addLink?: ReactNode
  /** SCP-8: the Business case section. */
  businessCase?: ReactNode
  /** FB-2: what the Details' selects offer (none: the theme's own values only). */
  choices?: ThemeChoices
  /** FB-2: the brief editor's refusal. */
  briefProblem?: FeedbackProblem | null
  onFields?(body: UpdateThemeBody, then?: (stored: ThemeDetail) => void): void
  /** The documents that mention it. */
  mentionedIn?: ReactNode
  /** The theme's quotes, newest first (null while they load), and how many it has. */
  quotes?: readonly FeedbackQuote[] | null
  quoteTotal?: number
  onRemoveQuote?(quoteId: string): void
  onEdit(): void
  onStatus(status: ThemeStatus): void
  onCreateWorkItem(): void
  onCreateSpec(): void
  onRemoveLink(linkId: string): void
}

export function ThemeView(props: ThemeViewProps) {
  const { t } = useTranslation()
  const { orgSlug, projectKey, theme, items, canTriage } = props
  // what came of a press is said above the details, which a long business case puts out of sight of the button
  const outcome = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (props.made || props.problem) outcome.current?.scrollIntoView({ block: 'nearest' })
  }, [props.made, props.problem])
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-theme-page={theme.key}>
      <FeedbackNav orgSlug={orgSlug} projectKey={projectKey} current={null} />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          <span className="font-mono" data-theme-key="">{theme.key}</span>
          <ThemeStatusBadge status={theme.status} />
          <span className="text-foreground/70" data-theme-counts="">{countsWords(theme.counts, t)}</span>
        </div>
        {theme.description && <p className="max-w-3xl whitespace-pre-wrap break-words text-label" data-theme-description="">{theme.description}</p>}
      </div>

      <div aria-live="polite" ref={outcome} className="scroll-my-20 empty:sr-only" data-theme-outcome="">
        {props.made && (
          <Notice tone="info">
            {props.made.kind === 'work_item' ? (
              <>
                {t('specs.feedback.theme.madeWorkItem')}{' '}
                <ShellLink href={workItemPath(orgSlug, projectKey, props.made.key)} className="font-mono underline underline-offset-2">{props.made.key}</ShellLink>
              </>
            ) : (
              <>
                {t('specs.feedback.theme.madeSpec')}{' '}
                <ShellLink href={specPath(orgSlug, projectKey, props.made.slug)} className="underline underline-offset-2">{props.made.slug}</ShellLink>
              </>
            )}
          </Notice>
        )}
        <FeedbackProblemNotice problem={props.problem ?? null} />
      </div>

      <ThemeDetails
        theme={theme}
        orgSlug={orgSlug}
        projectKey={projectKey}
        canTriage={canTriage}
        choices={props.choices ?? { people: [], features: [] }}
        busy={props.busy === 'fields'}
        briefProblem={props.briefProblem ?? null}
        onChange={(body, then) => props.onFields?.(body, then)}
      />

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          {props.businessCase}

          <section className={SPECS_SECTION} aria-label={t('specs.feedback.quotes.themeQuotes')} data-theme-quotes="">
            <h3 className={SPECS_HEADING}>
              <Quote aria-hidden="true" className={SPECS_HEADING_ICON} />
              {t('specs.feedback.quotes.themeQuotes')} <span className="font-normal text-foreground/70" data-theme-quote-count="">{t('specs.feedback.quotes.count', { count: props.quoteTotal ?? theme.quoteCount })}</span>
            </h3>
            {props.quotes === undefined || props.quotes === null ? (
              <SkeletonRows rows={2} label={t('specs.feedback.quotes.loading')} />
            ) : props.quotes.length === 0 ? (
              <p className="text-label-sm text-foreground/70" data-theme-quotes-empty="">{t(canTriage ? 'specs.feedback.quotes.empty' : 'specs.feedback.quotes.emptyRead')}</p>
            ) : (
              <QuoteList orgSlug={orgSlug} projectKey={projectKey} quotes={props.quotes} of="theme" canTriage={canTriage} busy={props.busy ?? null} onRemove={(quoteId) => props.onRemoveQuote?.(quoteId)} />
            )}
            {props.quotes && props.quoteTotal !== undefined && props.quoteTotal > props.quotes.length && (
              <p className="text-label-sm text-foreground/70">{t('specs.feedback.quotes.more', { count: props.quotes.length, total: props.quoteTotal })}</p>
            )}
          </section>

          <section className={SPECS_SECTION} aria-label={t('specs.feedback.theme.items')} data-theme-items="">
            <h3 className={SPECS_HEADING}><Inbox aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.theme.items')}</h3>
            {items === null ? (
              <SkeletonRows rows={2} />
            ) : items.length === 0 ? (
              <p className="text-label-sm text-foreground/70">{t('specs.feedback.themes.noItems')}</p>
            ) : (
              <ul className={SPECS_LIST}>
                {items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-label-sm" data-theme-item={item.key}>
                    <ShellLink href={feedbackItemPath(orgSlug, projectKey, item.key)} className="font-mono underline-offset-2 hover:underline">{item.key}</ShellLink>
                    <span className="min-w-0 break-words">{item.title}</span>
                    <StatusBadge status={item.status} />
                  </li>
                ))}
              </ul>
            )}
            {props.moreItems && <p className="text-label-sm text-foreground/70">{t('specs.feedback.theme.moreItems', { count: THEME_ITEMS_PAGE })}</p>}
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {canTriage && (
            <section className={SPECS_SECTION} aria-label={t('specs.feedback.theme.actions')} data-theme-actions="">
              <div className="flex flex-wrap items-end gap-2">
                <PrimaryButton className={`${SPECS_CONTROL} text-label-sm`} onClick={props.onCreateWorkItem} disabled={Boolean(props.busy)} data-theme-create-work-item="" data-link-something="">
                  {props.busy === 'work_item' ? t('specs.feedback.theme.creating') : t('specs.feedback.theme.createWorkItem')}
                </PrimaryButton>
                <SecondaryButton className={`${SPECS_CONTROL} text-label-sm`} onClick={props.onCreateSpec} disabled={Boolean(props.busy)} data-theme-create-spec="">
                  {props.busy === 'spec' ? t('specs.feedback.theme.creating') : t('specs.feedback.theme.createSpec')}
                </SecondaryButton>
                <SecondaryButton className={`${SPECS_CONTROL} text-label-sm`} onClick={props.onEdit} disabled={Boolean(props.busy)} data-theme-edit="">{t('specs.feedback.theme.edit')}</SecondaryButton>
                <LabelledSelect inPanel id="theme-status" label={t('specs.feedback.field.status')} value={theme.status} disabled={Boolean(props.busy)} onChange={(event) => props.onStatus(event.target.value as ThemeStatus)} data-theme-set-status="">
                  {THEME_STATUSES.map((s) => <option key={s} value={s}>{t(THEME_STATUS_KEYS[s])}</option>)}
                </LabelledSelect>
              </div>
              {props.editing}
            </section>
          )}

          <section className={SPECS_SECTION} aria-label={t('specs.feedback.item.links')} data-feedback-section="links">
            <h3 className={SPECS_HEADING}><Link2 aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.item.links')}</h3>
            <FeedbackLinksView orgSlug={orgSlug} projectKey={projectKey} links={theme.links} canTriage={canTriage} busy={props.busy} onRemove={props.onRemoveLink} />
            {props.addLink}
          </section>
          {props.mentionedIn}
        </div>
      </div>
    </div>
  )
}

export type ThemeLoad = { status: 'loading' } | { status: 'notFound' } | { status: 'error'; problem: FeedbackProblem } | { status: 'ready'; theme: ThemeDetail }

export interface ThemeWork {
  load: ThemeLoad
  read(): Promise<void>
  /** The theme as an answer of the server gave it, or as the page knows it to be now. */
  change(next: (theme: ThemeDetail) => ThemeDetail): void
  /** What `ThemeView` shows and does; null until the theme is there. */
  view: ThemeViewProps | null
}

/**
 * One theme and everything that can be done with it, for the screen that begins with the question
 * (FDB-2, `desk/ThemePane.tsx`). `withLists`: its quotes and its items are read too; that screen reads what people said by itself.
 */
export function useThemeWork({ org, project, themeKey, client, withLists = true }: { org: CurrentOrg; project: SpecProjectDetail; themeKey: string; client: SpecsClient; withLists?: boolean }): ThemeWork {
  const { t } = useTranslation()
  const canTriage = mayTriage(project)
  const [load, setLoad] = useState<ThemeLoad>({ status: 'loading' })
  const [items, setItems] = useState<readonly FeedbackSummary[] | null>(null)
  const [moreItems, setMoreItems] = useState(false)
  const [quotes, setQuotes] = useState<{ quotes: readonly FeedbackQuote[]; total: number } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [made, setMade] = useState<Made | null>(null)
  const [editing, setEditing] = useState(false)
  /** The title and the description as they were when the form was opened. */
  const words = useOpened<{ title: string; description: string | null }>({ title: '', description: null })
  const [editProblem, setEditProblem] = useState<FeedbackProblem | null>(null)
  const [briefProblem, setBriefProblem] = useState<FeedbackProblem | null>(null)
  const specs = useSpecsByName(org.orgId, project.id, client)
  // read again after a refused feature or assignee: the lists may still offer one that is gone
  const [choicesRound, setChoicesRound] = useState(0)
  const choices = useThemeChoices(client, org.orgId, project.id, choicesRound)

  const order = useAnswerOrder()
  const lists = useAnswerOrder()
  const read = useCallback(async () => {
    const counts = order.ask()
    const listsCount = lists.ask()
    try {
      const found = await findThemeByKey(client, org.orgId, project.id, themeKey)
      if (!found) return counts() ? setLoad({ status: 'notFound' }) : undefined
      const answer = await client.call('specs.themes.get', { params: { orgId: org.orgId, themeId: found.id } })
      if (counts()) setLoad({ status: 'ready', theme: answer.theme })
      if (!withLists) return
      const [page, quoted] = await Promise.all([
        client.call('specs.feedback.list', { params: { orgId: org.orgId, projectId: project.id }, query: { theme: found.id, limit: THEME_ITEMS_PAGE } }),
        client.call('specs.themeQuotes.list', { params: { orgId: org.orgId, themeId: found.id } }),
      ])
      if (!listsCount()) return
      setItems(page.items)
      setMoreItems(page.nextCursor !== null)
      setQuotes(quoted)
    } catch (error) {
      const found = feedbackProblem(error)
      setLoad((current) => (current.status === 'ready' ? current : found.gone || found.notAllowed ? { status: 'notFound' } : { status: 'error', problem: found }))
    }
  }, [client, lists, order, org.orgId, project.id, themeKey, withLists])

  useEffect(() => {
    void read()
  }, [read])
  useAppliedFeedback(org.orgId, () => void read())
  // the agent drawer reads this theme first (AGT-1)
  useAgentContext(load.status === 'ready' ? { context: { kind: 'theme', themeId: load.theme.id }, label: `${load.theme.key} ${load.theme.title}` } : null)

  const change = useCallback((next: (theme: ThemeDetail) => ThemeDetail) => setLoad((current) => (current.status === 'ready' ? { status: 'ready', theme: next(current.theme) } : current)), [])
  if (load.status !== 'ready') return { load, read, change, view: null }
  const theme = load.theme

  async function run(what: string, call: () => Promise<void>) {
    if (busy) return
    setBusy(what)
    setProblem(null)
    try {
      await call()
    } catch (error) {
      const found = feedbackProblem(error)
      setProblem(found)
      if (found.madeMeanwhile) void read()
    } finally {
      setBusy(null)
    }
  }

  /** What stands beside the buttons that make something: one that somebody else made since is not made a second time. */
  const seen = (kind: 'work_item' | 'spec') => theme.links.filter((l) => l.toKind === kind).map((l) => l.id)

  const createSpec = () =>
    void run('spec', async () => {
      const answer = await client.call('specs.themes.createSpec', { params: { orgId: org.orgId, themeId: theme.id }, body: { type: 'feature', seen: seen('spec') } }, { idempotencyKey: createIdempotencyKey() })
      setMade({ kind: 'spec', slug: answer.spec.slug })
      withLinks([...theme.links, answer.link])
    })

  const withLinks = (links: readonly FeedbackLink[]) => setLoad({ status: 'ready', theme: { ...theme, links: [...links] } })

  const view: ThemeViewProps = {
    orgSlug: org.slug,
    projectKey: project.key,
    theme,
    items,
    moreItems,
    canTriage,
    busy,
    problem,
    made,
    quotes: quotes?.quotes ?? null,
    choices,
    briefProblem,
    onFields: (body, then) => {
      if (busy) return
      setBusy('fields')
      setProblem(null)
      setBriefProblem(null)
      void client.call('specs.themes.update', { params: { orgId: org.orgId, themeId: theme.id }, body }).then(
        (answer) => {
          setBusy(null)
          setLoad({ status: 'ready', theme: answer.theme })
          then?.(answer.theme)
        },
        (error: unknown) => {
          setBusy(null)
          const found = feedbackProblem(error)
          // the brief's own refusal goes under its editor; the rest above the page's actions
          if (body.brief !== undefined && found.field === 'brief') setBriefProblem(found)
          else setProblem(found)
          // somebody else changed the theme meanwhile: show it as it is now, with what was typed here kept
          if (found.conflict) void read()
          if (found.key === 'specs.feedback.theme.errors.feature' || found.key === 'specs.feedback.theme.errors.assignee') setChoicesRound((n) => n + 1)
        },
      )
    },
    ...(quotes ? { quoteTotal: quotes.total } : {}),
    onRemoveQuote: (quoteId) =>
      void run(quoteId, async () => {
        await unlessGone(client.call('specs.themeQuotes.delete', { params: { orgId: org.orgId, quoteId } }))
        setQuotes((current) => (current ? { quotes: current.quotes.filter((q) => q.id !== quoteId), total: Math.max(0, current.total - 1) } : current))
      }),
    editing: editing ? (
      <ThemeForm
        initial={{ title: theme.title, description: theme.description }}
        submitLabel={busy === 'edit' ? t('specs.feedback.theme.saving') : t('specs.feedback.theme.save')}
        busy={busy === 'edit'}
        problem={editProblem}
        onCancel={() => setEditing(false)}
        onSubmit={(_values, changed) => {
          if (Object.keys(changed).length === 0) return setEditing(false)
          setBusy('edit')
          setEditProblem(null)
          void words.send((was) => client.call('specs.themes.update', { params: { orgId: org.orgId, themeId: theme.id }, body: { ...changed, was } })).then(
            (answer) => {
              setBusy(null)
              setEditing(false)
              setLoad({ status: 'ready', theme: answer.theme })
            },
            (error: unknown) => {
              setBusy(null)
              setEditProblem(feedbackProblem(error))
              // what stands on the page is old; the form keeps what was typed
              if (writtenMeanwhile(error)) void read()
            },
          )
        }}
      />
    ) : null,
    addLink: canTriage ? <AddFeedbackLink client={client} orgId={org.orgId} projectId={project.id} from={{ kind: 'theme', id: theme.id }} specs={specs} onAdded={(link) => withLinks(withLink(theme.links, link))} /> : null,
    businessCase: (
      <ThemeCaseSection
        client={client}
        orgId={org.orgId}
        projectId={project.id}
        orgSlug={org.slug}
        projectKey={project.key}
        theme={theme}
        canTriage={canTriage}
        creating={busy !== null}
        onCase={(next) => setLoad((current) => (current.status === 'ready' ? { status: 'ready', theme: { ...current.theme, case: next, caseState: next?.state ?? null } } : current))}
        onReload={() => void read()}
        onCreateSpec={createSpec}
      />
    ),
    mentionedIn: <MentionedIn orgId={org.orgId} projectId={project.id} orgSlug={org.slug} projectKey={project.key} kind="theme" itemRef={theme.key} client={client} />,
    onEdit: () => {
      words.saw({ title: theme.title, description: theme.description })
      setEditProblem(null)
      setEditing(true)
    },
    onStatus: (status) =>
      void run('status', async () => {
        const answer = await client.call('specs.themes.update', { params: { orgId: org.orgId, themeId: theme.id }, body: { status } })
        setLoad({ status: 'ready', theme: answer.theme })
      }),
    onCreateWorkItem: () =>
      void run('work_item', async () => {
        const answer = await client.call('specs.themes.createWorkItem', { params: { orgId: org.orgId, themeId: theme.id }, body: { seen: seen('work_item') } }, { idempotencyKey: createIdempotencyKey() })
        setMade({ kind: 'work_item', key: answer.workItem.key })
        withLinks([...theme.links, answer.link])
      }),
    onCreateSpec: createSpec,
    onRemoveLink: (linkId) =>
      void run(linkId, async () => {
        const found = await removeFeedbackLink(client, org.orgId, linkId)
        if (found) setProblem(found)
        else withLinks(theme.links.filter((l) => l.id !== linkId))
      }),
  }
  return { load, read, change, view }
}

function ThemeController({ org, project, themeKey, client }: { org: CurrentOrg; project: SpecProjectDetail; themeKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { load, read, view } = useThemeWork({ org, project, themeKey, client })
  useShownAs(view?.theme.title)
  if (load.status === 'notFound') return <NotFoundPage />
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={view?.theme.title ?? themeKey} connections={view ? `theme:${themeKey}` : null}>
      {view ? <ThemeView {...view} /> : load.status === 'error' ? <FeedbackProblemNotice problem={load.problem} onRetry={() => void read()} /> : <SkeletonRows rows={3} label={t('specs.feedback.theme.loading')} />}
    </ProjectFrame>
  )
}

export default function ThemePage({ projectKey, themeKey, client = platform }: { projectKey: string; themeKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ThemeController key={`${org.orgId}:${project.id}:${themeKey}`} org={org} project={project} themeKey={themeKey} client={client} />} />
}
