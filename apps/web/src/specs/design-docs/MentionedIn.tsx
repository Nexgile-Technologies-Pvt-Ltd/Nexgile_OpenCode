/**
 * "Mentioned in" (DOC-4) on a work item, feedback item, theme or component (DOC-3) page: the project's documents whose text mentions the
 * item (`specs.designDocs.mentionedIn`), each a link to the document. Read when the page opens and again after the
 * project's events (a document's new revision rebuilds its mentions).
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useState } from 'react'
import { AtSign } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Backlink } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_SECTION } from '../components/specs-styles'
import { useAnswerOrder } from '../hooks/answer-order'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { FoldFailed, ItemFold } from '../items/ItemFold'
import { ownDocPath, specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { LINKS_REBUILD_MS, useProjectEventsOf } from './links-store'
import { backlinkNames } from './mentions-model'

export type MentionedInKind = 'work_item' | 'knowledge' | 'feedback' | 'theme' | 'component'

/** The page of a document that mentions the item. */
export function mentionerPath(b: Backlink, orgSlug: string, projectKey: string): string | null {
  if (b.specSlug) return specPath(orgSlug, projectKey, b.specSlug, b.kind as Parameters<typeof specPath>[3])
  if (!b.name) return null
  return ownDocPath(orgSlug, projectKey, { kind: b.kind, name: b.name })
}

export function MentionedInList({ items, orgSlug, projectKey, kind }: { items: readonly Backlink[]; orgSlug: string; projectKey: string; kind: MentionedInKind }) {
  const { t } = useTranslation()
  if (items.length === 0) return <p className="text-label-sm text-foreground/70" data-mentioned-in-none="">{t(kind === 'component' ? 'specs.mentions.mentionedIn.noneOfComponent' : 'specs.mentions.mentionedIn.none')}</p>
  const names = backlinkNames(items, t)
  return (
    <ul className="flex flex-col gap-1.5" data-mentioned-in-list="">
      {items.map(b => {
        const path = mentionerPath(b, orgSlug, projectKey)
        const label = names.get(b.documentId)
        return (
          <li key={b.documentId} className="text-label-sm" data-mentioned-in={b.documentId}>
            {path ? (
              <ShellLink href={path} className="underline-offset-2 hover:underline">
                {label}
              </ShellLink>
            ) : (
              <span>{label}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** `fold` (a work item, WRK-2): it is a folded section with its number, and not there while nothing mentions the item. */
export function MentionedIn({ orgId, projectId, orgSlug, projectKey, kind, itemRef, client = platform, fold = false }: { orgId: string; projectId: string; orgSlug: string; projectKey: string; kind: MentionedInKind; itemRef: string; client?: Pick<SpecsClient, 'call'>; fold?: boolean }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; items: Backlink[] } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const order = useAnswerOrder()
  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const answer = await client.call('specs.designDocs.mentionedIn', { params: { orgId, projectId }, query: { kind, ref: itemRef } })
      if (counts()) setState({ status: 'ready', items: answer.items })
    } catch (error) {
      setState(s => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, itemRef, kind, order, orgId, projectId])
  useEffect(() => {
    void load()
  }, [load])
  useProjectEventsOf(orgId, projectId, event => event.documentId !== undefined, () => {
    void load()
    setTimeout(() => void load(), LINKS_REBUILD_MS)
  })
  const id = `mentioned-in-${kind}`
  if (fold) {
    const failed = state.status === 'error'
    if (state.status === 'loading') return <div data-answer-waits="" />
    if (state.status === 'ready' && state.items.length === 0) return null
    return (
      <ItemFold name="mentions" key={state.status} isOpen={failed} title={t('specs.mentions.mentionedIn.title')} count={failed ? null : state.items.length}>
        <div className="flex min-w-0 flex-col items-start gap-2" data-mentioned-in-section={kind}>
          {failed ? <FoldFailed problem={t(specsProblem(state.error).key)} onRetry={() => void load()} /> : <MentionedInList items={state.items} orgSlug={orgSlug} projectKey={projectKey} kind={kind} />}
        </div>
      </ItemFold>
    )
  }
  return (
    <section aria-labelledby={id} className={SPECS_SECTION} data-mentioned-in-section={kind}>
      <h3 id={id} className={SPECS_HEADING}>
        <AtSign aria-hidden="true" className={SPECS_HEADING_ICON} />
        {t('specs.mentions.mentionedIn.title')}
      </h3>
      {state.status === 'loading' && <LoadingStatus aria-busy="true">{t('specs.mentions.mentionedIn.loading')}</LoadingStatus>}
      {state.status === 'error' && <p className="text-label-sm" role="alert">{t(specsProblem(state.error).key)}</p>}
      {state.status === 'ready' && <MentionedInList items={state.items} orgSlug={orgSlug} projectKey={projectKey} kind={kind} />}
    </section>
  )
}
