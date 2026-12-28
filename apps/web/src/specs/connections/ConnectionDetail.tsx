/**
 * One box of the map, opened in the sheet (LNK-2): its name in full, what the state of it is, the words it rests on, what it says in short, and
 * how it hangs together with the others. The way back is at the top.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ExternalLink, FileText, Workflow } from 'lucide-react'
import { CONNECTION_STARTS, type Connections, type OpenConnectionNode, type SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SecondaryButton } from '../../pages/page-parts'
import { CommentMarkdown } from '../comments/markdown'
import { ShellLink, SkeletonRows } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { hrefOfNode, isUnproved, lineWords, relationsOf, titleOf, wholeKey, wholeTitle, type Relation, type WordsAt } from './connections-model'
import { KIND_ICONS } from './kind-icons'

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
  const [said] = relations.filter((r) => r.edge.quote !== undefined)
  const link = hrefOfNode(node, { orgSlug: org.slug, projectKey: project.key }, said?.edge.passage ?? null)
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
      {relations.filter((r) => r.edge.quote !== undefined).map((r) => (
        <blockquote key={`${r.node.ref} ${r.words}`} className="border-s-2 border-accent ps-3 wrap-anywhere" dir="auto" data-detail-quote="">
          {r.edge.quote}
        </blockquote>
      ))}
      <InShort org={org} client={client} node={node} words={words} />
      <div className="flex flex-wrap gap-2 empty:hidden" data-print-hide="">
        {link && (link.isOutside ? (
          <a href={link.href} target="_blank" rel="noopener noreferrer" className="connections-action" data-detail-open="">
            <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.connections.detail.openOutside')}
          </a>
        ) : (
          <ShellLink href={link.href} className="connections-action" data-detail-open="">
            <FileText aria-hidden="true" className="size-4 shrink-0" />
            {t(node.kind === 'knowledge' && said?.edge.passage ? 'specs.connections.detail.openLine' : 'specs.connections.detail.open')}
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

const idOf = (node: OpenConnectionNode) => node.ref.slice(node.ref.indexOf(':') + 1)
type Short = { purpose?: string; lines?: { words: string; then?: string }[]; heading?: string }

/** What a work item, a test and a theme say. The others are their title, or are read on their page. */
async function readShort(client: SpecsClient, orgId: string, node: OpenConnectionNode): Promise<Short | null> {
  switch (node.kind) {
    case 'work_item': {
      const item = await client.call('specs.workItems.get', { params: { orgId, key: node.key! } })
      return { purpose: item.description.purpose, heading: 'specs.workItems.field.acceptance', lines: item.description.acceptance.map((words) => ({ words })) }
    }
    case 'test': {
      const { testCase } = await client.call('specs.testCases.get', { params: { orgId, caseId: idOf(node) } })
      return { purpose: testCase.description, heading: 'specs.connections.detail.steps', lines: testCase.steps.map(({ action, expected }) => ({ words: action, then: expected })) }
    }
    case 'theme': {
      const { theme } = await client.call('specs.themes.get', { params: { orgId, themeId: idOf(node) } })
      return { purpose: theme.description ?? '' }
    }
    default:
      return null
  }
}
const HAS_SHORT = new Set<OpenConnectionNode['kind']>(['work_item', 'test', 'theme'])

function InShort({ org, client, node, words }: { org: CurrentOrg; client: SpecsClient; node: OpenConnectionNode; words: WordsAt }): ReactNode {
  const { t } = words
  const has = HAS_SHORT.has(node.kind) && node.key !== null
  const [read, setRead] = useState<{ ref: string; short: Short | null; hasFailed: boolean } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!has) return
    let isCurrent = true
    readShort(client, org.orgId, node).then(
      (short) => isCurrent && setRead({ ref: node.ref, short, hasFailed: false }),
      () => isCurrent && setRead({ ref: node.ref, short: null, hasFailed: true }),
    )
    return () => {
      isCurrent = false
    }
    // The ref says which thing it is; another title of it changes nothing here
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, org.orgId, node.ref, has, round])
  if (!has) return null
  if (read?.ref !== node.ref) return <SkeletonRows rows={2} label={t('specs.project.loading')} />
  if (read.hasFailed)
    return (
      <p className="flex flex-wrap items-center gap-2 text-muted-foreground" data-detail-failed="">
        {t('specs.connections.detail.failed')}
        <SecondaryButton onClick={() => { setRead(null); setRound((n) => n + 1) }}>{t('specs.project.retry')}</SecondaryButton>
      </p>
    )
  const { purpose, lines = [], heading } = read.short ?? {}
  return (
    <div className="flex min-w-0 flex-col gap-3 empty:hidden" data-detail-short="">
      {purpose && <CommentMarkdown body={purpose} mentionLabel={(name) => name} />}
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
}

/** Whether the platform can be asked what is connected to it. */
export const canBeAsked = (node: OpenConnectionNode): boolean => (CONNECTION_STARTS as readonly string[]).includes(node.kind)
