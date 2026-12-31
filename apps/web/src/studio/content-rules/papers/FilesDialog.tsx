/** Files for one point: new ones from the computer, or those that are here already (GRD-3). One file can show many points. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_RULE_PAPERS_LIMITS as L, type StudioRulePaper } from '@nexgile/platform-client'
import { formatBytes } from '../../../format'
import { TextField } from '../../../pages/page-parts'
import { startOf } from '../../../short-text'
import { LABEL } from '../../release/parts'
import { isFound } from '../laws'
import { ChangeDialog } from '../parts'
import type { Line } from './model'
import type { Steps } from './PapersPage'
import { papersProblem } from './words'

/** Lines of a list in a dialog. Whoever has more looks for a name. */
export const SHOWN = 100

interface Chosen { files: File[]; taken: StudioRulePaper[] }

export function FilesDialog({ line: { id, key, title }, client, orgId, set, papers, onChanged, onMoved, onClose }: Steps & { line: Line; onClose(): void }) {
  const { t } = useTranslation()
  const name = useId()
  const [files, setFiles] = useState<File[]>([])
  const [taken, setTaken] = useState<ReadonlySet<string>>(() => new Set(papers.files.filter(({ points }) => points.includes(key)).map((file) => file.id)))
  const [typed, setTyped] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const found = papers.files.filter((file) => isFound(typed, [file.name]))
  const params = { orgId, set }
  const turn = (file: string) => setTaken((was) => { const next = new Set(was); if (!next.delete(file)) next.add(file); return next })
  return (
    <ChangeDialog<Chosen>
      name="papers-files" title={t('studio.contentRules.papers.filesTitle', { point: id })} about={<p>{title}</p>} press={t('common.save')} problemOf={papersProblem} onClose={onClose}
      change={() => {
        const large = files.find(({ size }) => size > L.fileBytes)
        const empty = files.find(({ size }) => size === 0)
        setWrong(large ? t('studio.contentRules.papers.tooLarge', { name: large.name, size: formatBytes(L.fileBytes) }) : empty ? t('studio.contentRules.papers.emptyFile', { name: empty.name }) : null)
        return large || empty ? null : { files, taken: papers.files.filter((file) => file.points.includes(key) !== taken.has(file.id)) }
      }}
      save={async ({ files: added, taken: turned }) => {
        try {
          for (const file of turned) {
            const points = taken.has(file.id) ? [...file.points, key] : file.points.filter((one) => one !== key)
            await client.call('studio.rulePapers.setPoints', { params: { ...params, fileId: file.id }, body: { points, seen: file.revision } })
          }
          // one after the other: what has arrived stays when a later one is refused
          for (const file of added) {
            const bytes = new Uint8Array(await file.arrayBuffer())
            await client.call('studio.rulePapers.addFile', { params, query: { name: startOf(file.name.trim(), L.name).toWellFormed(), point: key } }, { rawBody: { contentType: 'application/octet-stream', bytes } })
            setFiles((was) => was.filter((one) => one !== file))
          }
        } catch (error) {
          onMoved()
          throw error
        }
        onChanged(added.length === 0 ? null : t('studio.contentRules.papers.addedAll', { count: added.length, name: added[0]!.name, point: id }))
      }}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${name}-new`} className={LABEL}>{t('studio.contentRules.papers.new')}</label>
        <p id={`${name}-hint`} className="text-label-sm text-secondary">{t('studio.contentRules.papers.newHint', { size: formatBytes(L.fileBytes) })}</p>
        <input
          id={`${name}-new`} type="file" multiple aria-describedby={`${name}-hint${wrong ? ` ${name}-wrong` : ''}`} aria-invalid={wrong ? true : undefined} data-papers-new=""
          onChange={(event) => { setFiles([...(event.target.files ?? [])]); setWrong(null) }}
          className="min-w-0 max-w-full rounded-md text-label-sm outline-none file:me-3 file:min-h-8 file:rounded-md file:border file:border-border file:bg-raised file:px-3 file:font-medium focus-visible:ring-2 focus-visible:ring-accent max-md:file:min-h-11"
        />
        {wrong && <p id={`${name}-wrong`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{wrong}</p>}
      </div>
      {papers.files.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.papers.here')}</legend>
          {papers.files.length > 8 && <TextField id={`${name}-find`} type="search" label={t('studio.contentRules.papers.findFile')} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />}
          <ul role="list" className="flex max-h-64 min-w-0 flex-col overflow-y-auto">
            {found.slice(0, SHOWN).map((file) => (
              <li key={file.id} className="min-w-0">
                <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-inset has-focus-visible:ring-accent max-md:min-h-11">
                  <input type="checkbox" checked={taken.has(file.id)} onChange={() => turn(file.id)} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-papers-take={file.id} />
                  <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{file.name}</span><span className="shrink-0 text-secondary tabular-nums">{formatBytes(file.bytes)}</span>
                </label>
              </li>
            ))}
          </ul>
          {found.length === 0 && <p className="text-label-sm">{t('studio.contentRules.papers.nothingFound')}</p>}
          {found.length > SHOWN && <p className="text-label-sm text-secondary">{t('studio.contentRules.papers.moreFiles', { number: found.length - SHOWN })}</p>}
        </fieldset>
      )}
    </ChangeDialog>
  )
}
