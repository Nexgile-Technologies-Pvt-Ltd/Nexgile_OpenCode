/**
 * A theme's planning fields (FB-2): its type, priority, feature, assignee, labels and brief.
 *
 * - `ThemeFieldsLine`: the fields a row of the themes list shows, after the title (only those that are set).
 * - `ThemeDetails`: the theme page's Details section. People who may triage change each field where it is: a select
 *   saves at once, a label is added by name (several with commas; a name the project does not have yet becomes one of
 *   its labels) and removed with its ×, and the brief opens an editor with Save and Cancel. Everyone else reads them.
 * - `useThemeChoices`: what the selects offer: the project's members who may triage, with the organisation's Owners and
 *   Admins, who may triage in every project (the server checks the assignee again), and its live feature documents, in
 *   the features' tree order.
 *
 * Every name, title, label and the brief are shown as text: the brief as Markdown drawn as elements (the comments'
 * parser), never as HTML.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  checkThemeFields,
  FEEDBACK_LIMITS,
  THEME_TYPES,
  WORK_ITEM_LIMITS,
  WORK_ITEM_PRIORITIES,
  type FeatureTreeNode,
  type SpecProjectMember,
  type Theme,
  type ThemeDetail,
  type ThemeType,
  type UpdateThemeBody,
  type WorkItemPriority,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ListChecks } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { documentsApart } from '../by-name'
import { CommentMarkdown } from '../comments/markdown'
import { isNotTheirs, NotRead, notRead } from '../components/choices'
import { ShellLink } from '../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import { emptied } from '../hooks/emptied'
import { changesDocuments, changesPeople, useChoicesRound } from '../hooks/use-choices'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PRIORITY_KEYS } from '../items/model'
import { pasteMarkdown } from '../markdown-paste'
import { readOrgPeople } from '../org-people'
import { namesToldApart } from '../people-order'
import { withOrgAdmins } from '../project-people'
import { featurePath } from '../paths'
import { FEEDBACK_TRIAGERS, roleThatCounts } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import { parseLabelLine } from '../tests/model'
import { fieldProblem, THEME_TYPE_KEYS, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, TEXTAREA } from './parts'

/** 100 a page: SPC-01 allows 500 members in a project. */
const PEOPLE_PAGES_MAX = 5

export interface ThemePerson {
  userId: string
  displayName: string | null
}

/** The members a theme can be given to: those who may triage feedback, as the server counts it. */
export const triagersOf = (members: readonly SpecProjectMember[]): ThemePerson[] =>
  members.filter((m) => FEEDBACK_TRIAGERS.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName }))

export interface ThemeChoices {
  /** Who may triage the project's feedback, by name. */
  people: readonly ThemePerson[]
  /** The project's live features, depth first. */
  features: readonly FeatureTreeNode[]
  /** The lists that could not be read, or not whole: `ThemeChoicesNotRead` says so. */
  unread?: { people: SpecsProblem | null; features: SpecsProblem | null }
  again?(): void
}

/**
 * The selects' choices; a list that cannot be read stays as it was, and is named in `unread` (the theme's own values still show). They are read again
 * when people or features of the project change, and with a new `round` (after a refused feature or assignee, which the lists
 * may still offer).
 */
