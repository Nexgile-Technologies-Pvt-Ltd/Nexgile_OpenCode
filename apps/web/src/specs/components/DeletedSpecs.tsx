/**
 * The deleted specs and documents of a project, under its specs (SPC-01): each can be restored for 30 days by those who may delete one
 * (`spec.delete`: Admins and Owners), the only people who see the section. A document is a feature, a product, steering or system design
 * document, a skill, or an API contract of a spec. Nothing shows while there is none, or when the lists cannot be read: it is no reason to keep someone from the
 * project's specs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import type { DeletedDocument, DeletedSpec, RestoredDocument } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatDate } from '../../settings/format'
import { nameProps } from '../../shell/display'
import { codeOf, detailNumber, detailString } from '../../shell/errors'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PROJECT_DOC_KIND_KEYS } from '../product-docs/project-doc'
import { SPECS_CONFLICT_KEYS, specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'
import { SPECS_PANEL } from './SpecsScreen'

export type DeletedThing = ({ of: 'spec' } & DeletedSpec) | ({ of: 'document' } & DeletedDocument)

export interface DeletedSpecsViewProps {
  items: readonly DeletedThing[]
  /** The server has more than are read. */
  more: boolean
  restoringId: string | null
  problem: { id: string; problem: SpecsProblem } | null
  /** What the last restore did. */
  notice: string | null
  onRestore(thing: DeletedThing): void
}

export function DeletedSpecsView({ items, more, restoringId, problem, notice, onRestore }: DeletedSpecsViewProps) {
  const { t, i18n } = useTranslation()
  if (items.length === 0 && !notice) return null
  return (
    <section aria-labelledby="deleted-specs-heading" className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-deleted-specs="">
      <div className="flex flex-col gap-1 p-4 sm:px-5">
        <h2 id="deleted-specs-heading" className="text-label-lg font-semibold">{t('specs.deletedSpecs.title')}</h2>
        <p className="text-label-sm text-muted-foreground">{t(items.length > 0 && items.every((item) => item.staysStored) ? 'specs.deletedSpecs.descriptionSigned' : 'specs.deletedSpecs.description')}</p>
        <p role="status" data-press-result="" className="text-label-sm">{notice}</p>
      </div>
      {items.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {items.map((thing) => (
            <li key={thing.id} className="flex flex-col gap-2 px-4 py-3 sm:px-5" {...(thing.of === 'spec' ? { 'data-deleted-spec': thing.slug } : { 'data-deleted-document': thing.name })}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="flex min-w-0 flex-1 basis-40 flex-col">
                  <span className="text-label font-medium [overflow-wrap:anywhere]" {...nameProps(thing.title, 200)} />
                  <span className="text-label-sm text-muted-foreground">{thing.of === 'spec' ? t('specs.deletedSpecs.spec') : thing.kind === 'contract' ? t('specs.deletedSpecs.contract', { spec: thing.specTitle }) : t(PROJECT_DOC_KIND_KEYS[thing.kind])}</span>
                  {thing.staysStored && <span className="text-label-sm text-muted-foreground">{t('specs.deletedSpecs.staysStored')}</span>}
                </span>
                <time dateTime={thing.purgeAfter} className="text-label-sm text-muted-foreground">
                  {t(thing.staysStored ? 'specs.project.archived.restoreUntil' : 'specs.project.archived.deletesOn', { date: formatDate(thing.purgeAfter, i18n.language || 'en') ?? thing.purgeAfter })}
                </time>
                <SecondaryButton onClick={() => onRestore(thing)} disabled={restoringId !== null} aria-disabled={restoringId !== null} aria-label={t('specs.project.archived.restoreOf', { name: thing.title })} className="gap-2">
                  <RotateCcw aria-hidden="true" className="size-4 shrink-0" />
                  {t(restoringId === thing.id ? 'specs.project.archived.restoring' : 'specs.project.archived.restore')}
                </SecondaryButton>
              </div>
              <SpecsProblemNotice problem={problem?.id === thing.id ? problem.problem : null} />
            </li>
          ))}
        </ul>
      )}
      {more && <p className="border-t border-border px-4 py-3 text-label-sm text-muted-foreground sm:px-5">{t('specs.deletedSpecs.more', { count: items.length })}</p>}
    </section>
  )
}

/** What keeps a deleted spec or document from coming back, said about it: the general words are about a new one. */
export function restoreProblem(thing: DeletedThing, error: unknown, found: SpecsProblem = specsProblem(error)): SpecsProblem {
  if (thing.of === 'spec' || thing.kind !== 'contract') return found.field === 'name' ? { key: 'specs.deletedSpecs.nameTaken' } : found
  const code = codeOf(error)
  if (code === 'name_taken') return { key: 'specs.deletedSpecs.contractNameTaken' }
  if (code === 'document_locked') return { key: 'specs.deletedSpecs.contractLocked' }
  if (code === 'limit_reached' && detailString(error, 'limit') === 'contracts_per_spec') return { key: 'specs.contracts.errors.tooMany', values: { max: detailNumber(error, 'max') ?? 0 } }
  return found
}

/** `refreshKey` changes when the project does: the list is read again. */
export function DeletedSpecs({ client, orgId, projectId, refreshKey, onRestored }: { client: SpecsClient; orgId: string; projectId: string; refreshKey: number; onRestored(): void }) {
  const { t } = useTranslation()
  const [list, setList] = useState<{ items: readonly DeletedThing[]; more: boolean }>({ items: [], more: false })
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const of = { params: { orgId, projectId }, query: { limit: 100 } }
      const [specs, documents] = await Promise.all([client.call('specs.specs.listDeleted', of), client.call('specs.projectDocs.listDeleted', of)])
      if (mine !== round.current) return
      const items = [...specs.items.map((s) => ({ of: 'spec' as const, ...s })), ...documents.items.map((d) => ({ of: 'document' as const, ...d }))]
      setList({ items: items.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1)), more: specs.nextCursor !== null || documents.nextCursor !== null })
    } catch {
      // what is shown stays; the project's next change reads it again
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  async function restore(thing: DeletedThing) {
    if (restoringId) return
    setRestoringId(thing.id)
    setProblem(null)
    setNotice(null)
    try {
      let answer: Pick<RestoredDocument, 'subFeatures' | 'withDesign'> = { subFeatures: 0 }
      if (thing.of === 'spec') await client.call('specs.specs.restore', { params: { orgId, specId: thing.id } })
      else answer = await client.call('specs.projectDocs.restore', { params: { orgId, projectId, documentId: thing.id } })
      const { subFeatures: count, withDesign } = answer
      setNotice(`${count > 0 ? t('specs.deletedSpecs.restoredWithFeatures', { title: thing.title, count }) : t('specs.deletedSpecs.restored', { title: thing.title })}${withDesign ? ` ${t('specs.deletedSpecs.withDesign')}` : ''}`)
      onRestored()
    } catch (error) {
      const found = specsProblem(error)
      // `not_deleted`: restored meanwhile by someone else, which the new list shows
      if (found.key === SPECS_CONFLICT_KEYS.not_deleted) setNotice(t('specs.deletedSpecs.restored', { title: thing.title }))
      // the page was open when its last day ended: the new list has no row that could say so
      else if (found.gone) setNotice(t('specs.project.archived.gone', { name: thing.title }))
      else setProblem({ id: thing.id, problem: restoreProblem(thing, error, found) })
    } finally {
      setRestoringId(null)
      void load()
    }
  }

  return <DeletedSpecsView {...list} restoringId={restoringId} problem={problem} notice={notice} onRestore={(thing) => void restore(thing)} />
}
