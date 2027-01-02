/**
 * One box of the map, opened in the sheet (LNK-2): its name in full, what the state of it is, the words it rests on, what it says in short, and
 * how it hangs together with the others. The way back is at the top. What proves it is shown in place (LNK-3, `ConnectionProof.tsx`).
 */
import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft, ExternalLink, FileText, Workflow } from 'lucide-react'
import { CONNECTION_STARTS, type ConnectionWords, type Connections, type OpenConnectionNode, type SpecProjectDetail, type ThemeReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SecondaryButton } from '../../pages/page-parts'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { feedbackItemPath } from '../paths'
import { CodePlaces, codePlacesOf, LastRun, PLACES_MAX, SaidWords, useCodePlaces } from './ConnectionProof'
import { hrefOfNode, idOfRef, isUnproved, lineWords, relationsOf, titleOf, wholeKey, wholeTitle, type Relation, type WordsAt } from './connections-model'
import { KIND_ICONS } from './kind-icons'
import { useRead, WhenRead } from './use-read'

export interface ConnectionDetailProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  answer: Connections
  node: OpenConnectionNode
  words: WordsAt
  /** Another thing that hangs on it, opened from here. */
  onOpen(node: OpenConnectionNode): void
  /** Everything connected to this one; absent for a thing that cannot be asked about, and for the one the map is of. */
  onCenter?(): void
}

export function ConnectionDetail({ org, project, client, answer, node, words, onOpen, onCenter }: ConnectionDetailProps) {
  const { t } = words
  const heading = useRef<HTMLHeadingElement>(null)
  // after the sheet, which puts the focus on its own title when it shows something else
  useEffect(() => heading.current?.focus({ preventScroll: true }), [node.ref])
  const Icon = KIND_ICONS[node.kind]
  const relations = relationsOf(answer, node.ref)
  const groups = Map.groupBy(relations, (r) => r.words)
  const files = saidIn(node, relations)
  const quotes = [...new Set(relations.flatMap(({ edge }) => (edge.words === undefined && edge.quote !== undefined ? [edge.quote] : [])))]
  const [first] = node.kind === 'knowledge' ? (files[0]?.said ?? []) : []
  const link = hrefOfNode(node, { orgSlug: org.slug, projectKey: project.key }, first?.passage ?? null)
  const at = { orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key, client }
  const code = useCodePlaces(at, answer, node)
  const hasLines = node.kind === 'code' && code.status === 'ready' && code.value.length > 0
  const place = [node.place.repository, node.place.path].filter(Boolean).join('/')
  return (
    <article className="connections-detail" data-connections-detail={node.ref}>
      <header className="flex min-w-0 flex-col gap-1.5">
        <p className="flex min-w-0 items-center gap-2 text-muted-foreground" data-detail-line="" data-unproved={isUnproved(node) ? '' : undefined}>
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{lineWords(node, words)}</span>
        </p>
        <h3 ref={heading} tabIndex={-1} dir="auto" className="text-lg font-semibold tracking-tight wrap-anywhere outline-none" data-detail-title="">{node.kind === 'code' ? titleOf(node) : wholeTitle(node)}</h3>
        {(node.kind === 'code' || node.kind === 'pull_request') && place !== '' && <p className="wrap-anywhere font-mono text-muted-foreground">{place}</p>}
      </header>
      {files.map(({ file, said }) => <SaidWords key={file.ref} at={at} fileId={idOfRef(file.ref)} said={said} hasPage={file.state === 'here' || file.state === 'withdrawn'} words={words} />)}
      {quotes.map((quote) => (
        <blockquote key={quote} className="border-s-2 border-accent ps-3 wrap-anywhere" dir="auto" data-detail-quote="">
          {quote}
        </blockquote>
      ))}
      {node.kind === 'test' && node.key !== null && <LastRun at={at} node={node} words={words} />}
      <InShort org={org} project={project} client={client} node={node} words={words} />
      {node.kind === 'code' && <CodePlaces reading={code} isPart={codePlacesOf(answer, node).length > PLACES_MAX} />}
      <div className="flex flex-wrap gap-2 empty:hidden" data-print-hide="">
        {/* lines have their own way to the repository, at the commit they were read from */}
        {link && !hasLines && (link.isOutside ? (
          <a href={link.href} target="_blank" rel="noopener noreferrer" className="connections-action" data-detail-open="">
            <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.connections.detail.openOutside')}
          </a>
        ) : (
          <ShellLink href={link.href} className="connections-action" data-detail-open="">
            <FileText aria-hidden="true" className="size-4 shrink-0" />
            {t(first !== undefined ? 'specs.connections.detail.openLine' : 'specs.connections.detail.open')}
          </ShellLink>
        ))}
        {onCenter && (
          <button type="button" onClick={onCenter} className="connections-action" data-detail-center="">
            <Workflow aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.connections.detail.center')}
          </button>
        )}
      </div>
      {relations.length > 0 && (
        <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.connections.detail.how')}>
          {[...groups].map(([key, mine]) => (
            <div key={key} className="flex min-w-0 flex-col gap-1.5" data-detail-relation={key.split('.').at(-1)}>
              <h4 className="font-semibold">{t(key)}</h4>
              <ul className="flex flex-col gap-1.5">
                {mine.map((r) => <li key={r.node.ref}><RelationRow relation={r} words={words} onOpen={onOpen} /></li>)}
              </ul>
            </div>
          ))}
        </section>
      )}
    </article>
  )
}