export function useThemeChoices(client: SpecsClient, orgId: string, projectId: string, round = 0): ThemeChoices {
  const [people, setPeople] = useState<readonly ThemePerson[]>([])
  const [features, setFeatures] = useState<readonly FeatureTreeNode[]>([])
  const [unread, setUnread] = useState<NonNullable<ThemeChoices['unread']>>({ people: null, features: null })
  const [turn, setTurn] = useState(0)
  const changed = useChoicesRound(orgId, projectId, (event) => changesPeople(event) || changesDocuments(event))
  useEffect(() => {
    let live = true
    void (async () => {
      const out: ThemePerson[] = []
      let problem: SpecsProblem | null = null
      // a guest of the project does not see who is in the organisation: the project's own members then
      const known: Parameters<typeof namesToldApart>[0][number][] = []
      const orgPeople = readOrgPeople(client, orgId).then((answer) => answer.people.filter((p) => !p.accountDeleted), (error: unknown) => {
        // without them the organisation's Owners and Admins are missing among the choices
        const why = notRead('people', error)
        if (!isNotTheirs(why)) problem = why
        return []
      })
      let cursor: string | undefined
      try {
        for (let page = 0; page < PEOPLE_PAGES_MAX; page++) {
          const answer = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
          out.push(...triagersOf(answer.items))
          known.push(...answer.items)
          if (!answer.nextCursor || answer.nextCursor === cursor) break
          cursor = answer.nextCursor
        }
      } catch (error) {
        // the choices stay as read
        problem = notRead('people', error)
      }
      const inOrg = await orgPeople
      const told = namesToldApart([...known, ...inOrg])
      const everybody = withOrgAdmins(out, inOrg).map((p) => (told.has(p.userId) ? { ...p, displayName: told.get(p.userId)! } : p))
      if (!live) return
      setPeople((now) => (problem !== null && now.length > 0 ? now : everybody))
      setUnread((now) => ({ ...now, people: problem }))
    })()
    void client.call('specs.features.tree', { params: { orgId, projectId } }).then(
      (answer) => {
        if (!live) return
        setFeatures(answer.items)
        setUnread((now) => ({ ...now, features: null }))
      },
      (error: unknown) => live && setUnread((now) => ({ ...now, features: notRead('features', error) })),
    )
    return () => {
      live = false
    }
  }, [client, orgId, projectId, round, turn, changed])
  return { people, features, unread, again: useCallback(() => setTurn((now) => now + 1), []) }
}

/** Under the selects: which of their lists could not be read, with Retry. Nothing while all is well. */
export function ThemeChoicesNotRead({ choices }: { choices: ThemeChoices | undefined }) {
  const again = choices?.again ?? (() => {})
  return (
    <>
      <NotRead choices={{ problem: choices?.unread?.features ?? null, again }} />
      <NotRead choices={{ problem: choices?.unread?.people ?? null, again }} />
    </>
  )
}

type T = (key: string, values?: Record<string, unknown>) => string

/** A feature's words in a select: its title (or name), indented by its level in the tree. */
export function featureOptionLabel(f: Pick<FeatureTreeNode, 'name' | 'title' | 'level'>): string {
  return `${'\u00a0\u00a0'.repeat(Math.max(0, f.level - 1))}${f.title || f.name}`
}

/** The features as the choices of a select, two of one title told apart. */
export function featureOptions(features: ReadonlyArray<Pick<FeatureTreeNode, 'id' | 'name' | 'title' | 'level'>>): Array<{ id: string; label: string }> {
  const titles = documentsApart(features)
  return features.map((f) => ({ id: f.id, label: featureOptionLabel({ ...f, title: titles.get(f.id)! }) }))
}

/** The assignee's words: their name, "Former member" once they left, "Unnamed member" without a name. */
export function assigneeWords(assignee: NonNullable<Theme['assignee']>, t: T): string {
  if (assignee.former) return t('specs.feedback.themes.field.formerMember')
  return assignee.name || t('specs.feedback.themes.field.unnamedMember')
}

