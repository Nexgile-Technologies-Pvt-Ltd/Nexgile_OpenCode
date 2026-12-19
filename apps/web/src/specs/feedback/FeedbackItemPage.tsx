/**
 * One feedback item, `/o/:orgSlug/specs/:projectKey/feedback/FB-12` (SAG-05 step 6): its text as plain text, who sent
 * it and through what, its metadata as a table, its files (images shown, the rest downloaded), the item it duplicates,
 * its links, and when it was sent and last changed.
 *
 * People who may triage change its status and theme, mark it a duplicate of another item (by key) or take that back,
 * and add or remove links. Every change sends the version they saw (`updatedAt`): when someone changed the item
 * meanwhile the page shows it as it is now and says so, and nothing of theirs was changed.
 *
 * An outsider's name and email reach only people who may triage (the server leaves them out for the others).
 */
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FEEDBACK_ATTACHMENT_IMAGE_TYPES, type FeedbackItem, type FeedbackLink, type FeedbackStatus, type Spec, type SpecProjectDetail, type Theme } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { feedbackItemPath, themePath } from '../paths'
import { AddFeedbackLink, FeedbackLinksView, removeFeedbackLink, withLink } from './FeedbackLinks'
import { findItemByKey } from './lookups'
import { detailsOf, feedbackProblem, isFeedbackKey, mayTriage, SETTABLE_STATUSES, SOURCE_KEYS, STATUS_KEYS, submitterWords, type FeedbackProblem } from './model'
import { FeedbackNav, FeedbackProblemNotice, LabelledSelect, SELECT, StatusBadge } from './parts'

export interface FeedbackItemViewProps {
  orgSlug: string
  projectKey: string
  item: FeedbackItem
  themes: readonly Theme[]
  canTriage: boolean
  now: number
  busy?: boolean
  problem?: FeedbackProblem | null
  /** Someone changed the item meanwhile: it shows as it is now. */
  conflict?: boolean
  linkBusy?: string | null
  addLink?: ReactNode
  onStatus(status: FeedbackStatus): void
  onTheme(themeId: string | null): void
  onDuplicate(key: string): void
  onRemoveLink(linkId: string): void
}

const IMAGE_TYPES: readonly string[] = FEEDBACK_ATTACHMENT_IMAGE_TYPES

function Section({ title, children, name }: { title: string; children: ReactNode; name: string }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title} data-feedback-section={name}>
      <h3 className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

