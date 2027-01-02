/**
 * DOC-7: the complete index of the specification, `/o/<org>/specs/<KEY>/contents`: every folder, spec and document with its number, the
 * documents of each spec, and the headings in them, each a link to its place in the text. `…/contents/<folder id>` shows one part. The headings are
 * read as the texts are now (`specs.contents.headings`), some documents at a time, so a long index shows its parts at once and fills up.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ListTree, Printer } from 'lucide-react'
import { SPEC_CONTENTS_LIMITS, type ContentsHeadings, type DocumentHeadings, type SpecProjectDetail } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { ListSearch } from '../components/ListSearch'
import { useSettled } from '../components/kept-room'
import { useFilling } from '../components/filling-list'
import { FoundSaid } from '../components/FoundSaid'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_SELECT } from '../components/specs-styles'
import { NewSpecDialog } from '../components/NewSpecDialog'
import { NothingFound } from '../help/NothingFound'
import { PlaceEmpty } from '../help/PlaceEmpty'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useChoicesInAddress } from '../hooks/useInAddress'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { contentsPath, projectPath, specPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import type { SpecDocKind } from '@nexgile/spec-model/types'
import { DOCUMENT_NAME_KEYS, phaseWords } from '../phase'
import { PartIcon } from './ContentsTable'
import { folderChoices, folderPath, partHref, partRows, type PartItem, type PartRow } from './model'
import { downloadFolder, PartDownloadMenu, usePartDownloads } from './PartDownloads'
import { contentsProblem } from './problems'
import { useContents } from './useContents'
import { holdsWords } from '../../shell/find-words'
import '../components/print-sheet.css'

/** How much of the index shows: the parts, the documents of each spec, the main headings, all of them. */
export type IndexDepth = 'parts' | 'documents' | 'main' | 'all'
const DEPTHS: readonly IndexDepth[] = ['parts', 'documents', 'main', 'all']
const AS_IT_OPENS = { depth: '', text: '' } as const
/** Above this many documents the page starts with the documents, and reads headings when somebody asks for them. */
const HEADINGS_AT_START = 120

interface IndexDocument {
  id: string
  label: string | null
  href: string
  revision: number
}

/** The documents of a part, in the order they are read, each with its address. */
export function documentsOf(orgSlug: string, projectKey: string, item: PartItem, name: (kind: SpecDocKind) => string): IndexDocument[] {
  if (item.document) return [{ id: item.id, label: null, href: partHref(orgSlug, projectKey, item), revision: Date.parse(item.document.updatedAt) }]
  return item.spec!.documents.flatMap((d) => (d.kind in DOCUMENT_NAME_KEYS ? [{ id: d.id, label: name(d.kind as SpecDocKind), href: specPath(orgSlug, projectKey, item.spec!.slug, d.kind as SpecDocKind), revision: Date.parse(item.spec!.updatedAt) }] : []))
}

/** Headings of documents, read some at a time and again when a document changed. */
function useHeadings(client: SpecsClient, orgId: string, projectId: string, wanted: readonly IndexDocument[], on: boolean) {
  const [read, setRead] = useState<ReadonlyMap<string, { at: number; value: DocumentHeadings | null }>>(new Map())
  const [error, setError] = useState<unknown>(null)
  const [again, setAgain] = useState(0)
  const running = useRef(false)
  const latest = useRef(read)
  latest.current = read
  const missing = on ? wanted.filter((d) => latest.current.get(d.id)?.at !== d.revision).slice(0, SPEC_CONTENTS_LIMITS.headingDocuments) : []
  const key = missing.map((d) => `${d.id}@${d.revision}`).join()
  useEffect(() => {
    if (key === '' || running.current) return
    let open = true
    running.current = true
    client.call('specs.contents.headings', { params: { orgId, projectId }, query: { documents: missing.map((d) => d.id).join(',') } }).then(
      (answer: ContentsHeadings) => {
        running.current = false
        if (!open) return
        const found = new Map(answer.documents.map((d) => [d.documentId, d]))
        const next = new Map(latest.current)
        for (const d of missing) next.set(d.id, { at: d.revision, value: found.get(d.id) ?? null })
        setError(null)
        setRead(next)
      },
      (reason: unknown) => {
        running.current = false
        if (open) setError(reason)
      },
    )
    return () => {
      open = false
      running.current = false
    }
    // `missing` is what `key` names
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, orgId, projectId, key, again])
  return { of: (id: string) => read.get(id)?.value ?? null, left: on ? wanted.filter((d) => read.get(d.id)?.at !== d.revision).length : 0, error, retry: () => setAgain((n) => n + 1) }
}

