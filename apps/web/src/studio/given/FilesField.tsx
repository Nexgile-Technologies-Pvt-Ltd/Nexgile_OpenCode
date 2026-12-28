/**
 * A field that takes a file, or several (FIL-1): one that a test of the project has, a document of the package, one that somebody writes here, or
 * one from the computer, which Studio keeps for the tries of the project. In a test of the package only the made-up ones fit.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, LoaderCircle, PenLine, Plus, Upload, X } from 'lucide-react'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { STUDIO_TRY_FILE_LIMITS } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatBytes, formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FOCUS } from '../changes/parts'
import { TextInput } from '../form/inputs'
import { FIELD, LABEL } from '../tests/parts'
import { tryFileWords } from './errors'
import { fitting, isMadeUp, LONGEST_NAME, LONGEST_TEXT, newName, problemOf, type FileProblem, type GivenFile, type Takes } from './given'
import { useKeptFiles, type FileDesk } from './kept-files'
import { problemWords, takesWords } from './words'

export interface FilesFieldProps {
  desk: FileDesk
  /** Its name in the form, `customer.letter`: what a new file is called after. */
  field: string
  /** What a person calls it. */
  title: string
  takes: Takes
  value: readonly GivenFile[]
  onChange(next: readonly GivenFile[]): void
  disabled: boolean
  /** The ids of what is said about the field. */
  describedBy?: string
  isWrong?: boolean
}

const SMALL = `grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 ${FOCUS}`
const CHIP = 'shrink-0 rounded-full border border-border px-2 text-label-sm text-secondary'

