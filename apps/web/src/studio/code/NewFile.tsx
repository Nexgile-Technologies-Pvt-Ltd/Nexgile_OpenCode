/** The questions before a file is made or thrown away (STU-6). The kind and the name of a new file say which folder it lands in. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { filePath, PACKAGE_PARTS, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { newFile, whyNoNewFile } from '@nexgile/agent-spec/starters'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { FOCUS } from '../changes/parts'
import { partsListed } from '../edit/new-things'

const hasName = (part: PartName) => PACKAGE_PARTS[part].after !== undefined
/** The kinds that a person can choose from: a file that exists once, only while it is missing. */
const kindsFor = (files: PackageFiles, hasScripts: boolean): PartName[] => partsListed(files, hasScripts).filter((part) => hasName(part) || !files.has(filePath(part)))

/** `like` is the open file: the next one is often of the same kind. `hasScripts`: steps with code are offered here. */
export function NewFileDialog({ files, like, hasScripts, onClose, onMake }: { files: PackageFiles; like: string | null; hasScripts: boolean; onClose(): void; onMake(path: string, text: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [kinds] = useState(() => kindsFor(files, hasScripts))
  const [part, setPart] = useState<PartName>(() => {
    const same = like === null ? undefined : partOfPath(like)?.part
    return kinds.includes('manifest') ? 'manifest' : same && kinds.includes(same) ? same : 'agents'
  })
  const [name, setName] = useState('')
  const [isAsked, setIsAsked] = useState(false)
  const problem = whyNoNewFile(part, name, files.keys())
  const said = problem === null || (problem.why === 'id' && name === '' && !isAsked) ? null
    : problem.why === 'id' ? problem.message
    : problem.why === 'exists' ? t('studio.code.newFile.exists')
    : t(problem.why === 'most' ? 'studio.code.newFile.most' : 'studio.code.newFile.mostFiles', { most: formatNumber(problem.most) })
  const make = () => {
    if (problem !== null) return setIsAsked(true)
    onMake(filePath(part, name), newFile(part, name, files, new Date().toISOString().slice(0, 10)))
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
        <select id={`${id}-kind`} value={part} onChange={(event) => setPart(event.target.value as PartName)} aria-describedby={`${id}-about`} className={`h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-new-kind="">
          {kinds.map((kind) => <option key={kind} value={kind}>{t(`studio.code.newFile.kinds.${kind}`)}</option>)}
        </select>
        <p id={`${id}-about`} className="text-label-sm text-secondary">{t(`studio.code.newFile.about.${part}`)}</p>
      </div>
      {hasName(part) && (
        <TextField
          id={`${id}-name`} label={t('studio.code.newFile.name')} value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr"
          hint={t('studio.code.newFile.nameHint')} error={said} data-new-name=""
        />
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