/** The files whose words are shown, each once with all its sentences: those of a file itself, or those that a requirement rests on. */
function saidIn(node: OpenConnectionNode, relations: readonly Relation[]): { file: OpenConnectionNode; said: ConnectionWords[] }[] {
  const files = new Map<string, { file: OpenConnectionNode; said: Map<string, ConnectionWords> }>()
  for (const { node: other, edge } of relations) {
    const file = node.kind === 'knowledge' ? node : other
    const { said } = files.get(file.ref) ?? { said: new Map<string, ConnectionWords>() }
    for (const one of edge.words ?? []) said.set(one.passage, one)
    if (said.size > 0) files.set(file.ref, { file, said })
  }
  return [...files.values()].map(({ file, said }) => ({ file, said: [...said.values()].sort((a, b) => (a.second ?? 0) - (b.second ?? 0)) }))
}

function RelationRow({ relation: { node, edge }, words, onOpen }: { relation: Relation; words: WordsAt; onOpen(node: OpenConnectionNode): void }) {
  const Icon = KIND_ICONS[node.kind]
  return (
    <button type="button" className="connections-row" onClick={() => onOpen(node)} data-detail-to={node.ref} data-unproved={isUnproved(node) ? '' : undefined}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="flex min-w-0 flex-col">
        <span className="connections-row-line">{lineWords(node, words)}</span>
        <span className="wrap-anywhere" dir="auto">{wholeTitle(node)}</span>
        {edge.places && edge.places.length > 0 && <span className="connections-row-line wrap-anywhere">{words.t('specs.connections.detail.places', { places: edge.places.map(wholeKey).join(', ') })}</span>}
      </span>
    </button>
  )
}

/** The way back, above what is open. */
export function BackRow({ words, onBack }: { words: WordsAt; onBack(): void }) {
  return (
    <div className="border-b border-border bg-background px-4 py-1.5" data-print-hide="">
      <SecondaryButton onClick={onBack} data-connections-back="">
        <span className="inline-flex items-center gap-1.5">
          <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
          {words.t('specs.connections.back')}
        </span>
      </SecondaryButton>
    </div>
  )
}

// ── what it says, in short ──────────────────────────────────────────────────

type Short = { purpose?: string; lines?: { words: string; then?: string }[]; heading?: string; said?: ThemeReport[]; /** So many others said something. */ moreSaid?: number }

/** So many messages of a theme stand here; all of them are on its page. */
const SAID_HERE = 3