/** The labels as plain-text chips; `onRemove` adds a × to each. */
function ThemeLabelChips({ labels, onRemove, disabled }: { labels: Theme['labels']; onRemove?: (id: string) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  if (labels.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-wrap gap-1" data-theme-labels="">
      {labels.map((l) => (
        <li key={l.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-theme-label={l.name}>
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: l.colour }} />
          <span className="min-w-0 truncate" dir="auto">{l.name}</span>
          {onRemove && (
            <button
              type="button"
              className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
              disabled={disabled}
              aria-label={t('specs.feedback.themes.field.removeLabel', { name: l.name })}
              onClick={() => onRemove(l.id)}
              data-theme-label-remove={l.name}
            >
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** A list row's fields after its title: type, priority, feature, assignee and labels, those that are set. */
export function ThemeFieldsLine({ theme, orgSlug, projectKey }: { theme: Theme; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const parts: Array<{ key: string; node: ReactNode }> = []
  if (theme.type) parts.push({ key: 'type', node: <span data-theme-type={theme.type}>{t(THEME_TYPE_KEYS[theme.type])}</span> })
  if (theme.priority !== 'none') parts.push({ key: 'priority', node: <span data-theme-priority={theme.priority}>{t('specs.feedback.themes.field.priorityIs', { priority: t(PRIORITY_KEYS[theme.priority]) })}</span> })
  if (theme.feature)
    parts.push({
      key: 'feature',
      node: (
        <ShellLink href={featurePath(orgSlug, projectKey, theme.feature.name)} className="underline-offset-2 hover:underline" data-theme-feature={theme.feature.name}>
          {theme.feature.title || theme.feature.name}
        </ShellLink>
      ),
    })
  if (theme.assignee) parts.push({ key: 'assignee', node: <span data-theme-assignee={theme.assignee.userId}>{assigneeWords(theme.assignee, t)}</span> })
  if (parts.length === 0 && theme.labels.length === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-foreground/80" data-theme-fields="">
      {parts.map((p, i) => (
        <span key={p.key} className="min-w-0 break-words">
          {i > 0 && <span aria-hidden="true">{'· '}</span>}
          {p.node}
        </span>
      ))}
      <ThemeLabelChips labels={theme.labels} />
    </div>
  )
}

/** The brief a colleague saved while this person writes theirs. */
export function BriefOfOthers({ brief }: { brief: string | null }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3" data-theme-brief-now="">
      <p className="text-label-sm font-medium">{t('specs.feedback.themes.field.briefNow')}</p>
      {brief ? <CommentMarkdown body={brief} mentionLabel={(name) => name} /> : <p className="text-label-sm text-foreground/70">{t('specs.feedback.themes.field.briefNowEmpty')}</p>}
    </div>
  )
}

const FIELD = `${SPECS_FIELD} disabled:opacity-60`
const BRIEF_BYTES = (text: string) => new TextEncoder().encode(text).length

export interface ThemeDetailsProps {
  theme: ThemeDetail
  orgSlug: string
  projectKey: string
  canTriage: boolean
  choices: ThemeChoices
  /** A change is being saved: every control waits. */
  busy: boolean
  /** The brief's editor's refusal (its field). */
  briefProblem?: FeedbackProblem | null
  /** `then`: it is stored; the theme as it is now. */
  onChange(body: UpdateThemeBody, then?: (stored: ThemeDetail) => void): void
}

export function ThemeDetails({ theme, orgSlug, projectKey, canTriage, choices, busy, briefProblem, onChange }: ThemeDetailsProps) {
  const { t } = useTranslation()
  const id = useId()
  const [labelDraft, setLabelDraft] = useState('')
  const [briefDraft, setBriefDraft] = useState<string | null>(null)
  /** The brief the editor was opened on: another one by now is a colleague's, shown under it. */
  const [briefOpened, setBriefOpened] = useState<string | null>(null)
  const [briefLocal, setBriefLocal] = useState<FeedbackProblem | null>(null)
  /** This text was sent: a refusal from the server is about it, not about one that was cancelled. */
  const [briefSent, setBriefSent] = useState(false)
  const label = 'text-label-sm font-medium'
  const toAdd = parseLabelLine(labelDraft).filter((n) => !theme.labels.some((l) => l.name.toLowerCase() === n.toLowerCase()))
  const tooMany = theme.labels.length + toAdd.length > FEEDBACK_LIMITS.themeLabels
  const tooLong = toAdd.some((n) => n.length > WORK_ITEM_LIMITS.labelChars)
  // the theme's own feature and assignee stay offered when the lists do not hold them (a former member, a moved feature)
  const featureKnown = !theme.feature || choices.features.some((f) => f.id === theme.feature?.id)
  const assigneeKnown = !theme.assignee || choices.people.some((p) => p.userId === theme.assignee?.userId)
  const shownBriefProblem = briefLocal ?? (briefSent ? briefProblem : null) ?? null

  const row = (field: string, title: string, control: ReactNode) => (
    <div className="flex min-w-0 flex-col gap-1.5" data-theme-field-row={field}>
      {canTriage ? (
        <label htmlFor={`${id}-${field}`} className={label}>{title}</label>
      ) : (
        <span className={label}>{title}</span>
      )}
      <div className="min-w-0">{control}</div>
    </div>
  )
  const readOnly = (field: string, text: string | null, node?: ReactNode) => (
    <p id={`${id}-${field}`} className="min-w-0 break-words text-label-sm" data-theme-field-value={field}>
      {node ?? text ?? <span className="text-foreground/70">{t('specs.feedback.themes.field.notSet')}</span>}
    </p>
  )

  return (
    <section className={SPECS_SECTION} aria-labelledby={`${id}-heading`} data-theme-details="">
      <h3 id={`${id}-heading`} className={SPECS_HEADING}><ListChecks aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.themes.field.heading')}</h3>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @lg:grid-cols-2 @4xl:grid-cols-4">
      {row(
        'type',
        t('specs.feedback.themes.field.type'),
        canTriage ? (
          <select id={`${id}-type`} className={FIELD} value={theme.type ?? ''} disabled={busy} onChange={(event) => onChange({ type: (event.target.value || null) as ThemeType | null })} data-theme-set="type">
            <option value="">{t('specs.feedback.themes.field.notSet')}</option>
            {THEME_TYPES.map((v) => <option key={v} value={v}>{t(THEME_TYPE_KEYS[v])}</option>)}
          </select>
        ) : (
          readOnly('type', theme.type ? t(THEME_TYPE_KEYS[theme.type]) : null)
        ),
      )}
      {row(
        'priority',
        t('specs.feedback.themes.field.priority'),
        canTriage ? (
          <select id={`${id}-priority`} className={FIELD} value={theme.priority} disabled={busy} onChange={(event) => onChange({ priority: event.target.value as WorkItemPriority })} data-theme-set="priority">
            {WORK_ITEM_PRIORITIES.map((v) => <option key={v} value={v}>{t(PRIORITY_KEYS[v])}</option>)}
          </select>
        ) : (
          readOnly('priority', t(PRIORITY_KEYS[theme.priority]))
        ),
      )}
      {row(
        'feature',
        t('specs.feedback.themes.field.feature'),
        canTriage ? (
          <select id={`${id}-feature`} className={FIELD} value={theme.feature?.id ?? ''} disabled={busy} onChange={(event) => onChange({ featureId: event.target.value || null })} data-theme-set="feature">
            <option value="">{t('specs.feedback.themes.field.noFeature')}</option>
            {featureOptions(choices.features).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            {!featureKnown && theme.feature && <option value={theme.feature.id}>{theme.feature.title || theme.feature.name}</option>}
          </select>
        ) : (
          readOnly(
            'feature',
            null,
            theme.feature ? (
              <ShellLink href={featurePath(orgSlug, projectKey, theme.feature.name)} className="underline underline-offset-2">{theme.feature.title || theme.feature.name}</ShellLink>
            ) : undefined,
          )
        ),
      )}
      {row(
        'assignee',
        t('specs.feedback.themes.field.assignee'),
        canTriage ? (
          <select id={`${id}-assignee`} className={FIELD} value={theme.assignee?.userId ?? ''} disabled={busy} onChange={(event) => onChange({ assigneeId: event.target.value || null })} data-theme-set="assignee">
            <option value="">{t('specs.feedback.themes.field.unassigned')}</option>
            {choices.people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName || t('specs.feedback.themes.field.unnamedMember')}</option>)}
            {!assigneeKnown && theme.assignee && <option value={theme.assignee.userId}>{assigneeWords(theme.assignee, t)}</option>}
          </select>
        ) : (
          readOnly('assignee', theme.assignee ? assigneeWords(theme.assignee, t) : t('specs.feedback.themes.field.unassigned'))
        ),
      )}
      </div>
      {canTriage && <ThemeChoicesNotRead choices={choices} />}
      {canTriage && theme.feature && (
        <p className="text-label-sm">
          <ShellLink href={featurePath(orgSlug, projectKey, theme.feature.name)} className="underline underline-offset-2" data-theme-feature-link="">{t('specs.feedback.themes.field.openFeature', { name: theme.feature.title || theme.feature.name })}</ShellLink>
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-1.5" data-theme-field-row="labels">
        <span className={label} id={`${id}-labels-h`}>{t('specs.feedback.themes.field.labels')}</span>
        <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby={`${id}-labels-h`}>
          {theme.labels.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.feedback.themes.field.noLabels')}</p>}
          <ThemeLabelChips labels={theme.labels} disabled={busy} {...(canTriage ? { onRemove: (labelId: string) => onChange({ labelsRemove: theme.labels.filter((l) => l.id === labelId).map((l) => l.name) }) } : {})} />
          {canTriage && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (toAdd.length === 0 || tooMany || tooLong) return
                onChange({ labelsAdd: toAdd }, () => setLabelDraft(emptied(labelDraft)))
              }}
            >
              <label htmlFor={`${id}-label-add`} className="sr-only">{t('specs.feedback.themes.field.addLabels')}</label>
              <input
                id={`${id}-label-add`}
                className={`${SPECS_FIELD} min-w-0 max-w-xl flex-1`}
                value={labelDraft}
                autoComplete="off"
                placeholder={t('specs.feedback.themes.field.addLabelsHint')}
                onChange={(event) => setLabelDraft(event.target.value)}
                data-theme-label-input=""
              />
              <SecondaryButton type="submit" className={`${SPECS_CONTROL} shrink-0 text-label-sm`} disabled={busy || toAdd.length === 0 || tooMany || tooLong} data-theme-label-add="">{t('specs.feedback.themes.field.add')}</SecondaryButton>
              {tooMany && <p className="basis-full text-label-sm text-destructive" data-theme-label-error="">{t('specs.feedback.themes.field.tooManyLabels', { max: FEEDBACK_LIMITS.themeLabels })}</p>}
              {!tooMany && tooLong && <p className="basis-full text-label-sm text-destructive" data-theme-label-error="">{t('specs.feedback.themes.field.labelTooLong', { max: WORK_ITEM_LIMITS.labelChars })}</p>}
            </form>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t border-border pt-3" data-theme-brief="">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-label-sm font-semibold" id={`${id}-brief-h`}>{t('specs.feedback.themes.field.brief')}</h4>
          {canTriage && briefDraft === null && (
            <SecondaryButton
              disabled={busy}
              onClick={() => {
                setBriefLocal(null)
                setBriefSent(false)
                setBriefOpened(theme.brief)
                setBriefDraft(theme.brief ?? '')
              }}
              data-theme-brief-edit=""
            >
              {theme.brief ? t('specs.feedback.themes.field.editBrief') : t('specs.feedback.themes.field.writeBrief')}
            </SecondaryButton>
          )}
        </div>
        {briefDraft === null ? (
          theme.brief ? (
            <div data-theme-brief-text="">
              <CommentMarkdown body={theme.brief} mentionLabel={(name) => name} />
            </div>
          ) : (
            <p className="text-label-sm text-foreground/70" data-theme-brief-empty="">{t(canTriage ? 'specs.feedback.themes.field.noBrief' : 'specs.feedback.themes.field.noBriefRead')}</p>
          )
        ) : (
          <form
            className="flex flex-col gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              const brief = briefDraft.trim() ? briefDraft : null
              const found = checkThemeFields({ brief })
              if (found.length > 0) return setBriefLocal(fieldProblem(found[0]!))
              setBriefLocal(null)
              setBriefSent(true)
              onChange({ brief, briefWas: theme.brief }, (stored) => {
                // what somebody wrote while it was being saved stays in the editor
                setBriefOpened(stored.brief)
                setBriefDraft((now) => (now === briefDraft ? null : now))
              })
            }}
          >
            <label htmlFor={`${id}-brief`} className="sr-only">{t('specs.feedback.themes.field.brief')}</label>
            <textarea
              id={`${id}-brief`}
              rows={8}
              value={briefDraft}
              aria-describedby={`${id}-brief-size${shownBriefProblem ? ` ${id}-brief-error` : ''}`}
              aria-invalid={shownBriefProblem ? true : undefined}
              onChange={(event) => setBriefDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setBriefDraft(null)
              }}
              className={`${TEXTAREA} ${shownBriefProblem ? 'border-destructive' : 'border-border'} font-mono`}
              onPaste={pasteMarkdown}
              data-theme-brief-input=""
            />
            <p id={`${id}-brief-size`} className={`text-label-sm ${BRIEF_BYTES(briefDraft) > FEEDBACK_LIMITS.themeBriefBytes ? 'text-destructive' : 'text-foreground/70'}`} data-theme-brief-size="">
              {t('specs.feedback.themes.field.briefSize', { used: formatNumber(BRIEF_BYTES(briefDraft)), max: formatNumber(FEEDBACK_LIMITS.themeBriefBytes) })}
            </p>
            {shownBriefProblem && (
              <div id={`${id}-brief-error`}>
                <FeedbackProblemNotice problem={shownBriefProblem} />
              </div>
            )}
            {theme.brief !== briefOpened && <BriefOfOthers brief={theme.brief} />}
            <div className="flex flex-wrap gap-2">
              <PrimaryButton type="submit" disabled={busy} data-theme-brief-save="">{busy ? t('specs.feedback.theme.saving') : t('specs.feedback.theme.save')}</PrimaryButton>
              <SecondaryButton disabled={busy} onClick={() => setBriefDraft(null)} data-theme-brief-cancel="">{t('specs.feedback.new.cancel')}</SecondaryButton>
            </div>
          </form>
        )}
      </div>
    </section>
  )
}
