/**
 * The specs and work items an item or a theme is linked to (SAG-05 step 3's `feedback_links`), on the item and theme
 * pages: each link opens its spec or work item ("Deleted" when its target is gone). People who may triage add a link
 * (a spec of the project, or a work item by its key) and remove one.
 */
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type FeedbackLink, type FeedbackLinkFromKind, type Spec } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ITEM_KEY_PATTERN, specPath, workItemPath } from '../paths'
import { feedbackProblem, type FeedbackProblem } from './model'
import { FeedbackProblemNotice, LabelledSelect, SELECT } from './parts'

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
  if (!link.key) return null
  if (link.toKind === 'spec') return specPath(orgSlug, projectKey, link.key)
  const itemProject = link.key.slice(0, link.key.lastIndexOf('-'))
  return workItemPath(orgSlug, itemProject || projectKey, link.key)
}

export function FeedbackLinksView({ orgSlug, projectKey, links, canTriage, busy, onRemove }: FeedbackLinksViewProps) {
  const { t } = useTranslation()
  if (links.length === 0) return <p className="text-label-sm text-foreground/70" data-feedback-links-empty="">{t('specs.feedback.links.none')}</p>
  return (
    <ul className="flex flex-col gap-1" data-feedback-links="">
      {links.map((link) => {
        const href = linkHref(orgSlug, projectKey, link)
        const label = link.title ?? link.key ?? t('specs.feedback.links.deleted')
        return (
          <li key={link.id} className="flex flex-wrap items-center gap-2 text-label-sm" data-feedback-link={link.toKind} data-link-key={link.key ?? undefined}>
            <span className="text-foreground/70">{link.toKind === 'spec' ? t('specs.feedback.links.spec') : t('specs.feedback.links.workItem')}</span>
            {href ? (
              <ShellLink href={href} className="break-words underline-offset-2 hover:underline">
                {link.toKind === 'work_item' && link.key ? <span className="font-mono">{link.key} </span> : null}
                {label}
              </ShellLink>
            ) : (
              <span className="text-foreground/60">{t('specs.feedback.links.deleted')}</span>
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

/** Add a link: a spec of the project, or a work item by its key. */
export function AddFeedbackLink({ client, orgId, from, specs, onAdded }: { client: SpecsClient; orgId: string; from: { kind: FeedbackLinkFromKind; id: string }; specs: readonly Spec[]; onAdded(link: FeedbackLink): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [kind, setKind] = useState<'spec' | 'work_item'>('work_item')
  const [specId, setSpecId] = useState('')
  const [itemKey, setItemKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)

  async function add(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setProblem(null)
    let toId = specId
    const key = itemKey.trim().toUpperCase()
    if (kind === 'work_item' && !ITEM_KEY_PATTERN.test(key)) {
      setProblem({ key: 'specs.feedback.links.badKey' })
      return
    }
    if (kind === 'spec' && !toId) return
    setBusy(true)
    try {
      if (kind === 'work_item') toId = (await client.call('specs.workItems.get', { params: { orgId, key }, query: {} })).id
      const answer = await client.call('specs.feedbackLinks.create', { params: { orgId }, body: { fromKind: from.kind, fromId: from.id, toKind: kind, toId } }, { idempotencyKey: createIdempotencyKey() })
      setItemKey('')
      setSpecId('')
      onAdded(answer.link)
    } catch (error) {
      const found = feedbackProblem(error)
      setProblem(found.gone && kind === 'work_item' ? { key: 'specs.feedback.links.noSuchItem', values: { key } } : found)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void add(event)} className="flex flex-col gap-2" aria-label={t('specs.feedback.links.add')} data-feedback-link-add="">
      <div className="flex flex-wrap items-end gap-2">
        <LabelledSelect id={`${id}-kind`} label={t('specs.feedback.links.kind')} value={kind} onChange={(event) => setKind(event.target.value as 'spec' | 'work_item')} disabled={busy}>
          <option value="work_item">{t('specs.feedback.links.workItem')}</option>
          <option value="spec">{t('specs.feedback.links.spec')}</option>
        </LabelledSelect>
        {kind === 'spec' ? (
          <LabelledSelect id={`${id}-spec`} label={t('specs.feedback.links.whichSpec')} value={specId} onChange={(event) => setSpecId(event.target.value)} disabled={busy || specs.length === 0}>
            <option value="">{specs.length === 0 ? t('specs.feedback.links.noSpecs') : t('specs.feedback.links.pickSpec')}</option>
            {specs.map((spec) => <option key={spec.id} value={spec.id}>{spec.title}</option>)}
          </LabelledSelect>
        ) : (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-key`} className="text-label-sm font-medium">{t('specs.feedback.links.itemKey')}</label>
            <input id={`${id}-key`} value={itemKey} onChange={(event) => setItemKey(event.target.value)} autoComplete="off" spellCheck={false} maxLength={16} placeholder={t('specs.feedback.links.itemKeyPlaceholder')} className={`${SELECT} w-32 font-mono uppercase`} disabled={busy} data-feedback-link-key="" />
          </div>
        )}
        <PrimaryButton type="submit" disabled={busy || (kind === 'spec' ? !specId : itemKey.trim() === '')}>{busy ? t('specs.feedback.links.adding') : t('specs.feedback.links.add')}</PrimaryButton>
      </div>
      <div aria-live="polite"><FeedbackProblemNotice problem={problem} /></div>
    </form>
  )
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
