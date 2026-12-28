/** The questions before a file is made or thrown away (STU-6). The kind and the name of a new file say which folder it lands in. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { filePath, PACKAGE_PARTS, partOfPath, skillOfFile, TEMPLATE_KINDS, type PartName } from '@nexgile/agent-spec/schema'
import { idFrom } from '@nexgile/agent-spec/edit'
import { type PackageFiles, wordsOf } from '@nexgile/agent-spec/files'
import { newFile, whyNoNewFile } from '@nexgile/agent-spec/starters'
import { STUDIO_PROJECT_LIMITS as L } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FOCUS } from '../changes/parts'
import { idsOf, partsListed } from '../edit/new-things'

const hasName = (part: PartName) => PACKAGE_PARTS[part].after !== undefined
/** The kinds that a person can choose from: a file that exists once, only while it is missing. */
const kindsFor = (files: PackageFiles, hasScripts: boolean, hasFiles: boolean): PartName[] => {
  const kinds = partsListed(files, hasScripts).filter((part) => hasName(part) || !files.has(filePath(part))).flatMap((part) => (part === 'skills' && skillsIn(files).length > 0 ? [part, 'skillFiles' as const] : [part]))
  return hasFiles || idsOf(files, 'templates').length > 0 ? [...kinds, 'templates'] : kinds
}
const skillsIn = (files: PackageFiles): string[] => idsOf(files, 'skills')
/** The name of a template from the name of its file: "Claim letter.DOCX" becomes "claim-letter.docx". */
function templateName(file: string): string {
  const [, stem = file, ending = ''] = /^(.*?)(\.[^.]*)?$/s.exec(file)!
  return `${idFrom(stem, 'template', new Set())}${ending.toLowerCase()}`
}
/** Where a new file of a skill most likely goes: into the skill of the open file, or into the first one. */
function folderFor(files: PackageFiles, like: string | null): string {
  const place = like === null ? null : partOfPath(like)
  const skill = place?.part === 'skills' ? place.id! : place?.part === 'skillFiles' ? skillOfFile(place.id!).skill : skillsIn(files)[0] ?? ''
  return `${skill}/references/`
}

