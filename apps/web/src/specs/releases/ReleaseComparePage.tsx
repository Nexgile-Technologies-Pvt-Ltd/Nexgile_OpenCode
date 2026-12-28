/**
 * A frozen release against another one of its project, or against the project now (SCP-4),
 * `…/releases/:releaseId/compare?to=<release>&document=<id>`: the documents that were added, removed, renamed, moved or
 * rewritten; the requirements that are new, changed, gone or renumbered, by their ids; the approvals given and lost;
 * and what was decided differently about a requirement's importance, value and effort (SCP-11). A document opens in the compare view of two versions (`CompareView.tsx`).
 *
 * The older side is always the state before: comparing with a release that was frozen earlier says what changed up to
 * the one of the page. The choice of the other side and the open document live in the address, so a copied link, a reload and Back show the
 * same comparison. The counts are always the whole numbers; a list that was cut says so. **Compare the code** asks the
 * agent for the same of the code the two sides name (RPO-10).
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release, ReleaseCompare, ReleaseDocumentChange, ReleaseRequirementChange, SpecProjectDetail } from '@nexgile/platform-client'
import { Bot, Package } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { approverName } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FILTER_SELECT } from '../components/specs-styles'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { WithProject } from '../pages/ProjectHomePage'
import { isDocumentId, releaseComparePath, releaseDocumentPath, releasePath, releasesPath } from '../paths'
import { ScopeChangeRow } from '../scope/frozen'
import { CompareBody } from '../versions/CompareView'
import { useVersionTimes } from '../versions/parts'
import { compareCode, compareCodeShown } from './ask-agent'
import { CompareCode } from './AskAgentButtons'
import { changeKeys, compareSides, releaseProblem, REQUIREMENT_CHANGE_KEYS, requirementGroups, retryUnlessGone, sameEverywhere } from './model'
import { ReleaseKindBadge, type ReleasesClient } from './parts'
import { BackToReleases, useDocumentName, usePhaseWords } from './ReleasePage'
import { useLoaded } from './useFrozenRelease'

/** Requirements and documents shown before "Show more". */
const SHOWN = 100
/** Pages of frozen releases offered as the other side (100 each; a project keeps at most 200). */
const RELEASE_PAGES = 3

export default function ReleaseComparePage({ projectKey, releaseId, client = platform }: { projectKey: string; releaseId: string; client?: ReleasesClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Compare org={org} project={project} releaseId={releaseId} client={client} />} />
}

async function frozenReleases(client: ReleasesClient, orgId: string, projectId: string): Promise<Release[]> {
  const out: Release[] = []
  let cursor: string | null = null
  for (let page = 0; page < RELEASE_PAGES; page++) {
    const answer: { items: Release[]; nextCursor: string | null } = await client.call('specs.releases.list', { params: { orgId, projectId }, query: { state: 'frozen', limit: 100, ...(cursor ? { cursor } : {}) } })
    out.push(...answer.items)
    cursor = answer.nextCursor
    if (!cursor) break
  }
  return out
}

/** "June 2026", or the project now. */
function useSideName(): (name: string | null) => string {
  const { t } = useTranslation()
  return (name) => name ?? t('specs.releases.compare.nowInline')
}

