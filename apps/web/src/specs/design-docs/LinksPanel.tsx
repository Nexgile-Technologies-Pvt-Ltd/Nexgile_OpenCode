/**
 * The Links and "Linked from" tabs of a document's side panel (SPC-09 steps 4, 5 and 9).
 *
 * - **Links**: the document's links with their status, the last check of its code links (when it ran and at which
 *   commit, or why it could not: "GitHub App suspended", "Link checks are paused", …) and **Check again**. An outside
 *   address opens in a new tab only when `isSafeHref` allows it, code on its Git host, another document on its page; any other
 *   (`javascript:`, `data:`, code that was not found) is shown as text.
 *   Above them, which code the document is about (RPO-10, `DocumentReleaseField.tsx`); once the release's branch or tag is
 *   gone, its links say "Release not found" in the place of what was found last.
 *   The section is called (PGE-5) **Code**: the places in the code come first, those that are gone before all
 *   others, and ten of them until the person asks for the rest; every other link stands below them.
 * - **Linked from**: the project's documents whose links point at this one, each with its links as written (text).
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useReducer, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type Backlink, type DocumentLink, type DocumentLinkStatus } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useKeptOpen } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useDocumentFrame } from '../editor/DocumentFrame'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownDocPath, specPath } from '../paths'
import { specsProblem } from '../specs-errors'
import { DocumentReleaseField } from './DocumentReleaseField'
import { checkSentence, CODE_OF_TODAY, LINK_KIND_KEYS, linkCodeOf, missingText, notConnected, offersCheck, opensAsLink, releaseGone, shortSha, type LinkCode } from './links-model'
import type { LinkedDocumentPath } from './LinkStatusDecorations'
import { followCheck, LINKS_REBUILD_MS, loadLinks, useDocumentLinks, useProjectEventsOf } from './links-store'
import { backlinkNames } from './mentions-model'

const STATUS_KEYS: Record<DocumentLinkStatus, string> = {
  ok: 'specs.designDocs.status.found',
  missing: 'specs.designDocs.status.notOnMain',
  outside_repo: 'specs.designDocs.status.outsideRepo',
  unchecked: 'specs.designDocs.status.unchecked',
}

/** What a link's row says: a code link's status, after the repository it names (RPO-1); what another link points at. */
export function linkStatusText(t: (key: string, values?: Record<string, unknown>) => string, link: Pick<DocumentLink, 'kind' | 'status' | 'checkedCommitSha' | 'repository'> & Partial<Pick<DocumentLink, 'lineFrom'>>, code: LinkCode = CODE_OF_TODAY): string {
  if (link.kind !== 'code') return t(LINK_KIND_KEYS[link.kind])
  const sha = shortSha(link.checkedCommitSha)
  let status = t(STATUS_KEYS[link.status], { sha })
  if (notConnected(link)) status = t('specs.designDocs.status.notConnected')
  else if (link.status !== 'outside_repo' && releaseGone(link, code)) status = t('specs.designDocs.status.releaseNotFound')
  else if (link.status === 'missing') status = missingText(t, sha, Boolean(link.lineFrom), code)
  return link.repository ? t('specs.designDocs.status.inRepository', { repository: link.repository.name, status }) : status
}

/** The sentence of a check, with the name of its Git host where it says it. */
function checkText(t: (key: string, values?: Record<string, unknown>) => string, sentence: ReturnType<typeof checkSentence>): string {
  return t(sentence.key, { ...sentence.values, ...(sentence.hostKey ? { host: t(sentence.hostKey) } : {}) })
}

/** A link to a page of this app itself, such as the mention of a component or a work item: not an outside address. */
export function isOwnPage(link: Pick<DocumentLink, 'kind' | 'href'>, origin: string = globalThis.location?.origin ?? ''): boolean {
  return link.kind === 'external' && origin !== '' && link.href.startsWith(`${origin}/`)
}

/** A link's address: a new-tab link to a safe outside address and to the code on its host (#1728), a link to another document's page (`pathOf`), text for everything else. */
export function LinkAddress({ link, pathOf }: { link: Pick<DocumentLink, 'kind' | 'href' | 'url' | 'document'>; pathOf?: LinkedDocumentPath }) {
  const url = link.kind === 'external' && opensAsLink(link.href) ? link.href : link.kind === 'code' ? link.url : undefined
  if (url) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="break-all font-mono text-label-sm" data-link-href="">
        {link.href}
      </a>
    )
  }
  const path = link.document ? pathOf?.(link.document) : null
  if (path) {
    return (
      <a href={path} className="break-all font-mono text-label-sm" data-link-page="">
        {link.href}
      </a>
    )
  }
  return (
    <code className="break-all font-mono text-label-sm" data-link-text="">
      {link.href}
    </code>
  )
}