/** Each link of the index is at least 24 px high, so that a finger meets the one it wants; on paper the lines stand close. */
const TAP = 'inline-block py-1 print:py-0'


function Index({ org, project, folderId, client }: { org: CurrentOrg; project: SpecProjectDetail; folderId: string | null; client: SpecsClient }) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const documentName = useDocumentNames()
  const { state, reload } = useContents(client, org.orgId, project.id)
  const downloads = usePartDownloads({ orgId: org.orgId, projectId: project.id, projectKey: project.key })
  const [{ depth: chosenDepth, text }, setShown] = useChoicesInAddress<{ depth: IndexDepth | ''; text: string }>(AS_IT_OPENS, { depth: DEPTHS })
  const look = (words: string) => setShown((now) => ({ ...now, text: words }))
  const contents = state.status === 'ready' ? state.contents : null
  const items = state.status === 'ready' ? state.items : null
  const folders = contents?.tree.folders
  const folder = folders?.find((f) => f.id === folderId) ?? null
  const rows = useMemo(() => (folders && items ? partRows(folders, items, { within: folder?.id ?? null }) : []), [folders, items, folder?.id])
  const nameOf = useCallback((kind: SpecDocKind) => t(DOCUMENT_NAME_KEYS[kind]), [t])
  const documents = useMemo(() => new Map(rows.flatMap((r) => (r.item ? [[r.key, documentsOf(org.slug, project.key, r.item, nameOf)] as const] : []))), [rows, org.slug, project.key, nameOf])
  const wanted = useMemo(() => [...documents.values()].flat(), [documents])
  const depth = chosenDepth || (wanted.length > HEADINGS_AT_START ? 'documents' : 'main')
  const words = text.trim()
  const withHeadings = depth === 'main' || depth === 'all' || words !== ''
  const headings = useHeadings(client, org.orgId, project.id, wanted, withHeadings)
  // The first headings push the parts under them down: the list waits a moment for them
  const isFilled = useSettled(headings.left === 0 || headings.left < wanted.length || headings.error !== null, contents !== null)

  /** Read in several goes: the line that says so keeps its room when they are done. */
  const isLong = withHeadings && wanted.length > SPEC_CONTENTS_LIMITS.headingDocuments

  const [writing, setWriting] = useState(false)
  const mayCreate = projectAllows(project, 'spec.create') && contents?.enabled === true
  // HLP-3: the first row of a folder's page is the folder itself
  const isEmptyFolder = folder !== null && rows.length <= 1

  const has = (value: string) => holdsWords(words, value)
  /** With words: the headings that hold them; else those of the chosen depth. */
  const headingsOf = (id: string) => (headings.of(id)?.headings ?? []).filter((h) => (words !== '' ? has(h.text) : depth === 'all' || (depth === 'main' && h.level <= 2)))
  const keep = new Set<string>()
  if (words !== '') {
    for (const row of rows) {
      const found = has(`${row.number} ${row.title} ${row.folder?.description ?? ''}`) || (documents.get(row.key) ?? []).some((d) => headingsOf(d.id).length > 0)
      if (!found) continue
      keep.add(row.key)
      for (const f of folderPath(folders!, row.parentId)) keep.add(`folder:${f.id}`)
    }
  }
  const shown = words !== '' ? rows.filter((r) => keep.has(r.key)) : rows
  const above = folder ? folderPath(folders!, folder.parentId) : []
  const listed = folder ? shown.filter((r) => r.folder?.id !== folder.id) : shown
  const drawn = useFilling(listed.length)
  const top = folder ? (rows[0]?.level ?? 1) : 1

  const line = (row: PartRow) => {
    const docs = documents.get(row.key) ?? []
    const spec = row.item?.spec
    const state = spec ? (spec.finished ? t('specs.contents.finished') : t(phaseWords(spec).key, phaseWords(spec, documentName).values)) : null
    const showDocs = row.item !== undefined && (depth !== 'parts' || words !== '')
    return (
      <li key={row.key} style={{ paddingInlineStart: `calc(var(--index-step) * ${row.level - top})` }} className={`flex min-w-0 flex-col gap-0.5 ${row.folder ? (row.level === top ? 'pt-4 first:pt-0' : 'pt-2') : ''}`} data-index-row={row.key}>
        <div className="flex min-w-0 items-baseline gap-2">
          {row.number !== '' && !contents!.partial && <span className="shrink-0 font-mono text-label-sm text-muted-foreground tabular-nums">{row.number}</span>}
          <PartIcon row={{ ...row, expanded: true }} className="size-4 shrink-0 self-center print:hidden" />
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            {row.folder
              ? <ShellLink href={contentsPath(org.slug, project.key, row.folder.id)} className={`${TAP} min-w-0 wrap-anywhere font-semibold underline-offset-2 hover:text-accent hover:underline ${row.level === top ? 'text-label-lg' : 'text-label'}`}><span {...nameProps(row.title, 160)} /></ShellLink>
              : <ShellLink href={partHref(org.slug, project.key, row.item!)} className={`${TAP} min-w-0 wrap-anywhere font-medium underline-offset-2 hover:text-accent hover:underline`}><span {...nameProps(row.title, 200)} /></ShellLink>}
            {state && <span className={`text-label-sm ${spec!.finished ? 'text-success' : 'text-muted-foreground'}`}>{state}</span>}
          </div>
        </div>
        {row.folder?.description && <p className="max-w-3xl text-label-sm text-muted-foreground">{row.folder.description}</p>}
        {showDocs && docs.map((d) => {
          const list = withHeadings ? headingsOf(d.id) : []
          if (words !== '' && list.length === 0) return null
          const least = Math.min(...list.map((h) => h.level))
          return (
            // "Requirements" is a page of each spec, and "Overview" a heading of each page
            <div key={d.id} role="group" aria-label={row.title} className="flex min-w-0 flex-col ps-3 text-label-sm sm:ps-6" data-index-document={d.id}>
              {d.label && <ShellLink href={d.href} className={`${TAP} w-fit font-medium text-foreground/80 underline-offset-2 hover:text-accent hover:underline`}>{d.label}</ShellLink>}
              {list.length > 0 && (
                <div role="group" aria-label={[row.title, d.label].filter(Boolean).join(' › ')}>
                  <ul className="flex min-w-0 flex-col border-s border-border ps-3">
                    {list.map((h) => (
                      <li key={h.block} style={{ paddingInlineStart: `${(h.level - least) * 1}rem` }}>
                        <ShellLink href={`${d.href}?block=${h.block}`} className={`${TAP} wrap-anywhere text-foreground/70 underline-offset-2 hover:text-accent hover:underline`}>{h.text}</ShellLink>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {depth === 'all' && words === '' && (headings.of(d.id)?.more ?? 0) > 0 && <p className="ps-3 text-muted-foreground">{t('specs.contents.index.moreHeadings', { count: headings.of(d.id)!.more })}</p>}
            </div>
          )
        })}
      </li>
    )
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs" word="requirement-page">
      <section aria-labelledby="index-heading" className="print-sheet flex min-w-0 flex-col gap-4" data-print-sheet="index" data-full-index-page="">
        <header className="flex min-w-0 flex-col gap-2">
          <nav aria-label={t('specs.contents.index.path')} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-muted-foreground print:hidden">
            <ShellLink href={projectPath(org.slug, project.key)} className="inline-flex items-center gap-1.5 font-medium hover:text-accent"><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.project.tabs.specs')}</ShellLink>
            {folder && <><span aria-hidden="true">/</span><ShellLink href={contentsPath(org.slug, project.key)} className="hover:text-accent">{t('specs.contents.index.title')}</ShellLink></>}
            {above.map((f) => <span key={f.id} className="contents"><span aria-hidden="true">/</span><ShellLink href={contentsPath(org.slug, project.key, f.id)} className="wrap-anywhere hover:text-accent"><span {...nameProps(f.name, 60)} /></ShellLink></span>)}
          </nav>
          <h2 id="index-heading" className="text-xl font-semibold tracking-tight wrap-anywhere">{folder ? `${contents!.partial ? '' : `${rows[0]?.number ?? ''} `}${folder.name}` : t('specs.contents.index.titleOf', { project: project.name })}</h2>
          {folder ? folder.description && <p className="max-w-3xl text-label-sm text-muted-foreground">{folder.description}</p> : <p className="max-w-3xl text-label-sm text-muted-foreground print:hidden">{t('specs.contents.index.intro')}</p>}
        </header>
        {(state.status === 'loading' || (rows.length > 0 && !isEmptyFolder && !isFilled)) && <SkeletonRows rows={8} label={t('specs.contents.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={() => void reload()} />}
        {isEmptyFolder && (
          <PlaceEmpty
            place="folder"
            ways={[
              mayCreate && { label: t('specs.help.empty.folder.write'), onPress: () => setWriting(true) },
              { label: t('specs.help.empty.folder.all'), href: contentsPath(org.slug, project.key) },
            ]}
            mayMake={mayCreate}
          />
        )}
        {contents && rows.length === 0 && <ProjectEmpty icon={ListTree}><p className="text-label-sm text-foreground/70">{t('specs.contents.index.empty')}</p></ProjectEmpty>}
        {rows.length > 0 && !isEmptyFolder && isFilled && (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
              <div className="min-w-[min(14rem,100%)] flex-1 [&_input]:h-9 [&_input]:rounded-md">
                <ListSearch aria-label={t('specs.contents.index.filter')} placeholder={t('specs.contents.index.filter')} value={text} maxLength={200} onChange={(event) => look(event.target.value)} data-index-filter="" />
              </div>
              <label className="flex min-w-0 items-center gap-2 text-label-sm">
                <span className="font-medium">{t('specs.contents.index.depth')}</span>
                <select value={depth} onChange={(event) => setShown((now) => ({ ...now, depth: event.target.value as IndexDepth }))} className={`${SPECS_SELECT} h-9 min-w-0`} data-index-depth="">
                  {DEPTHS.map((d) => <option key={d} value={d}>{t(DEPTH_KEYS[d])}</option>)}
                </select>
              </label>
              <SecondaryButton className="h-9 gap-2 px-2.5" onClick={() => window.print()} disabled={headings.left > 0} aria-disabled={headings.left > 0} data-index-print=""><Printer aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.index.print')}</SecondaryButton>
              {!contents!.partial && !seesLess(project) && <PartDownloadMenu downloads={downloads} folder={folder && rows[0] ? downloadFolder(rows[0]) : null} />}
            </div>
            <SpecsProblemNotice problem={downloads.problem} />
            <p role="status" className={(headings.left > 0 || isLong) && headings.error === null ? 'min-h-lh text-label-sm text-muted-foreground print:hidden' : 'sr-only'}>{headings.left > 0 && headings.error === null ? t('specs.contents.index.reading', { count: headings.left }) : ''}</p>
            <FoundSaid isFiltered={words !== ''} words={headings.left > 0 ? null : shown.length === 0 ? '' : t('specs.contents.index.found', { count: shown.length })} />
            {headings.error !== null && <SpecsProblemNotice problem={contentsProblem(headings.error)} onRetry={headings.retry} />}
            <ol className="flex min-w-0 flex-col gap-2 [--index-step:0.5rem] sm:[--index-step:1.5rem] rounded-xl border border-border bg-raised p-4 text-label shadow-lift-1 sm:p-6 print:border-0 print:p-0 print:shadow-none" data-index-rows={shown.length} data-index-reading={headings.left}>
              {listed.slice(0, drawn).map(line)}
            </ol>
            {words !== '' && shown.length === 0 && headings.left === 0 && <NothingFound words={text} onClear={() => look('')} />}
          </>
        )}
      </section>
      {writing && contents && folder && items && (
        <NewSpecDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          folders={contents.enabled && contents.mayEdit && projectAllows(project, 'document.edit') ? folderChoices(contents.tree.folders, items) : []}
          folderId={folder.id}
          isGuest={project.guest === true}
          onClose={() => setWriting(false)}
          onCreated={(spec) => {
            setWriting(false)
            leadOn(specPath(org.slug, project.key, spec.slug))
          }}
        />
      )}
    </ProjectFrame>
  )
}

const DEPTH_KEYS: Record<IndexDepth, string> = {
  parts: 'specs.contents.index.depths.parts',
  documents: 'specs.contents.index.depths.documents',
  main: 'specs.contents.index.depths.main',
  all: 'specs.contents.index.depths.all',
}

export default function IndexPage({ projectKey, folderId, client = platform }: { projectKey: string; folderId: string | null; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Index key={`${org.orgId}:${project.id}`} org={org} project={project} folderId={folderId} client={client} />} />
}