function Compare({ org, project, releaseId, client }: { org: CurrentOrg; project: SpecProjectDetail; releaseId: string; client: ReleasesClient }) {
  const { t } = useTranslation()
  const id = useId()
  const isNew = useNewScreens()
  // the bar is made again when the switches are known
  useFlag('specs.code_releases', org.orgId)
  const { dateTime } = useVersionTimes()
  const sideName = useSideName()
  const search = new URLSearchParams(useShellSearch())
  const askedTo = search.get('to')?.toLowerCase() ?? null
  const to = askedTo && isDocumentId(askedTo) ? askedTo : null
  const askedDocument = search.get('document')?.toLowerCase() ?? null
  const documentId = askedDocument && isDocumentId(askedDocument) ? askedDocument : null
  const [release, retryRelease] = useLoaded(`${org.orgId}:${releaseId}`, () => client.call('specs.releases.get', { params: { orgId: org.orgId, releaseId } }))
  const [others] = useLoaded(`${org.orgId}:${project.id}`, () => frozenReleases(client, org.orgId, project.id))
  const sides = compareSides(release.status === 'ready' ? release.value.release : null, to, others)
  const [compare, retryCompare] = useLoaded(sides && `${sides.from}:${sides.to ?? 'current'}`, () => client.call('specs.releases.compare', { params: { orgId: org.orgId, releaseId: sides!.from }, query: { to: sides!.to ?? 'current' } }))
  const listHeading = useRef<HTMLHeadingElement>(null)
  const wasOpen = useRef(false)
  // back from a document: the reader is at the list again
  useEffect(() => {
    if (documentId === null && wasOpen.current) listHeading.current?.focus()
    wasOpen.current = documentId !== null
  }, [documentId])

  if (release.status === 'error' && releaseProblem(release.error).gone) return <NotFoundPage />
  if (release.status === 'ready' && release.value.release.projectId !== project.id) return <NotFoundPage />
  const name = release.status === 'ready' ? release.value.release.name : ''
  // on the new screens each side is its words and its name on one line
  const side = isNew ? 'flex min-w-0 flex-wrap items-center gap-2' : 'flex min-w-0 flex-1 flex-col gap-1'
  const go = (nextTo: string | null, nextDocument: string | null) => navigateShell(releaseComparePath(org.slug, project.key, releaseId, nextTo, nextDocument))
  const other = others.status === 'ready' ? others.value.find((r) => r.id === to) : undefined
  // the two sides whose code the agent can compare: the older one first
  const code = release.status === 'ready' && (to === null || other) ? { from: sides?.reversed && other ? other : release.value.release, to: sides?.reversed ? release.value.release : other ?? null } : null
  const otherName = to === null ? null : other?.name ?? (compare.status === 'ready' && !sides?.reversed ? compare.value.to.name : null) ?? (compare.status === 'loading' ? '…' : t('specs.releases.compare.unknown'))
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="releases"
      title={t('specs.releases.compare.title')}
      own={{
        action: code !== null && compareCodeShown(org.orgId, code.from, code.to) && { id: 'code', label: t('specs.releases.code.compare'), icon: Bot, data: { 'data-release-compare-code': '' }, onSelect: () => compareCode(org.orgId, project.id, code.from, code.to) },
        entries: [{ id: 'releases', label: t('specs.releases.back'), icon: Package, href: releasesPath(org.slug, project.key), data: { 'data-releases-back': '' } }],
      }}
    >
      {!isNew && <BackToReleases orgSlug={org.slug} projectKey={project.key} />}
      {release.status === 'loading' && <SkeletonRows rows={4} label={t('specs.releases.compare.loading')} />}
      {release.status === 'error' && <SpecsProblemNotice problem={releaseProblem(release.error)} onRetry={retryRelease} />}
      {release.status === 'ready' && (
        <div className="flex min-w-0 flex-col gap-5" data-release-compare-page={releaseId}>
          <div className={isNew ? 'flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2' : `${SPECS_PANEL} flex min-w-0 flex-col gap-4 p-4 sm:flex-row sm:items-end`}>
            <div className={side}>
              <span className="text-label-sm text-foreground/70">{t(sides?.reversed ? 'specs.releases.compare.until' : 'specs.releases.compare.from')}</span>
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <ShellLink href={releasePath(org.slug, project.key, releaseId)} className="min-w-0 text-label font-semibold underline underline-offset-2 wrap-anywhere" data-compare-from=""><span {...nameProps(name, 100)} /></ShellLink>
                <ReleaseKindBadge kind={release.value.release.kind} />
                {release.value.release.frozenAt && <span className="text-label-sm text-foreground/70">{dateTime(release.value.release.frozenAt)}</span>}
              </span>
            </div>
            <div className={side}>
              <label htmlFor={`${id}-to`} className="text-label-sm text-foreground/70">{t('specs.releases.compare.to')}</label>
              <select id={`${id}-to`} className={isNew ? `${SPECS_FILTER_SELECT} max-w-full min-w-0 sm:max-w-96 pointer-coarse:min-h-11` : SPECS_FIELD} value={to ?? 'current'} onChange={(event) => go(event.target.value === 'current' ? null : event.target.value, null)} data-compare-to="">
                <option value="current">{t('specs.releases.compare.now')}</option>
                {to !== null && (others.status !== 'ready' || !others.value.some((r) => r.id === to)) && <option value={to}>{otherName}</option>}
                {others.status === 'ready' && others.value.filter((r) => r.id !== releaseId || r.id === to).map((r) => <option key={r.id} value={r.id}>{t('specs.releases.compare.option', { name: r.name, time: dateTime(r.frozenAt!) })}</option>)}
              </select>
              {others.status === 'error' && <SpecsProblemNotice problem={releaseProblem(others.error)} />}
            </div>
            {!isNew && code && <CompareCode orgId={org.orgId} from={code.from} to={code.to} />}
          </div>
          {documentId !== null && sides ? (
            <DocumentCompare key={`${to ?? ''}:${documentId}`} org={org} projectKey={project.key} releaseId={sides.from} to={sides.to} documentId={documentId} client={client} names={sides.reversed ? { from: sideName(otherName), to: name } : { from: name, to: sideName(otherName) }} change={compare.status === 'ready' ? compare.value.documents.find((d) => d.documentId === documentId) : undefined} onBack={() => go(to, null)} />
          ) : (
            <>
              {compare.status === 'loading' && <SkeletonRows rows={6} label={t('specs.releases.compare.loading')} />}
              {compare.status === 'error' && <SpecsProblemNotice problem={releaseProblem(compare.error)} onRetry={retryUnlessGone(compare.error, retryCompare)} />}
              {compare.status === 'ready' && <CompareResult compare={compare.value} heading={listHeading} documentPath={(d) => releaseComparePath(org.slug, project.key, releaseId, to, d)} />}
            </>
          )}
        </div>
      )}
    </ProjectFrame>
  )
}