export function LinksPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const view = useDocumentLinks(ctx.orgId, ctx.projectId, ctx.documentId, client)
  // the last try there was when Check again was pressed; null while nothing is asked for
  const [askedAfter, setAskedAfter] = useState<{ attemptedAt: string | null } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const isInFrame = useDocumentFrame() !== null
  const [hasAll, setAll] = useKeptOpen('document-links')
  const list = view.list
  if (!list) {
    return view.status === 'error' ? (
      <p className="text-label-sm" role="alert">{t(specsProblem(view.error).key)}</p>
    ) : (
      <LoadingStatus aria-busy="true">{t('specs.designDocs.links.loading')}</LoadingStatus>
    )
  }
  const about = linkCodeOf(list)
  const isCode = (link: DocumentLink) => link.kind === 'code' && !link.closed
  const code = list.items.filter(isCode).sort((a, b) => Number(isGone(b)) - Number(isGone(a)))
  const others = list.items.filter((link) => !isCode(link))
  const sentence = checkSentence(list.check, about.release)
  const when = list.check.checkedAt ? formatDateTime(list.check.checkedAt) : null

  // the answer can reach the page with the project's events before the next look for it
  const asking = askedAfter !== null && !(list.check.attemptedAt && list.check.attemptedAt > (askedAfter.attemptedAt ?? ''))
  const checkAgain = async () => {
    setAskedAfter({ attemptedAt: list.check.attemptedAt })
    setProblem(null)
    try {
      await client.call('specs.designDocs.check', { params: { orgId: ctx.orgId, documentId: ctx.documentId } }, { idempotencyKey: createIdempotencyKey() })
      await followCheck(client, ctx.orgId, ctx.documentId, list.check.attemptedAt)
    } catch (error) {
      setProblem(specsProblem(error).key)
    } finally {
      setAskedAfter(null)
    }
  }

  return (
    <div className="flex flex-col gap-3 wrap-anywhere" data-links-panel="">
      <DocumentReleaseField ctx={ctx} list={list} client={client} />
      <div className="flex flex-col gap-1" data-link-check={list.check.paused ? 'paused' : list.check.error ?? (list.check.checkedAt ? 'checked' : 'never')}>
        <p className="text-label-sm">{checkText(t, sentence)}</p>
        {when && <p className="text-label-sm text-foreground/70" data-link-checked-at="">{t('specs.designDocs.check.lastChecked', { when })}</p>}
        {!list.check.paused && !about.release?.deleted && (list.check.others?.length ?? 0) > 0 && (
          // RPO-1: the other repositories the links name, each with its own check
          <ul className="flex flex-col gap-1" aria-label={t('specs.designDocs.check.others')} data-link-check-others="">
            {list.check.others!.map(other => {
              const said = checkSentence(other, about.release)
              return (
                <li key={other.repositoryId} className="text-label-sm" data-link-check-repository={other.fullName} data-link-check-state={other.error ?? (other.checkedAt ? 'checked' : 'never')}>
                  <span className="break-all font-mono">{other.fullName}</span>
                  <br />
                  {checkText(t, said)}
                </li>
              )
            })}
          </ul>
        )}
        {offersCheck(list, ctx.part) && (
          <SecondaryButton onClick={() => void checkAgain()} disabled={asking} className="self-start" data-link-check-again="">
            {asking ? t('specs.designDocs.check.checking') : t('specs.designDocs.check.again')}
          </SecondaryButton>
        )}
        {problem && <p className="text-label-sm" role="alert">{t(problem)}</p>}
      </div>
      {isInFrame ? (
        <>
          {code.length === 0 ? <p className="text-label-sm text-foreground/70" data-links-no-code="">{t('specs.designDocs.links.noCode')}</p> : <LinkRows links={code.slice(0, hasAll ? undefined : CODE_ROWS)} label={t('specs.frame.code')} about={about} orgSlug={org?.slug ?? null} />}
          {code.length > CODE_ROWS && (
            <SecondaryButton onClick={() => setAll(!hasAll)} aria-expanded={hasAll} className="self-start" data-links-all="">
              {hasAll ? t('specs.designDocs.links.fewer') : t('specs.designDocs.links.all', { count: code.length, formatted: formatNumber(code.length) })}
            </SecondaryButton>
          )}
          {others.length > 0 && (
            <>
              <h3 className="text-label-sm font-semibold">{t('specs.designDocs.links.others')}</h3>
              <LinkRows links={others} label={t('specs.designDocs.links.others')} about={about} orgSlug={org?.slug ?? null} />
            </>
          )}
        </>
      ) : list.items.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.links.none')}</p>
      ) : (
        <LinkRows links={list.items} label={t('specs.designDocs.links.title')} about={about} orgSlug={org?.slug ?? null} />
      )}
    </div>
  )
}

