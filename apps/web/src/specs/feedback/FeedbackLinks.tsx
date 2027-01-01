/**
 * The specs and work items an item or a theme is linked to (SAG-05 step 3's `feedback_links`), on the item and theme
 * pages: each link opens its spec or work item ("Deleted" when its target is gone). People who may triage add a link
 * (a spec of the project, a work item by its key, or an `https` address outside Nexgile with an optional title, WI-7)
 * and remove one. An external link shows its host and opens in a new tab without this page as its referrer.
 */
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, EXTERNAL_URL_MAX, ExternalUrl, externalUrlHost, type FeedbackLink, type FeedbackLinkFromKind, type Spec } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { NotRead } from '../components/choices'
import { ShellLink } from '../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_LIST } from '../components/specs-styles'
import { useListNotRead } from '../hooks/use-list-not-read'
import { specsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { useUnsentFields } from '../../studio/unsent'
import { ITEM_KEY_PATTERN, specPath, workItemPath } from '../paths'
import { feedbackProblem, linkProblem, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, LabelledSelect } from './parts'

export interface FeedbackLinksViewProps {
  orgSlug: string
  projectKey: string
  links: readonly FeedbackLink[]
  canTriage: boolean
  busy?: string | null
  onRemove(linkId: string): void
}

/** The address of a link's target, or null when it was deleted. */
export function linkHref(orgSlug: string, projectKey: string, link: Pick<FeedbackLink, 'toKind' | 'key'>): string | null {
  if (!link.key || link.toKind === 'external') return null
  if (link.toKind === 'spec') return specPath(orgSlug, projectKey, link.key)
  const itemProject = link.key.slice(0, link.key.lastIndexOf('-'))
  return workItemPath(orgSlug, itemProject || projectKey, link.key)
}

export function FeedbackLinksView({ orgSlug, projectKey, links, canTriage, busy, onRemove }: FeedbackLinksViewProps) {
  const { t } = useTranslation()
  if (links.length === 0) return <p className="text-label-sm text-foreground/70" data-feedback-links-empty="">{t('specs.feedback.links.none')}</p>
  return (
    <ul className={SPECS_LIST} data-feedback-links="">
      {links.map((link) => {
        const href = linkHref(orgSlug, projectKey, link)
        const host = link.toKind === 'external' && link.url ? externalUrlHost(link.url) : null
        const label = link.title ?? link.key ?? link.url ?? t('specs.feedback.links.deleted')
        return (
          <li key={link.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-label-sm" data-feedback-link={link.toKind} data-link-key={link.key ?? undefined}>
            <span className="text-foreground/70">{link.toKind === 'spec' ? t('specs.feedback.links.spec') : link.toKind === 'external' ? t('specs.feedback.links.external') : t('specs.feedback.links.workItem')}</span>
            {link.toKind === 'external' ? (
              host && link.url ? (
                <>
                  <a href={link.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 break-all underline-offset-2 hover:underline" data-feedback-link-url="">{label}</a>
                  <span className="text-foreground/70" data-feedback-link-host="">{host}</span>
                </>
              ) : (
                <span className="min-w-0 break-all">{label}</span>
              )
            ) : href ? (
              <ShellLink href={href} className="break-words underline-offset-2 hover:underline">
                {link.toKind === 'work_item' && link.key ? <span className="font-mono">{link.key} </span> : null}
                {label}
              </ShellLink>
            ) : (
              <span className="text-foreground/65">{t('specs.feedback.links.deleted')}</span>
            )}
            {canTriage && (
              <button
                type="button"
                className="rounded-sm text-label-sm text-foreground/70 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
                onClick={() => onRemove(link.id)}
                disabled={busy === link.id}
                aria-label={t('specs.feedback.links.removeOne', { name: label })}
                data-feedback-link-remove=""
              >
                {t('specs.feedback.links.remove')}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const NOTHING_LINKED = { kind: 'work_item', specId: '', itemKey: '', url: '', title: '' }

/** Add a link: a spec of the project, or a work item by its key. */
export function AddFeedbackLink({ client, orgId, projectId, from, specs, onAdded }: { client: SpecsClient; orgId: string; projectId: string; from: { kind: FeedbackLinkFromKind; id: string }; specs: readonly Spec[]; onAdded(link: FeedbackLink): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  // what was begun is there again when the person comes back (EAS-3), or signs in again
  const { fields: { kind: typed, specId, itemKey, url, title }, type, forget } = useUnsentFields(`feedback.${from.kind}.${from.id}.link`, NOTHING_LINKED)
  const kind: 'spec' | 'work_item' | 'external' = typed === 'spec' || typed === 'external' ? typed : 'work_item'
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const unread = useListNotRead(specsStore(orgId, projectId, client), 'specs')

  async function add(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setProblem(null)
    let toId = specId
    const key = itemKey.trim().toUpperCase()
    const address = url.trim()
    if (kind === 'work_item' && !ITEM_KEY_PATTERN.test(key)) {
      setProblem({ key: 'specs.feedback.links.badKey' })
      return
    }
    if (kind === 'external' && !ExternalUrl.safeParse(address).success) {
      setProblem({ key: 'specs.feedback.links.badUrl', values: { max: formatNumber(EXTERNAL_URL_MAX, { locale: i18n.language || 'en' }) } })
      return
    }
    if (kind === 'spec' && !toId) return
    setBusy(true)
    try {
      if (kind === 'work_item') toId = (await client.call('specs.workItems.get', { params: { orgId, key }, query: {} })).id
      const body =
        kind === 'external'
          ? { fromKind: from.kind, fromId: from.id, toKind: kind, url: address, ...(title.trim() ? { title: title.trim() } : {}) }
          : { fromKind: from.kind, fromId: from.id, toKind: kind, toId }
      const answer = await client.call('specs.feedbackLinks.create', { params: { orgId }, body }, { idempotencyKey: createIdempotencyKey() })
      for (const field of ['itemKey', 'specId', 'url', 'title'] as const) type(field, '')
      forget()
      onAdded(answer.link)
    } catch (error) {
      const found = linkProblem(error)
      setProblem(found.gone && kind === 'work_item' ? { key: 'specs.feedback.links.noSuchItem', values: { key } } : found)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void add(event)} className="flex flex-col gap-2" aria-label={t('specs.feedback.links.add')} data-feedback-link-add="">
      <div className="flex flex-wrap items-end gap-2">
        <LabelledSelect inPanel id={`${id}-kind`} label={t('specs.feedback.links.kind')} value={kind} onChange={(event) => type('kind', event.target.value)} disabled={busy}>
          <option value="work_item">{t('specs.feedback.links.workItem')}</option>
          <option value="spec">{t('specs.feedback.links.spec')}</option>
          <option value="external">{t('specs.feedback.links.external')}</option>
        </LabelledSelect>
        {kind === 'external' ? (
          <>
            <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
              <label htmlFor={`${id}-url`} className="text-label-sm font-medium">{t('specs.feedback.links.url')}</label>
              <input id={`${id}-url`} type="url" value={url} onChange={(event) => type('url', event.target.value)} autoComplete="off" spellCheck={false} placeholder={t('specs.feedback.links.urlPlaceholder')} className={SPECS_FIELD} disabled={busy} data-feedback-link-url-input="" />
            </div>
            <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
              <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.feedback.links.urlTitle')}</label>
              <input id={`${id}-title`} value={title} onChange={(event) => type('title', event.target.value)} autoComplete="off" maxLength={200} className={SPECS_FIELD} disabled={busy} data-feedback-link-title-input="" />
            </div>
          </>
        ) : kind === 'spec' ? (
          <LabelledSelect inPanel id={`${id}-spec`} label={t('specs.feedback.links.whichSpec')} value={specId} onChange={(event) => type('specId', event.target.value)} disabled={busy || specs.length === 0}>
            <option value="">{specs.length === 0 && !unread.problem ? t('specs.feedback.links.noSpecs') : t('specs.feedback.links.pickSpec')}</option>
            {specs.map((spec) => <option key={spec.id} value={spec.id}>{spec.title}</option>)}
          </LabelledSelect>
        ) : (
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1.5">
            <label htmlFor={`${id}-key`} className="text-label-sm font-medium">{t('specs.feedback.links.itemKey')}</label>
            <input id={`${id}-key`} value={itemKey} onChange={(event) => type('itemKey', event.target.value)} autoComplete="off" spellCheck={false} maxLength={16} placeholder={t('specs.feedback.links.itemKeyPlaceholder')} className={`${SPECS_FIELD} font-mono uppercase`} disabled={busy} data-feedback-link-key="" />
          </div>
        )}
        <PrimaryButton type="submit" className={`${SPECS_CONTROL} shrink-0 text-label-sm`} disabled={busy || (kind === 'spec' ? !specId : kind === 'external' ? url.trim() === '' : itemKey.trim() === '')}>{busy ? t('specs.feedback.links.adding') : t('specs.feedback.links.add')}</PrimaryButton>
      </div>
      {kind === 'spec' && <NotRead choices={unread} />}
      <div aria-live="polite" className="empty:sr-only"><FeedbackProblemNotice problem={problem} /></div>
    </form>
  )
}

/**
 * The links after one was added: the server answers the link already there when the same target or address is
 * linked again (an address typed another way included), so it is not listed twice.
 */
export function withLink(links: readonly FeedbackLink[], link: FeedbackLink): FeedbackLink[] {
  return links.some((l) => l.id === link.id) ? [...links] : [...links, link]
}

/** Remove a link; `onRemoved` after the server answered. */
export async function removeFeedbackLink(client: SpecsClient, orgId: string, linkId: string): Promise<FeedbackProblem | null> {
  try {
    await client.call('specs.feedbackLinks.delete', { params: { orgId, linkId } })
    return null
  } catch (error) {
    const problem = feedbackProblem(error)
    return problem.gone ? null : problem
  }
}
