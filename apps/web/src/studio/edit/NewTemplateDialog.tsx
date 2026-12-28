/**
 * A new template (FIL-4): a file that somebody has made in Word, Excel or PowerPoint, or a first one with a place for each value that the step or the agent
 * has. The name comes from the file or from the step, and the ending says what kind it is.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import type { Command } from '@nexgile/agent-spec/edit'
import { type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import type { Json, StepPath } from '@nexgile/agent-spec/schema'
import { starterAt, TEMPLATE_KINDS, type TemplateKind } from '@nexgile/agent-spec/template-places'
import { whyNoNewFile } from '@nexgile/agent-spec/starters'
import { STUDIO_PROJECT_LIMITS as L } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { idsOf, templateName } from './new-things'
import { partWord } from './things'

/** The step or the entry of an agent that takes the template, and what a person knows it by. */
export interface TemplateFor {
  file: string
  path: StepPath
  title: string
  /** The change that sets a field of it. */
  set(field: string, value: Json): Command
}

export interface NewTemplateDialogProps {
  files: PackageFiles
  systems?: KnownSystems
  /** Null: nothing takes it yet, so there are no values for a first one. */
  forWhat: TemplateFor | null
  problem: string | null
  /** `with`: what the step or the agent has to give it. Null: that stays as it is. */
  onMake(name: string, words: string, given: Record<string, Json> | null): void
  onClose(): void
}

export function NewTemplateDialog({ files, systems, forWhat, problem, onMake, onClose }: NewTemplateDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [taken] = useState(() => new Set(idsOf(files, 'templates')))
  const [way, setWay] = useState<'first' | 'file'>(forWhat ? 'first' : 'file')
  const [kind, setKind] = useState<TemplateKind>('docx')
  const [chosen, setChosen] = useState<{ name: string; words: string | null } | null>(null)
  const [own, setOwn] = useState<string | null>(null)
  const [isAsked, setIsAsked] = useState(false)
  const [notMade, setNotMade] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const name = own ?? (way === 'first' ? templateName(`${forWhat!.title}.${kind}`, taken) : chosen ? templateName(chosen.name, taken) : '')
  const why = whyNoNewFile('templates', name, files.keys())
  const wrong = why === null || (why.why === 'id' && name === '' && !isAsked) ? null
    : why.why === 'id' ? why.message
    : why.why === 'exists' ? t('studio.form.nameTaken', { name })
    : t(why.why === 'most' ? 'studio.code.newFile.most' : 'studio.code.newFile.mostFiles', { most: formatNumber(why.most) })
  const choose = async (file: File | undefined) => {
    if (!file) return
    setChosen({ name: file.name, words: file.size > L.fileBytes ? null : wordsOf(new Uint8Array(await file.arrayBuffer())) })
    setOwn(null)
  }
  const change = (next: () => void) => {
    next()
    // The name belongs to the kind and to the file
    setOwn(null)
    setNotMade(null)
  }
  const make = () => {
    if (why !== null || (way === 'file' && !chosen?.words)) return setIsAsked(true)
    if (way === 'file') return onMake(name, chosen!.words!, null)
    const made = starterAt(files, forWhat!.file, forWhat!.path, { kind, title: forWhat!.title }, systems)
    if (made.ok) onMake(name, wordsOf(made.bytes), made.with)
    else setNotMade(made.message)
  }
  const radio = (value: typeof way, words: string) => (
    <label className="flex min-h-8 min-w-0 items-center gap-2 text-label-sm">
      <input type="radio" name={`${id}-way`} value={value} checked={way === value} onChange={() => change(() => setWay(value))} className="size-4 shrink-0 accent-[var(--accent-solid)]" />
      <span className="min-w-0 wrap-anywhere">{words}</span>
    </label>
  )
  return (
    <SettingsDialog
      name="new-template" title={t('studio.edit.parts.add', { what: partWord(t, 'templates') })} onClose={onClose} onSubmit={make} description={<p>{t('studio.code.newFile.about.templates')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit">{t('studio.edit.newThing.make')}</PrimaryButton>
        </>
      }
    >
      {forWhat && (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-label-sm font-medium">{t('studio.edit.newTemplate.how')}</legend>
          {radio('first', t('studio.edit.newTemplate.first'))}
          {radio('file', t('studio.edit.newTemplate.file'))}
        </fieldset>
      )}
      {way === 'first' ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('studio.edit.newTemplate.kind')}</label>
          <select id={`${id}-kind`} value={kind} onChange={(event) => change(() => setKind(event.target.value as TemplateKind))} aria-describedby={`${id}-about`} className="h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm" data-template-kind="">
            {TEMPLATE_KINDS.map((one) => <option key={one} value={one}>{t(`studio.edit.newTemplate.kinds.${one}`)}</option>)}
          </select>
          <p id={`${id}-about`} className="text-label-sm text-secondary">{t('studio.edit.newTemplate.about')}</p>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <input ref={picker} type="file" accept={TEMPLATE_KINDS.map((one) => `.${one}`).join()} hidden tabIndex={-1} onChange={({ target }) => { const [file] = target.files ?? []; target.value = ''; void choose(file) }} />
          <SecondaryButton onClick={() => picker.current?.click()} data-choose-file="">{t('studio.code.newFile.choose')}</SecondaryButton>
          <p role="status" className="min-w-0 text-label-sm text-secondary wrap-anywhere">{chosen?.words != null && t('studio.code.newFile.chosen', { file: chosen.name })}</p>
          <p role="alert" className="basis-full text-label-sm text-destructive wrap-anywhere empty:hidden">
            {chosen?.words === null ? t('studio.file.tooLarge', { file: chosen.name, size: formatBytes(L.fileBytes) }) : !chosen && isAsked && t('studio.code.newFile.templateNeeded')}
          </p>
        </div>
      )}
      <TextField
        id={`${id}-name`} label={t('studio.canvas.row.id')} dir="ltr" value={name} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setOwn(event.target.value)}
        hint={t('studio.code.newFile.templateHint')} error={wrong} data-new-thing-id=""
      />
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{notMade ?? problem ?? ''}</p>
    </SettingsDialog>
  )
}