export function FilesField({ desk: { kept, ofProject }, field, title, takes, value, onChange, disabled, describedBy, isWrong }: FilesFieldProps) {
  const { t } = useTranslation()
  const owner = useId()
  const box = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { files, error, sent } = useKeptFiles(kept)
  const own = sent.filter((one) => one.owner === owner)
  const [open, setOpen] = useState<number | null>(null)
  const [note, setNote] = useState<FileProblem | null>(null)
  // a file is on its way for seconds: it goes to what stands in the field then
  const now = useRef({ value, onChange })
  useEffect(() => { now.current = { value, onChange } })
  useEffect(() => () => kept?.leave(owner), [kept, owner])

  const made = useMemo(() => fitting(ofProject(), takes), [ofProject, takes])
  const handedIn = (files ?? []).filter((one) => problemOf({ name: one.name, file: one.id }, takes, files) === null && !value.some((given) => 'file' in given && given.file === one.id))
  const isMany = takes.most > 1
  const free = takes.most - value.length - own.filter((one) => one.error === null).length
  const focusOn = (what: string) => focusSoon(() => box.current?.querySelector<HTMLElement>(what) ?? null)

  const add = (one: GivenFile, isNew = false) => {
    onChange([...value, one])
    setNote(null)
    if (isNew) setOpen(value.length)
    focusOn(isNew ? `[data-given="${value.length}"] textarea` : `[data-given="${value.length}"] button`)
  }
  const change = (index: number, one: GivenFile) => onChange(value.map((other, at) => (at === index ? one : other)))
  const remove = (index: number) => {
    onChange(value.filter((_, at) => at !== index))
    setOpen(null)
    focusOn('[data-give] :is(select, button)')
  }
  const choose = (text: string) => {
    const id = text.slice(text.indexOf(':') + 1)
    const project = text.startsWith('project:') ? made.find(({ key }) => key === id) : undefined
    const one = text.startsWith('kept:') ? files?.find((file) => file.id === id) : undefined
    if (project) add(project.file)
    else if (one) add({ name: one.name, file: one.id })
  }
  const send = (chosen: readonly File[]) => {
    setNote(null)
    for (const file of chosen.slice(0, free)) {
      const problem = problemOf({ name: file.name, file: 'new' }, takes, null) ?? (file.size > takes.maxBytes ? { why: 'too_large' as const, name: file.name, takes, bytes: file.size } : null)
      if (problem) {
        setNote(problem)
        continue
      }
      kept!.send(owner, file, ({ id, name }) => {
        // two can arrive before the page is drawn again
        const { value: given, onChange: give } = now.current
        now.current = { value: [...given, { name, file: id }], onChange: give }
        give(now.current.value)
      })
    }
  }

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2" data-files-field={field} data-wrong={isWrong ? '' : undefined}>
      <p className="text-label-sm text-secondary wrap-anywhere" id={`${owner}-takes`}>{takesWords(t, takes)}</p>
      {(value.length > 0 || own.length > 0) && (
        <ul role="list" className="flex min-w-0 flex-col gap-1.5" aria-label={t('studio.files.chosen', { title })}>
          {value.map((one, index) => {
            const problem = problemOf(one, takes, files)
            return (
              <li key={index} className="min-w-0 rounded-md border border-border bg-raised px-2 py-1" data-given={index} data-given-kind={isMadeUp(one) ? 'made-up' : 'file' in one ? 'kept' : 'earlier'}>
                <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <FileText aria-hidden="true" className="size-4 shrink-0 text-secondary" />
                  <span dir="auto" className="min-w-0 flex-1 basis-32 font-medium wrap-anywhere">{one.name}</span>
                  <About one={one} bytes={'file' in one ? files?.find(({ id }) => id === one.file)?.bytes : undefined} />
                  {isMadeUp(one) && !disabled && (
                    <button type="button" aria-expanded={open === index} aria-label={t('studio.files.change', { name: one.name })} title={t('studio.files.change', { name: one.name })} onClick={() => setOpen(open === index ? null : index)} className={SMALL} data-change-file=""><PenLine aria-hidden="true" className="size-3.5" /></button>
                  )}
                  {!disabled && <button type="button" aria-label={t('studio.files.remove', { name: one.name })} title={t('studio.files.remove', { name: one.name })} onClick={() => remove(index)} className={SMALL} data-remove-file=""><X aria-hidden="true" className="size-3.5" /></button>}
                </div>
                {isMadeUp(one) && open === index && !disabled && <MadeUp one={one} onChange={(next) => change(index, next)} />}
                {isMadeUp(one) && one.text === undefined && open !== index && !problem && <p className="text-label-sm text-secondary" data-no-text="">{t('studio.files.noText')}</p>}
                {problem && <p dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-file-problem={'why' in problem ? problem.why : 'text'}>{problemWords(t, problem)}</p>}
              </li>
            )
          })}
          {own.map(({ key, name, error: failed }) => (
            <li key={key} className="flex min-h-9 min-w-0 flex-wrap items-center gap-x-2 rounded-md border border-border bg-raised px-2 py-1" data-sent-file={failed === null ? 'on-its-way' : 'failed'}>
              {failed === null ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin text-secondary motion-reduce:animate-none" /> : <FileText aria-hidden="true" className="size-4 shrink-0 text-destructive" />}
              <span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{failed === null ? t('studio.files.onItsWay', { name }) : <><span className="font-medium">{name}</span>: <span className="text-destructive">{tryFileWords(t, failed)}</span></>}</span>
              <button type="button" aria-label={t('studio.files.remove', { name })} title={t('studio.files.remove', { name })} onClick={() => { kept!.drop(key); focusOn('[data-give] :is(select, button)') }} className={SMALL}><X aria-hidden="true" className="size-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
      {free > 0 && !disabled && (
        <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label={t('studio.files.give', { title })} aria-describedby={[`${owner}-takes`, describedBy].filter(Boolean).join(' ')} data-give="">
          {made.length + handedIn.length > 0 && (
            <select value="" aria-label={t('studio.files.fromProject', { title })} aria-invalid={isWrong || undefined} onChange={({ target }) => choose(target.value)} className={`${FIELD} h-9 max-w-full truncate`} data-from-project={made.length + handedIn.length}>
              <option value="">{t('studio.files.choose')}</option>
              {(['tests', 'documents'] as const).map((from) => made.some((one) => one.from === from) && (
                <optgroup key={from} label={t(from === 'tests' ? 'studio.files.ofTests' : 'studio.files.ofDocuments')}>
                  {made.filter((one) => one.from === from).map(({ key, title: of, file }) => <option key={key} value={`project:${key}`}>{t('studio.files.one', { name: file.name, of })}</option>)}
                </optgroup>
              ))}
              {handedIn.length > 0 && (
                <optgroup label={t('studio.files.handedIn')}>
                  {handedIn.map(({ id, name, bytes, addedAt }) => <option key={id} value={`kept:${id}`}>{t('studio.files.keptOne', { name, size: formatBytes(bytes), date: formatDate(addedAt) })}</option>)}
                </optgroup>
              )}
            </select>
          )}
          <SecondaryButton onClick={() => add({ name: newName(field, takes) }, true)} className="gap-1.5" data-write-file=""><Plus aria-hidden="true" className="size-4" />{t('studio.files.write')}</SecondaryButton>
          {kept && (
            <>
              <SecondaryButton onClick={() => picker.current?.click()} className="gap-1.5" data-send-file=""><Upload aria-hidden="true" className="size-4" />{t('studio.files.fromComputer')}</SecondaryButton>
              <input
                ref={picker} type="file" multiple={isMany} accept={takes.types?.join(',')} hidden tabIndex={-1} data-pick-file=""
                onChange={({ target }) => {
                  const chosen = [...(target.files ?? [])]
                  // the same file can be chosen again
                  target.value = ''
                  send(chosen)
                }}
              />
            </>
          )}
        </div>
      )}
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden" data-file-note="">{note ? problemWords(t, note) : error !== null && kept ? t('studio.files.listFailed') : ''}</p>
      {kept && free > 0 && !disabled && <p className="text-label-sm text-secondary">{t('studio.files.noRealPerson', { count: STUDIO_TRY_FILE_LIMITS.days })}</p>}
    </div>
  )
}

function About({ one, bytes }: { one: GivenFile; bytes: number | undefined }) {
  const { t } = useTranslation()
  if (isMadeUp(one)) return <span className={CHIP} data-made-up="">{t('studio.files.madeUp')}</span>
  return <span className={CHIP}>{'number' in one ? t('studio.files.earlier') : bytes === undefined ? t('studio.files.ofComputer') : t('studio.files.ofComputerSize', { size: formatBytes(bytes) })}</span>
}

/** The name and the text of a made-up file. An empty text is none: then it is like a photo. */
function MadeUp({ one: { name, text }, onChange }: { one: Extract<GivenFile, { text?: string }>; onChange(next: GivenFile): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5 pb-1.5" data-made-up-file="">
      <label htmlFor={`${id}-name`} className={LABEL}>{t('studio.files.name')}</label>
      <TextInput id={`${id}-name`} form="line" value={name} most={LONGEST_NAME} describedBy={`${id}-about`} onCommit={(next) => (next === '' ? false : onChange({ name: next, ...(text !== undefined && { text }) }))} />
      <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.files.nameAbout')}</p>
      <label htmlFor={`${id}-text`} className={LABEL}>{t('studio.files.text')}</label>
      <TextInput id={`${id}-text`} form="lines" value={text ?? ''} most={LONGEST_TEXT} onCommit={(next) => onChange({ name, ...(next.trim() !== '' && { text: next }) })} />
      {mediaTypeOf(name).startsWith('image/') && <p className="text-label-sm text-secondary">{t('studio.files.noText')}</p>}
    </div>
  )
}