/** What a work item, a test and a theme say. The others are their title, or are read on their page. */
async function readShort(client: SpecsClient, orgId: string, node: OpenConnectionNode): Promise<Short | null> {
  switch (node.kind) {
    case 'work_item': {
      const item = await client.call('specs.workItems.get', { params: { orgId, key: node.key! } })
      return { purpose: item.description.purpose, heading: 'specs.workItems.field.acceptance', lines: item.description.acceptance.map((words) => ({ words })) }
    }
    case 'test': {
      const { testCase } = await client.call('specs.testCases.get', { params: { orgId, caseId: idOfRef(node.ref) } })
      return { purpose: testCase.description, heading: 'specs.connections.detail.steps', lines: testCase.steps.map(({ action, expected }) => ({ words: action, then: expected })) }
    }
    case 'theme': {
      const params = { orgId, themeId: idOfRef(node.ref) }
      const [{ theme }, { items, total }] = await Promise.all([client.call('specs.themes.get', { params }), client.call('specs.themeAnswers.reports', { params, query: { limit: SAID_HERE } })])
      return { purpose: theme.description ?? '', said: items, moreSaid: total - items.length }
    }
    default:
      return null
  }
}
const HAS_SHORT = new Set<OpenConnectionNode['kind']>(['work_item', 'test', 'theme'])

/** What people wrote, in their own words: from a requirement it is one step to who asked for it, and to the message. */
function Said({ reports, more, hrefOf, t }: { reports: readonly ThemeReport[]; more: number; hrefOf(key: string): string; t: WordsAt['t'] }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5" data-detail-messages="">
      <h4 className="font-semibold">{t('specs.feedback.desk.said.title')}</h4>
      <ul className="flex flex-col gap-3">
        {reports.map((report) => (
          <li key={report.id} className="flex min-w-0 flex-col items-start gap-0.5">
            {(report.words.length > 0 ? report.words : [report.title]).map((words, i) => (
              <blockquote key={report.quoteIds[i] ?? i} className="line-clamp-6 max-w-full border-s-2 border-accent ps-3 whitespace-pre-line wrap-anywhere" dir="auto">
                {t(!report.quoted && report.cut ? 'specs.feedback.desk.said.cut' : 'specs.feedback.desk.said.quote', { words })}
              </blockquote>
            ))}
            <ShellLink href={hrefOf(report.key)} className="ps-3 font-mono text-label-sm text-secondary underline underline-offset-2">{report.key}</ShellLink>
          </li>
        ))}
        {more > 0 && <li className="ps-3 text-secondary" data-detail-messages-more={more}>{t('common.andMore', { count: more, formatted: formatNumber(more) })}</li>}
      </ul>
    </section>
  )
}

function InShort({ org, project, client, node, words: { t } }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; node: OpenConnectionNode; words: WordsAt }): ReactNode {
  const has = HAS_SHORT.has(node.kind) && node.key !== null
  // The ref says which thing it is; another title of it changes nothing here
  const reading = useRead(has ? node.ref : null, () => readShort(client, org.orgId, node))
  if (!has) return null
  return (
    <WhenRead reading={reading}>
      {(short) => {
        const { purpose, lines = [], heading, said = [], moreSaid = 0 } = short ?? {}
        return (
          <div className="flex min-w-0 flex-col gap-3 empty:hidden" data-detail-short="">
            {purpose && <CommentMarkdown body={purpose} mentionLabel={(name) => name} />}
            {said.length > 0 && <Said reports={said} more={moreSaid} hrefOf={(key) => feedbackItemPath(org.slug, project.key, key)} t={t} />}
            {lines.length > 0 && heading && (
              <section className="flex min-w-0 flex-col gap-1.5">
                <h4 className="font-semibold">{t(heading)}</h4>
                <ol className="flex list-decimal flex-col gap-1.5 ps-5">
                  {lines.map((line, i) => (
                    <li key={i} className="wrap-anywhere" dir="auto">
                      {line.words}
                      {line.then && <span className="block text-muted-foreground">{t('specs.connections.detail.expected', { words: line.then })}</span>}
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )
      }}
    </WhenRead>
  )
}

/** Whether the platform can be asked what is connected to it. */
export const canBeAsked = (node: OpenConnectionNode): boolean => (CONNECTION_STARTS as readonly string[]).includes(node.kind)