function DocumentCompare({ org, projectKey, releaseId, to, documentId, client, names, change, onBack }: { org: CurrentOrg; projectKey: string; releaseId: string; to: string | null; documentId: string; client: ReleasesClient; names: { from: string; to: string }; change: ReleaseDocumentChange | undefined; onBack(): void }) {
  const { t } = useTranslation()
  const documentName = useDocumentName()
  const [compare, retry] = useLoaded(`${releaseId}:${to ?? ''}:${documentId}`, () => client.call('specs.releases.compareDocument', { params: { orgId: org.orgId, releaseId, documentId }, query: { to: to ?? 'current' } }))
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus()
  }, [])
  return (
    <div className="flex min-w-0 flex-col gap-3" data-release-compare-document={documentId}>
      <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight wrap-anywhere outline-none">{change ? documentName(change) : t('specs.releases.compare.oneDocument')}</h2>
      <p className="flex flex-wrap gap-4 text-label-sm">
        {change?.change !== 'added' && <ShellLink href={releaseDocumentPath(org.slug, projectKey, releaseId, documentId)} className="font-medium text-accent underline underline-offset-2">{t('specs.releases.compare.readIn', { name: names.from })}</ShellLink>}
        {to !== null && change?.change !== 'removed' && <ShellLink href={releaseDocumentPath(org.slug, projectKey, to, documentId)} className="font-medium text-accent underline underline-offset-2">{t('specs.releases.compare.readIn', { name: names.to })}</ShellLink>}
      </p>
      {compare.status === 'loading' && <SkeletonRows rows={6} label={t('specs.releases.compare.loading')} />}
      {compare.status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <SpecsProblemNotice problem={releaseProblem(compare.error)} onRetry={retryUnlessGone(compare.error, retry)} />
          <SecondaryButton onClick={onBack}>{t('specs.releases.compare.back')}</SecondaryButton>
        </div>
      )}
      {compare.status === 'ready' && <CompareBody compare={compare.value} onBack={onBack} initialMode={change?.kind === 'contract' ? 'lines' : undefined} names={names} backLabel={t('specs.releases.compare.back')} />}
    </div>
  )
}

function More({ shown, total, onMore }: { shown: number; total: number; onMore(): void }) {
  const { t } = useTranslation()
  if (shown >= total) return null
  return <SecondaryButton className="self-start" onClick={onMore} data-compare-more="">{t('specs.releases.compare.more', { count: total - shown })}</SecondaryButton>
}

