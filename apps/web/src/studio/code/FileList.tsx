/** The files of the project beside the editor, grouped by kind. Where there is no room for a list, a choice above the text (STU-6). */
import { memo, useId, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, FileCode } from 'lucide-react'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, FOCUS_INSIDE } from '../changes/parts'
import { keptPlace, useKeepPlace } from '../kept-place'
import type { FileGroup, FileGroupName, FileMark } from './file-groups'

export interface FileListProps {
  groups: readonly FileGroup[]
  /** How many things there are to repair in a file. */
  toRepair: ReadonlyMap<string, number>
  toDecide: ReadonlyMap<string, unknown>
  open: string | null
  hrefOf(path: string): string
  onOpen(path: string): void
}

const MARK: Readonly<Record<FileMark, { sign: string; color: string }>> = { new: { sign: '+', color: 'text-success' }, changed: { sign: '•', color: 'text-info' }, deleted: { sign: '−', color: 'text-destructive' } }

export const FileList = memo(function FileList({ groups, toRepair, toDecide, open, hrefOf, onOpen }: FileListProps) {
  const { t } = useTranslation()
  /** Groups that the person opened or closed. Until then, the one with the open file is open, and so is a short list. */
  const [chosen, setChosen] = useState<ReadonlyMap<FileGroupName, boolean>>(() => new Map((keptPlace('code.groups') ?? []) as [FileGroupName, boolean][]))
  useKeepPlace('code.groups', [...chosen])
  const isShort = groups.reduce((sum, { files }) => sum + files.length, 0) <= 40
  const click = (event: MouseEvent, path: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpen(path)
  }
  return (
    <nav aria-label={t('studio.code.files')} className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pe-1" data-code-files="" data-keeps-place="files">
      {groups.map(({ name, files }) => {
        const isOpen = chosen.get(name) ?? (isShort || files.some(({ path }) => path === open))
        return (
          <section key={name} data-file-group={name} className="shrink-0 border-b border-border pb-1 last:border-0">
            <h3>
              <button type="button" aria-expanded={isOpen} onClick={() => setChosen((all) => new Map(all).set(name, !isOpen))} className={`flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-start text-label-sm font-semibold hover:bg-fill-hover ${FOCUS_INSIDE}`}>
                <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
                <span className="min-w-0 flex-1 truncate">{t(`studio.code.kinds.${name}`)}</span>
                <span className="min-w-5 rounded-full border border-border bg-raised px-1.5 text-center text-caption font-medium text-secondary tabular-nums">{formatNumber(files.length)}</span>
              </button>
            </h3>
            {isOpen && (
              <ul role="list" className="flex flex-col">
                {files.map(({ path, name: title, mark }) => (
                  <li key={path}>
                    <ShellLink
                      href={hrefOf(path)} onClick={(event) => click(event, path)} aria-current={path === open ? 'true' : undefined} title={path} data-code-file={path} data-mark={mark ?? undefined}
                      className={`flex min-h-8 min-w-0 items-center gap-2 rounded-md py-1.5 ps-5 pe-2 text-label-sm ${FOCUS_INSIDE} ${path === open ? 'bg-accent-tint text-accent font-semibold' : 'hover:bg-fill-hover'}`}
                    >
                      <FileCode aria-hidden="true" className={`size-3.5 shrink-0 ${path === open ? 'text-accent' : 'text-secondary'}`} />
                      <span dir="auto" className={`min-w-0 flex-1 truncate ${mark === 'deleted' ? 'line-through' : ''}`}>{title}</span>
                      {toRepair.has(path) && <><span aria-hidden="true" className="text-caption font-semibold tabular-nums text-destructive" data-to-repair={toRepair.get(path)}>{formatNumber(toRepair.get(path)!)}</span><span className="sr-only">{t('studio.code.findings.errors', { count: toRepair.get(path)! })}</span></>}
                      {toDecide.has(path) && <><span aria-hidden="true" className="font-semibold text-info" data-decide-mark="">?</span><span className="sr-only">{t('studio.code.decide.mark')}</span></>}
                      {mark && <><span aria-hidden="true" className={`font-semibold ${MARK[mark].color}`}>{MARK[mark].sign}</span><span className="sr-only">{t(`studio.code.mark.${mark}`)}</span></>}
                    </ShellLink>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </nav>
  )
})

export function FileChoice({ groups, toRepair, toDecide, open, onOpen }: Omit<FileListProps, 'hrefOf'>) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{t('studio.code.file')}</label>
      <select id={id} value={open ?? ''} onChange={(event) => onOpen(event.target.value)} className={`h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-file="">
        {open !== null && !groups.some(({ files }) => files.some(({ path }) => path === open)) && <option value={open}>{open}</option>}
        {groups.map(({ name, files }) => (
          <optgroup key={name} label={t(`studio.code.kinds.${name}`)}>
            {files.map(({ path, name: title, mark }) => {
              const notes = [...(mark ? [t(`studio.code.mark.${mark}`)] : []), ...(toDecide.has(path) ? [t('studio.code.decide.mark')] : []), ...(toRepair.has(path) ? [t('studio.code.findings.errors', { count: toRepair.get(path)! })] : [])]
              return <option key={path} value={path}>{notes.length > 0 ? t('studio.code.markedFile', { name: title, mark: notes.join(', ') }) : title}</option>
            })}
          </optgroup>
        ))}
      </select>
    </div>
  )
}
