/**
 * The deleted specs of a project, under its specs (SPC-01): each can be restored for 30 days by those who may delete one
 * (`spec.delete`: Admins and Owners), the only people who see the section. Nothing shows while there is none, or when
 * the list cannot be read: it is no reason to keep someone from the project's specs.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import type { DeletedSpec } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { formatDate } from '../../settings/format'
import { nameProps } from '../../shell/display'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { SPECS_CONFLICT_KEYS, specsProblem, type SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'
import { SPECS_PANEL } from './SpecsScreen'

export interface DeletedSpecsViewProps {
  items: readonly DeletedSpec[]
  /** The server has more than are read. */
  more: boolean
  restoringId: string | null
  problem: { id: string; problem: SpecsProblem } | null
  /** What the last restore did. */
  notice: string | null
  onRestore(spec: DeletedSpec): void
}

export function DeletedSpecsView({ items, more, restoringId, problem, notice, onRestore }: DeletedSpecsViewProps) {
  const { t, i18n } = useTranslation()
  if (items.length === 0 && !notice) return null
  return (
    <section aria-labelledby="deleted-specs-heading" className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-deleted-specs="">
      <div className="flex flex-col gap-1 p-4 sm:px-5">
        <h2 id="deleted-specs-heading" className="text-label-lg font-semibold">{t('specs.deletedSpecs.title')}</h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.deletedSpecs.description')}</p>
        <p role="status" className="text-label-sm">{notice}</p>
      </div>
      {items.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {items.map((spec) => (
            <li key={spec.id} className="flex flex-col gap-2 px-4 py-3 sm:px-5" data-deleted-spec={spec.slug}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="min-w-0 flex-1 basis-40 text-label font-medium [overflow-wrap:anywhere]" {...nameProps(spec.title, 200)} />
                <time dateTime={spec.purgeAfter} className="text-label-sm text-muted-foreground">
                  {t('specs.project.archived.deletesOn', { date: formatDate(spec.purgeAfter, i18n.language || 'en') ?? spec.purgeAfter })}
                </time>
                <SecondaryButton onClick={() => onRestore(spec)} disabled={restoringId !== null} aria-disabled={restoringId !== null} aria-label={t('specs.project.archived.restoreOf', { name: spec.title })} className="gap-2">
                  <RotateCcw aria-hidden="true" className="size-4 shrink-0" />
                  {t(restoringId === spec.id ? 'specs.project.archived.restoring' : 'specs.project.archived.restore')}
                </SecondaryButton>
              </div>
              <SpecsProblemNotice problem={problem?.id === spec.id ? problem.problem : null} />
            </li>
          ))}
        </ul>
      )}
      {more && <p className="border-t border-border px-4 py-3 text-label-sm text-muted-foreground sm:px-5">{t('specs.deletedSpecs.more', { count: items.length })}</p>}
    </section>
  )
}

/** `refreshKey` changes when the project does: the list is read again. */
export function DeletedSpecs({ client, orgId, projectId, refreshKey, onRestored }: { client: SpecsClient; orgId: string; projectId: string; refreshKey: number; onRestored(): void }) {
  const { t } = useTranslation()
  const [list, setList] = useState<{ items: readonly DeletedSpec[]; more: boolean }>({ items: [], more: false })
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const page = await client.call('specs.specs.listDeleted', { params: { orgId, projectId }, query: { limit: 100 } })
      if (mine === round.current) setList({ items: page.items, more: page.nextCursor !== null })
    } catch {
      // what is shown stays; the project's next change reads it again
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    void load()
  }, [load, refreshKey])

  async function restore(spec: DeletedSpec) {
    if (restoringId) return
    setRestoringId(spec.id)
    setProblem(null)
    setNotice(null)
    try {
      await client.call('specs.specs.restore', { params: { orgId, specId: spec.id } })
      setNotice(t('specs.deletedSpecs.restored', { title: spec.title }))
      onRestored()
    } catch (error) {
      const found = specsProblem(error)
      // `not_deleted`: restored meanwhile by someone else, which the new list shows
      if (found.key === SPECS_CONFLICT_KEYS.not_deleted) setNotice(t('specs.deletedSpecs.restored', { title: spec.title }))
      else setProblem({ id: spec.id, problem: found.field === 'name' ? { key: 'specs.deletedSpecs.nameTaken' } : found })
    } finally {
      setRestoringId(null)
      void load()
    }
  }

  return <DeletedSpecsView {...list} restoringId={restoringId} problem={problem} notice={notice} onRestore={(spec) => void restore(spec)} />
}
