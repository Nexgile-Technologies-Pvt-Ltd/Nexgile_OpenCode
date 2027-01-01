/**
 * **What it rests on** (WRK-2): what explains a work item, one line each: the requirements it is for, the
 * documents, files, feedback and themes of its Context (WI-3), the web addresses linked by hand (WI-7), and the security finding it was
 * made from (IMP-10). Shown only while there is something; what is added comes from **Add a field**.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, FileText, Globe, Lightbulb, MessageSquareText, Pencil, ShieldAlert, X, type LucideIcon } from 'lucide-react'
import { EXTERNAL_URL_MAX, externalUrlHost, type WorkItemContextKind, type WorkItemDetail, type WorkItemLink } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { formatShortDateTime } from '../../settings/format'
import { apart } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { TextSave } from '../components/TextSave'
import { securityFindingPath } from '../paths'
import { contextHref, CONTEXT_MAX, groupContext } from './context-model'
import { ContextAdding, linkWords, type ItemContextState } from './ItemContext'
import { SectionHeading } from './ItemFold'
import { useWebLink } from './item-pieces'
import { parseLabels, taskOwned, type ItemChange } from './model'

const ICONS: Record<WorkItemContextKind, LucideIcon> = { document: FileText, knowledge_file: BookOpen, feedback_item: MessageSquareText, theme: Lightbulb }

/** One line: a sign, what it is, and a small button that takes it off the item. */
export function Rest({ icon: Icon, children, off, busy = false, onOff, ...data }: { icon: LucideIcon; children: ReactNode; off?: string | undefined; busy?: boolean; onOff?: () => void } & { [name: `data-${string}`]: string }) {
  return (
    <li className="item-rest" {...data}>
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      {off && <button type="button" className="item-small" disabled={busy} onClick={onOff} aria-label={off} title={off} data-item-rest-off=""><X aria-hidden="true" /></button>}
    </li>
  )
}

const LINK = 'rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface ItemRestsOnProps {
  orgSlug: string
  projectKey: string
  item: WorkItemDetail
  /** The spec that the item is of, as far as this person sees it. */
  spec: { title: string; href: string } | null
  context: ItemContextState
  canChange: boolean
  saving: boolean
  /** What is being written here: the requirements, or a web address. */
  open: 'requirements' | 'web' | null
  onOpen(what: 'requirements' | null): void
  /** What was open is closed again, and nothing of it stays: the focus goes on. */
  onDone(how: 'key' | 'away'): void
  onChange(change: ItemChange, version?: number): void
  onAddWeb(url: string, title: string | null, done: () => void): void
  onUnlink(linkId: string): void
}

