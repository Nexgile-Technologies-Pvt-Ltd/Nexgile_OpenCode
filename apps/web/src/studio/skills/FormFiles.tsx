/** The files beside the text of a skill, in its form (LIB-2): chosen or dropped, given another name, written here when they are a text, or taken out. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CodeXml, FileText, Plus, X } from 'lucide-react'
import { isNoText, wordsOf } from '@nexgile/agent-spec/files'
import { isProgram } from '@nexgile/agent-spec/schema'
import { STUDIO_PROJECT_LIMITS, STUDIO_SKILL_LIMITS as L } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { PickFile } from '../as-file/PickFile'
import { FOCUS, SaidHere } from '../changes/parts'
import { FIELD, LABEL, useStep } from '../release/parts'
import { Refused } from './parts'
import { isTextByName, newFile, nextKey, pathFault, placeFor, type FormFile } from './skill-form'
import { skillProblem } from './skill-words'

export interface FormFilesProps {
  files: readonly FormFile[]
  onChange(next: FormFile[]): void
  /** A file as it is in the version that is changed. */
  contentOf(path: string): Promise<string>
  /** Somebody pressed the button, so what is wrong with a name is said. */
  isAsked: boolean
  disabled: boolean
}

function One({ file, files, onChange, onOut, contentOf, isAsked, disabled }: Omit<FormFilesProps, 'files' | 'onChange'> & { file: FormFile; files: readonly FormFile[]; onChange(next: FormFile): void; onOut(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { path, content, sizeBytes, was } = file
  const [isTouched, setTouched] = useState(false)
  // A new text is written at once
  const [isOpen, setOpen] = useState(content === '')
  const [startedAsNoText] = useState(content !== undefined && isNoText(content))
  const [noText, setNoText] = useState(false)
  const { busy, error, run } = useStep(undefined, skillProblem)
  const Icon = isProgram(path.trim()) ? CodeXml : FileText
  const fault = isAsked || isTouched ? pathFault(files, file) : null
  const words = fault === null ? null : fault.is === 'empty' ? t('studio.skills.form.pathMissing') : fault.is === 'twice' ? t('studio.skills.form.pathTwice') : fault.message
  const write = () => void run('read', async () => {
    if (isOpen) return setOpen(false)
    const now = content ?? await contentOf(was!)
    if (isNoText(now)) return setNoText(true)
    if (content === undefined) onChange({ ...file, content: now })
    setOpen(true)
  })
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3" data-form-file={path} data-form-new={was === null || undefined}>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <Icon aria-hidden="true" className="mt-2 size-4 shrink-0 text-secondary" />
        <div className="min-w-0 flex-1 basis-56">
          <input
            type="text" dir="ltr" value={path} maxLength={L.path} disabled={disabled} spellCheck={false} autoComplete="off" aria-label={t('studio.skills.form.path')} aria-invalid={words !== null || undefined} aria-describedby={words !== null ? `${id}-wrong` : undefined}
            onChange={({ target }) => onChange({ ...file, path: target.value })} onBlur={() => setTouched(true)} className={`${FIELD} h-9 w-full font-mono text-label-sm`} data-form-path=""
          />
          {words !== null && <p id={`${id}-wrong`} dir="auto" className="mt-1 text-label-sm text-destructive wrap-anywhere">{words}</p>}
        </div>
        <span className="mt-2 shrink-0 text-label-sm text-secondary tabular-nums">{formatBytes(sizeBytes)}</span>
        {isTextByName(was ?? path) && !startedAsNoText && <SecondaryButton onClick={write} disabled={disabled || busy !== null} aria-expanded={isOpen} aria-label={t(isOpen ? 'studio.skills.form.closeOf' : 'studio.skills.form.writeOf', { file: path })} data-form-write="">{t(isOpen ? 'common.close' : 'studio.skills.form.write')}</SecondaryButton>}
        <button type="button" onClick={onOut} disabled={disabled} aria-label={t('studio.skills.form.outOf', { file: path })} className={`grid size-9 shrink-0 place-items-center rounded-lg hover:bg-fill-hover ${FOCUS}`} data-form-out=""><X aria-hidden="true" className="size-4" /></button>
      </div>
      {error !== null && <Refused error={error} />}
      <SaidHere>{noText && <p className="text-label-sm text-secondary" data-form-no-text="">{t('studio.skills.form.noText')}</p>}</SaidHere>
      {isOpen && content !== undefined && (
        <textarea
          rows={10} dir="auto" value={content} disabled={disabled} spellCheck={!isProgram(path)} aria-label={t('studio.skills.form.textOf', { file: path })} onChange={({ target }) => onChange({ ...file, content: target.value, sizeBytes: new Blob([target.value]).size })}
          className={`${FIELD} w-full resize-y py-2 font-mono text-label-sm`} data-form-text=""
        />
      )}
    </li>
  )
}

export function FormFiles({ files, onChange, contentOf, isAsked, disabled }: FormFilesProps) {
  const { t } = useTranslation()
  const [wrong, setWrong] = useState<ReactNode>(null)
  const add = async (chosen: readonly File[]) => {
    const [large, fine] = [chosen.filter(({ size }) => size > STUDIO_PROJECT_LIMITS.fileBytes), chosen.filter(({ size }) => size <= STUDIO_PROJECT_LIMITS.fileBytes)]
    setWrong(large.length > 0 ? t('studio.file.tooLarge', { file: large.map(({ name }) => name).join(', '), size: formatBytes(STUDIO_PROJECT_LIMITS.fileBytes) }) : null)
    const next = [...files]
    for (const file of fine) {
      try {
        const content = wordsOf(new Uint8Array(await file.arrayBuffer()))
        const path = placeFor(file.name)
        // The same file once more takes the place of the one that is there
        const there = next.findIndex((one) => one.path === path)
        if (there >= 0) next[there] = { ...newFile(next, path, content), was: next[there]!.was }
        else next.push(newFile(next, path, content))
      } catch {
        setWrong(t('studio.asFile.failed.unreadable'))
      }
    }
    onChange(next)
  }
  const isFull = files.length >= L.files - 1
  return (
    <div className="flex min-w-0 flex-col gap-3" data-form-files={files.length}>
      <div>
        <p className={LABEL}>{t('studio.skills.form.files')}</p>
        <p className="text-label-sm text-secondary">{t('studio.skills.form.filesHint')}</p>
      </div>
      {files.length > 0 && (
        <ul role="list" aria-label={t('studio.skills.form.files')} className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border px-3">
          {files.map((file) => <One key={file.key} file={file} files={files} contentOf={contentOf} isAsked={isAsked} disabled={disabled} onChange={(next) => onChange(files.map((one) => (one.key === file.key ? next : one)))} onOut={() => onChange(files.filter((one) => one.key !== file.key))} />)}
        </ul>
      )}
      <PickFile isMany hint={t('studio.skills.form.addHint', { size: formatBytes(STUDIO_PROJECT_LIMITS.fileBytes) })} disabled={disabled || isFull} onFiles={(chosen) => void add(chosen)}>{t('studio.skills.form.add')}</PickFile>
      <SecondaryButton onClick={() => onChange([...files, { key: nextKey(files), path: '', was: null, content: '', sizeBytes: 0 }])} disabled={disabled || isFull} className="gap-1.5 self-start" data-form-new-text=""><Plus aria-hidden="true" className="size-4" />{t('studio.skills.form.addText')}</SecondaryButton>
      {isFull && <p className="text-label-sm">{t('studio.skills.form.full', { max: formatNumber(L.files - 1) })}</p>}
      <p role="alert" className="text-label-sm text-destructive empty:hidden">{wrong}</p>
    </div>
  )
}