/** So many places in the code are listed until somebody asks for all of them. */
const CODE_ROWS = 10
const isGone = (link: DocumentLink): boolean => link.status === 'missing'

function LinkRows({ links, label, about, orgSlug }: { links: readonly DocumentLink[]; label: string; about: LinkCode; orgSlug: string | null }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-2" aria-label={label}>
      {links.map(link => (
        <li key={link.id} className="flex flex-col gap-0.5" data-link-row={link.status}>
          {link.closed ? (
            // SGN-7: what it points at is outside the reader's part of the project
            <span className="text-label-sm text-foreground/70" data-link-closed="">{t('specs.areas.closed.document')}</span>
          ) : (
            <>
              <LinkAddress link={link} pathOf={d => backlinkPath(orgSlug, projectKeyOfPage(), d)} />
              <span className="text-label-sm text-foreground/70">
                {isOwnPage(link) ? t('specs.designDocs.kind.ownPage') : linkStatusText(t, link, about)}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

/** The project key of the page's address (`/o/:org/specs/:key/…`), for links to other documents. */
function projectKeyOfPage(): string | null {
  if (typeof window === 'undefined') return null
  return /^\/o\/[^/]+\/specs\/([^/]+)/.exec(window.location.pathname)?.[1] ?? null
}

/** Where a backlink's document opens; null when the page's address does not say the project. */
export function backlinkPath(orgSlug: string | null, key: string | null, b: Pick<Backlink, 'specSlug' | 'kind' | 'name'>): string | null {
  if (!orgSlug || !key) return null
  if (b.specSlug) return specPath(orgSlug, key, b.specSlug, b.kind === 'requirements' || b.kind === 'design' || b.kind === 'tasks' || b.kind === 'bugfix' ? b.kind : null)
  if (!b.name) return null
  return ownDocPath(orgSlug, key, { kind: b.kind, name: b.name })
}

export function BacklinksPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const org = useOptionalCurrentOrg()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; items: Backlink[] } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [round, again] = useReducer((n: number) => n + 1, 0)
  // another document's links changed (a new revision of any document of the project)
  // another document's links changed: read now, and again once the server has rebuilt them (just after the event)
  useProjectEventsOf(ctx.orgId, ctx.projectId, event => event.type === 'document.changed' && event.documentId !== ctx.documentId, () => {
    again()
    setTimeout(again, LINKS_REBUILD_MS)
  })

  useEffect(() => {
    let stale = false
    client.call('specs.designDocs.backlinks', { params: { orgId: ctx.orgId, documentId: ctx.documentId } }).then(
      out => !stale && setState({ status: 'ready', items: out.items }),
      error => !stale && setState({ status: 'error', error }),
    )
    return () => {
      stale = true
    }
  }, [client, ctx.documentId, ctx.orgId, round])

  if (state.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.designDocs.backlinks.loading')}</LoadingStatus>
  if (state.status === 'error') return <p className="text-label-sm" role="alert">{t(specsProblem(state.error).key)}</p>
  if (state.items.length === 0) return <p className="text-label-sm text-foreground/70" data-backlinks="0">{t('specs.designDocs.backlinks.none')}</p>
  const key = projectKeyOfPage()
  const names = backlinkNames(state.items, t)
  return (
    <ul className="flex flex-col gap-3" aria-label={t('specs.designDocs.backlinks.title')} data-backlinks={state.items.length}>
      {state.items.map(b => {
        const href = backlinkPath(org?.slug ?? null, key, b)
        const title = names.get(b.documentId)
        return (
          <li key={b.documentId} className="flex flex-col gap-0.5" data-backlink={b.documentId}>
            {href ? <a href={href} className="text-label-sm font-medium">{title}</a> : <span className="text-label-sm font-medium">{title}</span>}
            {b.links.map((l, i) => (
              <code key={`${l.href}:${i}`} className="break-all font-mono text-label-sm text-foreground/70" data-backlink-href="">
                {l.href}
              </code>
            ))}
          </li>
        )
      })}
    </ul>
  )
}

/** Reads a document's links again (after an edit elsewhere changed them). */
export const reloadLinks = (orgId: string, documentId: string) => loadLinks(platform, orgId, documentId, true)