/** `like` is the open file: the next one is often of the same kind. `hasScripts`: steps with code are offered here. `hasFiles`: so are steps that write files. */
export function NewFileDialog({ files, like, hasScripts, hasFiles, onClose, onMake }: { files: PackageFiles; like: string | null; hasScripts: boolean; hasFiles: boolean; onClose(): void; onMake(path: string, text: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [kinds] = useState(() => kindsFor(files, hasScripts, hasFiles))
  const [part, setPart] = useState<PartName>(() => {
    const same = like === null ? undefined : partOfPath(like)?.part
    return kinds.includes('manifest') ? 'manifest' : same && kinds.includes(same) ? same : 'agents'
  })
  const [named, setName] = useState<string | null>(null)
  const isOfSkill = part === 'skillFiles'
  const isTemplate = part === 'templates'
  const name = named ?? (isOfSkill ? folderFor(files, like) : '')
  /** A file from this computer. Without one, a new file of a skill begins empty. A template needs one: nobody writes it as a text. */
  const [chosen, setChosen] = useState<{ name: string; words: string } | { name: string; words: null } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const choose = async (file: File | undefined) => {
    if (!file) return
    setChosen({ name: file.name, words: file.size > L.fileBytes ? null : wordsOf(new Uint8Array(await file.arrayBuffer())) })
    setName(isTemplate ? templateName(file.name) : `${skillOfFile(name).skill}/${/\.(?:py|[cm]?js)$/i.test(file.name) ? 'scripts' : /\.(?:md|txt|csv|json|ya?ml)$/i.test(file.name) ? 'references' : 'assets'}/${file.name}`)
  }
  const [isAsked, setIsAsked] = useState(false)
  const problem = whyNoNewFile(part, name, files.keys())
  const said = problem === null || (problem.why === 'id' && (named ?? '') === '' && !isAsked) ? null
    : problem.why === 'id' ? problem.message
    : problem.why === 'exists' ? t('studio.code.newFile.exists')
    : t(problem.why === 'most' ? 'studio.code.newFile.most' : 'studio.code.newFile.mostFiles', { most: formatNumber(problem.most) })
  const make = () => {
    if (problem !== null || chosen?.words === null || (isTemplate && !chosen)) return setIsAsked(true)
    onMake(filePath(part, name), chosen ? chosen.words! : newFile(part, name, files, new Date().toISOString().slice(0, 10)))
  }
  return (
    <SettingsDialog
      name="new-file" title={t('studio.code.newFile.title')} onClose={onClose} onSubmit={make}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('studio.code.newFile.cancel')}</SecondaryButton>
          <PrimaryButton type="submit">{t('studio.code.newFile.make')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('studio.code.newFile.kind')}</label>
        <select id={`${id}-kind`} value={part} onChange={(event) => { setPart(event.target.value as PartName); setName(null); setChosen(null) }} aria-describedby={`${id}-about`} className={`h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-new-kind="">
          {kinds.map((kind) => <option key={kind} value={kind}>{t(`studio.code.newFile.kinds.${kind}`)}</option>)}
        </select>
        <p id={`${id}-about`} className="text-label-sm text-secondary">{t(`studio.code.newFile.about.${part}`)}</p>
      </div>
      {hasName(part) && (
        <TextField
          id={`${id}-name`} label={t(isOfSkill ? 'studio.code.newFile.path' : 'studio.code.newFile.name')} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr"
          hint={t(isOfSkill ? 'studio.code.newFile.pathHint' : isTemplate ? 'studio.code.newFile.templateHint' : 'studio.code.newFile.nameHint')} error={said} data-new-name=""
        />
      )}
      {(isOfSkill || isTemplate) && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <input ref={picker} type="file" accept={isTemplate ? TEMPLATE_KINDS.map((kind) => `.${kind}`).join() : undefined} hidden tabIndex={-1} onChange={({ target }) => { const [file] = target.files ?? []; target.value = ''; void choose(file) }} />
          <SecondaryButton onClick={() => picker.current?.click()} data-choose-file="">{t('studio.code.newFile.choose')}</SecondaryButton>
          <p role="status" className="min-w-0 text-label-sm text-secondary wrap-anywhere">{chosen?.words != null && t('studio.code.newFile.chosen', { file: chosen.name })}</p>
          <p role="alert" className="basis-full text-label-sm text-destructive wrap-anywhere empty:hidden">
            {chosen?.words === null ? t('studio.file.tooLarge', { file: chosen.name, size: formatBytes(L.fileBytes) }) : isTemplate && !chosen && isAsked && t('studio.code.newFile.templateNeeded')}
          </p>
        </div>
      )}
      {!hasName(part) && said !== null && <p role="alert" className="text-label-sm text-destructive">{said}</p>}
      {problem === null && <p className="text-label-sm text-secondary wrap-anywhere" data-new-path={filePath(part, name)}>{t('studio.code.newFile.lands', { file: filePath(part, name) })}</p>}
    </SettingsDialog>
  )
}

/** Only for a file that no version has: any other one can be taken back until the next save, and stays in the old versions. */
export function DropFileDialog({ path, onClose, onDrop }: { path: string; onClose(): void; onDrop(): void }) {
  const { t } = useTranslation()
  return (
    <SettingsDialog
      name="drop-file" title={t('studio.code.drop.title')} onClose={onClose} onSubmit={onDrop} description={<p className="wrap-anywhere">{t('studio.code.drop.about', { file: path })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('studio.code.drop.keep')}</SecondaryButton>
          <DangerButton type="submit">{t('studio.code.drop.go')}</DangerButton>
        </>
      }
    />
  )
}