function DuplicateForm({ busy, onDuplicate }: { busy: boolean; onDuplicate(key: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [key, setKey] = useState('')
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
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-dup`} className="text-label-sm font-medium">{t('specs.feedback.item.duplicateOf')}</label>
        <input id={`${id}-dup`} value={key} onChange={(event) => setKey(event.target.value)} placeholder={t('specs.feedback.item.duplicatePlaceholder')} autoComplete="off" spellCheck={false} maxLength={12} className={`${SELECT} w-28 font-mono uppercase`} disabled={busy} data-feedback-duplicate-key="" />
      </div>
      <SecondaryButton type="submit" disabled={busy || !valid}>{t('specs.feedback.item.markDuplicate')}</SecondaryButton>
    </form>
  )
}

export function FeedbackItemView(props: FeedbackItemViewProps) {
  const { t, i18n } = useTranslation()
  const { orgSlug, projectKey, item, themes, canTriage, now } = props
  const id = useId()
  const metadata = Object.entries(item.metadata)
  const shownThemes = themes.filter((th) => th.status !== 'archived' || th.id === item.theme?.id)
  return (
    <div className="flex flex-col gap-6" data-feedback-item={item.key}>
      <FeedbackNav orgSlug={orgSlug} projectKey={projectKey} current={null} />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          <span className="font-mono" data-feedback-key="">{item.key}</span>
          <StatusBadge status={item.status} />
          <span>{t(SOURCE_KEYS[item.source])}</span>
          {item.theme && (
            <ShellLink href={themePath(orgSlug, projectKey, item.theme.key)} className="break-words underline-offset-2 hover:underline">{item.theme.title}</ShellLink>
          )}
        </div>
        <p className="text-label-sm text-foreground/70" data-feedback-history="">
          {t('specs.feedback.item.sent', { who: submitterWords(item.submitter, t), when: relativeTime(item.createdAt, now, i18n.language) ?? item.createdAt })}
          {item.updatedAt !== item.createdAt && ` ${t('specs.feedback.item.changed', { when: relativeTime(item.updatedAt, now, i18n.language) ?? item.updatedAt })}`}
        </p>
      </div>
      <div aria-live="polite">
        {props.conflict && <Notice tone="info">{t('specs.feedback.errors.versionConflict')}</Notice>}
        <FeedbackProblemNotice problem={props.problem && !props.problem.conflict ? props.problem : null} />
      </div>
      {/* the text an outsider wrote: plain text, its line breaks kept */}
      <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-foreground/[0.02] p-4 text-label" data-feedback-body="">{item.body}</p>

      {canTriage && (
        <Section title={t('specs.feedback.item.triage')} name="triage">
          <div className="flex flex-wrap items-end gap-3">
            <LabelledSelect id={`${id}-status`} label={t('specs.feedback.field.status')} value={item.status} disabled={props.busy} onChange={(event) => props.onStatus(event.target.value as FeedbackStatus)} data-feedback-set-status="">
              {item.status === 'duplicate' && <option value="duplicate">{t(STATUS_KEYS.duplicate)}</option>}
              {SETTABLE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
            </LabelledSelect>
            <LabelledSelect id={`${id}-theme`} label={t('specs.feedback.field.theme')} value={item.theme?.id ?? ''} disabled={props.busy} onChange={(event) => props.onTheme(event.target.value || null)} data-feedback-set-theme="">
              <option value="">{t('specs.feedback.filters.noTheme')}</option>
              {shownThemes.map((th) => <option key={th.id} value={th.id}>{`${th.key} ${th.title}`}</option>)}
            </LabelledSelect>
          </div>
          {item.status !== 'duplicate' && <DuplicateForm busy={Boolean(props.busy)} onDuplicate={props.onDuplicate} />}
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

      {metadata.length > 0 && (
        <Section title={t('specs.feedback.item.metadata')} name="metadata">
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
      )}

      {item.attachments.length > 0 && (
        <Section title={t('specs.feedback.item.files')} name="files">
          <ul className="flex flex-col gap-3" data-feedback-files="">
            {item.attachments.map((file) => (
              <li key={file.id} className="flex flex-col gap-1 text-label-sm" data-feedback-file={file.status}>
                {file.status === 'ready' && IMAGE_TYPES.includes(file.contentType) ? (
                  <>
                    <a href={file.url} target="_blank" rel="noopener noreferrer" className="break-words underline underline-offset-2">{file.name}</a>
                    <img src={file.url} alt={file.name} loading="lazy" className="max-h-96 max-w-full self-start rounded-md border border-border object-contain" {...(file.width && file.height ? { width: file.width, height: file.height } : {})} />
                  </>
                ) : file.status === 'ready' ? (
                  <a href={file.url} download={file.name} className="break-words underline underline-offset-2">{file.name}</a>
                ) : (
                  <span className="break-words text-foreground/70">{file.status === 'refused' ? t('specs.feedback.item.fileRefused', { name: file.name }) : t('specs.feedback.item.fileChecking', { name: file.name })}</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={t('specs.feedback.item.links')} name="links">
        <FeedbackLinksView orgSlug={orgSlug} projectKey={projectKey} links={item.links} canTriage={canTriage} busy={props.linkBusy} onRemove={props.onRemoveLink} />
        {props.addLink}
      </Section>
    </div>
  )
}

type Load = { status: 'loading' } | { status: 'notFound' } | { status: 'error'; problem: FeedbackProblem } | { status: 'ready'; item: FeedbackItem }

function ItemController({ org, project, itemKey, client }: { org: CurrentOrg; project: SpecProjectDetail; itemKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const canTriage = mayTriage(project)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [themes, setThemes] = useState<readonly Theme[]>([])
  const [busy, setBusy] = useState(false)
  const [linkBusy, setLinkBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [conflict, setConflict] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const { snapshot: specs } = useProjectSpecs(org.orgId, project.id, client)

  const read = useCallback(async () => {
    try {
      const found = await findItemByKey(client, org.orgId, project.id, itemKey)
      if (!found) return setLoad({ status: 'notFound' })
      const answer = await client.call('specs.feedback.get', { params: { orgId: org.orgId, itemId: found.id } })
      setLoad({ status: 'ready', item: answer.item })
      setNow(Date.now())
    } catch (error) {
      const found = feedbackProblem(error)
      setLoad(found.gone || found.notAllowed ? { status: 'notFound' } : { status: 'error', problem: found })
    }
  }, [client, itemKey, org.orgId, project.id])

  useEffect(() => {
    void read()
  }, [read])
  useEffect(() => {
    void client.call('specs.themes.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} }).then((answer) => setThemes(answer.items), () => {})
  }, [client, org.orgId, project.id])

  if (load.status === 'notFound') return <NotFoundPage />
  if (load.status !== 'ready') {
    return (
      <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={itemKey}>
        {load.status === 'loading' ? <SkeletonRows rows={3} label={t('specs.feedback.item.loading')} /> : <FeedbackProblemNotice problem={load.problem} onRetry={() => void read()} />}
      </ProjectFrame>
    )
  }
  const item = load.item

  async function change(body: { status?: FeedbackStatus; themeId?: string | null; duplicateOf?: string | null }) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setConflict(false)
    try {
      const answer = await client.call('specs.feedback.update', { params: { orgId: org.orgId, itemId: item.id }, body: { ...body, updatedAt: item.updatedAt } })
      setLoad({ status: 'ready', item: answer.item })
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

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" title={item.title}>
      <FeedbackItemView
        orgSlug={org.slug}
        projectKey={project.key}
        item={item}
        themes={themes}
        canTriage={canTriage}
        now={now}
        busy={busy}
        problem={problem}
        conflict={conflict}
        linkBusy={linkBusy}
        addLink={canTriage ? <AddFeedbackLink client={client} orgId={org.orgId} from={{ kind: 'item', id: item.id }} specs={specs.items as readonly Spec[]} onAdded={(link) => withLinks(withLink(item.links, link))} /> : null}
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
      />
    </ProjectFrame>
  )
}

export default function FeedbackItemPage({ projectKey, itemKey, client = platform }: { projectKey: string; itemKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ItemController key={`${org.orgId}:${project.id}:${itemKey}`} org={org} project={project} itemKey={itemKey} client={client} />} />
}