/** The lists (separate so the view tests render it without a server). */
export function CompareResult({ compare: c, heading, documentPath }: { compare: ReleaseCompare; heading?: React.Ref<HTMLHeadingElement>; documentPath(documentId: string): string }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const documentName = useDocumentName()
  const phaseWords = usePhaseWords()
  const id = useId()
  const [documents, setDocuments] = useState(SHOWN)
  const [requirements, setRequirements] = useState(SHOWN)
  const [decisions, setDecisions] = useState(SHOWN)
  const { documents: d, requirements: r, approvals: a, scope: decided = 0 } = c.counts
  const scope = c.scope ?? []
  const summary = [
    t('specs.releases.compare.documentsSum', { added: d.added, removed: d.removed, changed: d.changed, same: d.unchanged }),
    t('specs.releases.compare.requirementsSum', { added: r.added, removed: r.removed, changed: r.changed, renumbered: r.renumbered }),
    t('specs.releases.compare.approvalsSum', { gained: a.gained, lost: a.lost }),
    ...(decided > 0 ? [t('specs.scope.frozen.changed', { count: decided })] : []),
  ]
  return (
    <div className="flex min-w-0 flex-col gap-6" data-release-comparison={sameEverywhere(c) ? 'same' : 'differs'}>
      <section aria-labelledby={`${id}-sum`} className="flex min-w-0 flex-col gap-2">
        <h2 ref={heading} tabIndex={-1} id={`${id}-sum`} className="text-xl font-semibold tracking-tight outline-none">{sameEverywhere(c) ? t('specs.releases.compare.same') : t('specs.releases.compare.summary')}</h2>
        {!sameEverywhere(c) && <ul className="flex list-disc flex-col gap-1 pl-5 text-label-sm" data-compare-summary="">{summary.map((line) => <li key={line}>{line}</li>)}</ul>}
        {c.otherScope && <p className="text-label-sm" data-compare-other-scope="">{t('specs.releases.compare.otherScope')}</p>}
        {!c.complete && <p className="text-label-sm" data-compare-cut="">{t('specs.releases.compare.cut')}</p>}
      </section>
      {c.documents.length > 0 && (
        <section aria-labelledby={`${id}-documents`} className="flex min-w-0 flex-col gap-3" data-compare-documents="">
          <h2 id={`${id}-documents`} className="text-label-lg font-semibold">{t('specs.releases.view.documents')}</h2>
          <ul className={`${SPECS_PANEL} divide-y divide-border`}>
            {c.documents.slice(0, documents).map((doc) => (
              <li key={doc.documentId} className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4" data-compare-document={doc.documentId} data-compare-change={doc.change}>
                <div className="flex min-w-0 flex-col">
                  <ShellLink href={documentPath(doc.documentId)} className="min-w-0 text-label-sm font-medium wrap-anywhere underline underline-offset-2" data-compare-open="">{documentName(doc)}</ShellLink>
                  {doc.fromTitle !== null && <span className="text-label-sm text-foreground/70 wrap-anywhere" data-compare-was="">{t('specs.releases.compare.was', { name: doc.fromTitle })}</span>}
                  {doc.fromSpecTitle !== null && <span className="text-label-sm text-foreground/70 wrap-anywhere" data-compare-was-spec="">{t('specs.releases.compare.specWas', { name: doc.fromSpecTitle })}</span>}
                </div>
                <span className="flex shrink-0 flex-wrap gap-1.5">{changeKeys(doc).map((key) => <span key={key} className="rounded border border-border px-1.5 py-0.5 text-label-sm">{t(key)}</span>)}</span>
              </li>
            ))}
          </ul>
          <More shown={documents} total={c.documents.length} onMore={() => setDocuments((n) => n + SHOWN)} />
        </section>
      )}
      {c.requirements.length > 0 && (
        <section aria-labelledby={`${id}-requirements`} className="flex min-w-0 flex-col gap-3" data-compare-requirements="">
          <h2 id={`${id}-requirements`} className="text-label-lg font-semibold">{t('specs.releases.compare.requirements')}</h2>
          {requirementGroups({ documents: c.documents, requirements: c.requirements.slice(0, requirements) }).map((g) => (
            <section key={g.documentId} className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-label={g.title} data-compare-requirements-of={g.documentId}>
              <h3 className="border-b border-border px-4 py-2.5 text-label-sm font-semibold wrap-anywhere"><ShellLink href={documentPath(g.documentId)} className="underline-offset-2 hover:underline">{g.title}</ShellLink></h3>
              <ul className="divide-y divide-border">{g.changes.map((one, i) => <Requirement key={`${one.id}:${i}`} change={one} />)}</ul>
            </section>
          ))}
          <More shown={requirements} total={c.requirements.length} onMore={() => setRequirements((n) => n + SHOWN)} />
        </section>
      )}
      {scope.length > 0 && (
        <section aria-labelledby={`${id}-scope`} className="flex min-w-0 flex-col gap-3" data-compare-scope={scope.length}>
          <h2 id={`${id}-scope`} className="text-label-lg font-semibold">{t('specs.scope.title')}</h2>
          <ul className={`${SPECS_PANEL} divide-y divide-border`}>{scope.slice(0, decisions).map((one) => <ScopeChangeRow key={`${one.documentId} ${one.id}`} change={one} />)}</ul>
          <More shown={decisions} total={scope.length} onMore={() => setDecisions((n) => n + SHOWN)} />
        </section>
      )}
      {c.approvals.length > 0 && (
        <section aria-labelledby={`${id}-approvals`} className="flex min-w-0 flex-col gap-3" data-compare-approvals="">
          <h2 id={`${id}-approvals`} className="text-label-lg font-semibold">{t('specs.releases.view.approvals')}</h2>
          <ul className={`${SPECS_PANEL} divide-y divide-border`}>
            {c.approvals.map((one, i) => (
              <li key={i} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-label-sm" data-compare-approval={one.change}>
                <span className="rounded border border-border px-1.5 py-0.5">{t(one.change === 'gained' ? 'specs.releases.compare.gained' : 'specs.releases.compare.lost')}</span>
                <span className="min-w-0 font-medium wrap-anywhere">{one.spec.title}: {phaseWords(one.phase)}{one.step ? `, ${one.step}` : ''}</span>
                <span className="text-foreground/70">{t('specs.releases.view.approvedBy', { name: approverName({ displayName: one.name, guest: one.guest, standingInFor: one.standingInFor }, nameWords(t, 'specs.releases.view.formerPerson')), time: dateTime(one.approvedAt) })}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Requirement({ change: r }: { change: ReleaseRequirementChange }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-4 py-3 text-label-sm" data-compare-requirement={r.id} data-compare-requirement-change={r.change}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="shrink-0 rounded border border-border px-1.5 py-0.5">{t(REQUIREMENT_CHANGE_KEYS[r.change])}</span>
        <span className="min-w-0 font-medium wrap-anywhere"><span className="font-mono">{r.id}</span> {r.title}</span>
        {r.fromId !== null && r.fromId !== r.id && <span className="text-foreground/70">{t('specs.releases.compare.wasId', { id: r.fromId })}</span>}
      </div>
      {r.fromTitle !== null && r.fromTitle !== r.title && r.change !== 'removed' && <p className="text-foreground/70 wrap-anywhere">{t('specs.releases.compare.was', { name: r.fromTitle })}</p>}
      {r.textChanged && <p className="text-foreground/70">{t('specs.releases.compare.storyChanged')}</p>}
      {r.change !== 'added' && r.change !== 'removed' && r.criteria.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-2 border-l-2 border-border pl-3">
          {r.criteria.map((k, i) => (
            <li key={i} className="flex min-w-0 flex-col gap-0.5" data-compare-criterion={k.change}>
              <span><span className="font-mono">{k.id}</span> {t(REQUIREMENT_CHANGE_KEYS[k.change])}{k.fromId !== null && k.fromId !== k.id ? ` · ${t('specs.releases.compare.wasId', { id: k.fromId })}` : ''}</span>
              {k.change !== 'renumbered' && k.from !== null && <del className="rounded bg-destructive/10 px-1 wrap-anywhere"><span className="sr-only">{t('specs.releases.compare.before')} </span>{k.from}</del>}
              {k.change !== 'renumbered' && k.to !== null && <ins className="rounded bg-accent/10 px-1 no-underline wrap-anywhere"><span className="sr-only">{t('specs.releases.compare.after')} </span>{k.to}</ins>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