export function ItemRestsOn(props: ItemRestsOnProps) {
  const { orgSlug, projectKey, item, spec, context, canChange, saving, open, onDone } = props
  const { t, i18n } = useTranslation()
  const id = useId()
  const isOwned = taskOwned(item)
  const links = groupContext(context.context?.links ?? []).flatMap((group) => group.links)
  const notShared = context.context?.notShared ?? []
  const externals = item.links.filter((link): link is Extract<WorkItemLink, { kind: 'external' }> => link.kind === 'external')
  const ids = item.requirementIds.join(', ')
  const hasRequirements = ids !== '' || spec !== null
  const isWriting = open === 'requirements' && canChange && !isOwned
  const isSomething = hasRequirements || isWriting || open === 'web' || links.length + notShared.length + externals.length > 0 || item.securityFinding || context.loadFailed || context.problem
  const requirements = t('specs.workItems.field.requirementIds')
  return (
    <>
      {isSomething && (
        <section aria-labelledby={id} className="item-rests" data-item-rests-on="">
          <SectionHeading id={id}>{t('specs.workItems.fields.restsOn')}</SectionHeading>
          <ul className="flex min-w-0 flex-col gap-1.5">
            {isWriting ? (
              <li className="item-rest">
                <label htmlFor={`${id}-requirements`} className="sr-only">{requirements}</label>
                <TextSave id={`${id}-requirements`} className="item-value-box" value={ids} version={item.version} onSave={(text, version) => props.onChange({ requirementIds: parseLabels(text) }, version)} onLeave={onDone} autoFocus placeholder="1.2, 1.3" data-item-field="requirementIds" />
              </li>
            ) : hasRequirements && (
              <Rest icon={FileText} data-item-requirements={ids}>
                {spec ? <ShellLink href={spec.href} className={LINK} data-item-spec="">{apart(spec.title)}{ids && ` ${ids}`}</ShellLink> : ids}
                {canChange && !isOwned && <button type="button" className="item-small" onClick={() => props.onOpen('requirements')} aria-label={t('specs.workItems.fields.change', { field: requirements })} title={t('specs.workItems.fields.change', { field: requirements })} data-item-field-open="requirementIds"><Pencil aria-hidden="true" /></button>}
              </Rest>
            )}
            {links.map((link) => {
              const words = linkWords(link, t)
              const href = contextHref(orgSlug, projectKey, link)
              return (
                <Rest key={link.id} icon={ICONS[link.kind]} data-context-link={link.id} data-context-kind={link.kind} busy={context.busy} off={context.canWrite ? t('specs.workItems.context.unlinkOne', { name: link.heading ? `${words} › ${link.heading.text}` : words }) : undefined} onOff={() => context.onUnlink(link)}>
                  {href ? <ShellLink href={href} className={LINK} data-context-href="">{words}</ShellLink> : words}
                  {link.heading && <span className="text-secondary" data-context-heading={link.heading.slug}> › {link.heading.text}{link.heading.missing && ` ${t('specs.workItems.context.headingMissing')}`}</span>}
                  {link.organisation && <span className="text-secondary"> · {t('specs.workItems.context.organisationFile')}</span>}
                </Rest>
              )
            })}
            {notShared.map((link) => {
              const when = formatShortDateTime(link.createdAt, i18n.language || 'en') ?? ''
              return (
                <Rest key={link.id} icon={BookOpen} data-context-link={link.id} data-context-not-shared="" busy={context.busy} off={context.canWrite ? t('specs.knowledge.notShared.unlink', { when }) : undefined} onOff={() => context.onUnlink(link)}>
                  {t('specs.knowledge.notShared.title')} <span className="text-secondary">{t('specs.knowledge.notShared.linked', { when })}</span>
                </Rest>
              )
            })}
            {externals.map((link) => {
              const host = externalUrlHost(link.ref.url)
              const name = link.ref.title ?? link.ref.url
              return (
                <Rest key={link.id} icon={Globe} data-item-link="external" busy={saving} off={canChange ? t('specs.workItems.page.unlinkExternal', { name }) : undefined} onOff={() => props.onUnlink(link.id)}>
                  {host ? <a href={link.ref.url} target="_blank" rel="noopener noreferrer nofollow" className={`line-clamp-2 break-all ${LINK}`} data-item-link-url="">{name}</a> : name}
                  {host && link.ref.title && <span className="text-secondary" data-item-link-host="">{host}</span>}
                </Rest>
              )
            })}
            {item.securityFinding && (
              <Rest icon={ShieldAlert} data-item-security-finding={item.securityFinding.id}>
                <ShellLink href={securityFindingPath(orgSlug, projectKey, item.securityFinding.id)} className={LINK} title={t('specs.workItems.page.securityFindingHint')}>{t('specs.workItems.page.securityFinding')}</ShellLink>
                <span className="block text-caption text-secondary">{t('specs.workItems.page.securityFindingHint')}</span>
              </Rest>
            )}
          </ul>
          {context.loadFailed && (
            <p className="flex flex-col items-start gap-1 text-label-sm" role="status" data-context-failed="">
              {t('specs.workItems.context.loadFailed')}
              <SecondaryButton className="h-7 !px-2 text-label-sm" onClick={context.onReload}>{t('specs.workItems.context.retry')}</SecondaryButton>
            </p>
          )}
          {context.problem && !context.adding && <p role="alert" className="text-label-sm text-destructive" data-context-problem="">{t(context.problem.key, context.problem.values ?? {})}</p>}
          {open === 'web' && <WebForm saving={saving} onAdd={props.onAddWeb} onDone={() => onDone('key')} />}
        </section>
      )}
      {context.canWrite && context.adding && (
        <SettingsDialog name="item-context" wide title={t('specs.workItems.context.add')} description={<p>{t('specs.workItems.fields.contextAbout')}</p>} onClose={context.onCancelAdd} actions={null}>
          {(context.context?.total ?? 0) >= CONTEXT_MAX ? <p className="text-label-sm">{t('specs.workItems.context.full', { max: CONTEXT_MAX })}</p> : <ContextAdding {...context} />}
          {context.problem && <p role="alert" className="text-label-sm text-destructive" data-context-problem="">{t(context.problem.key, context.problem.values ?? {})}</p>}
        </SettingsDialog>
      )}
    </>
  )
}

/** A web address outside Nexgile, with a title if the person wants one. */
function WebForm({ saving, onAdd, onDone }: { saving: boolean; onAdd: ItemRestsOnProps['onAddWeb']; onDone(): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const web = useWebLink(onAdd)
  return (
    <form
      noValidate
      aria-label={t('specs.workItems.page.addExternalLink')}
      className="flex min-w-0 flex-col gap-1.5 text-label-sm"
      onSubmit={(event) => web.submit(event, onDone)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        web.setUrl('')
        web.setTitle('')
        onDone()
      }}
      data-item-external-add=""
    >
      <label htmlFor={`${id}-url`} className="text-secondary">{t('specs.workItems.page.externalLink')}</label>
      <input id={`${id}-url`} type="url" autoFocus className="item-value-box" value={web.url} onChange={(event) => web.setUrl(event.target.value)} placeholder={t('specs.workItems.page.externalLinkPlaceholder')} aria-invalid={web.isRefused || undefined} aria-describedby={`${web.isRefused ? `${id}-refused ` : ''}${id}-hint`} data-item-external-url="" />
      <label htmlFor={`${id}-title`} className="text-secondary">{t('specs.workItems.page.externalLinkTitle')}</label>
      <input id={`${id}-title`} className="item-value-box" value={web.title} onChange={(event) => web.setTitle(event.target.value)} maxLength={200} data-item-external-title="" />
      {web.isRefused && <p id={`${id}-refused`} role="alert" className="text-destructive">{t('specs.workItems.page.externalLinkRefused', { max: formatNumber(EXTERNAL_URL_MAX, { locale: i18n.language || 'en' }) })}</p>}
      <p id={`${id}-hint`} className="text-caption text-secondary">{t('specs.workItems.page.externalLinkHint')}</p>
      <AddOrNot disabled={saving || !web.url.trim()} onNot={() => { web.setUrl(''); web.setTitle(''); onDone() }} />
    </form>
  )
}

export function AddOrNot({ disabled, onNot }: { disabled: boolean; onNot(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-1.5">
      <SecondaryButton type="submit" className="h-7 !px-2 text-label-sm" disabled={disabled}>{t('specs.workItems.page.add')}</SecondaryButton>
      <SecondaryButton className="h-7 !px-2 text-label-sm" onClick={onNot}>{t('specs.workItems.context.cancel')}</SecondaryButton>
    </div>
  )
}
