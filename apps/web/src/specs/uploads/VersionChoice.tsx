/** Which version of uploaded code (RPO-17) a release stands for: its versions by name and day, where a Git repository has a branch, tag or commit. */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { codeVersionTag, type CodeImport, type CodeImportVersion } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { readyVersions, uploadProblem, versionOfTag } from './model'
import { formatDay, type UploadsClient } from './parts'

/** `item` is what the list said: its newest version can be chosen while the others are read. `value` and the answer are tags. */
export function VersionChoice({ orgId, projectId, item, value, disabled, className, client, onPick }: {
  orgId: string
  projectId: string
  item: Pick<CodeImport, 'id' | 'name' | 'current'>
  value: string
  disabled: boolean
  className: string
  client: UploadsClient
  onPick(tag: string): void
}) {
  const { t } = useTranslation()
  const read = useCallback(() => client.call('specs.codeImports.get', { params: { orgId, importId: item.id } }), [client, item.id, orgId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const versions: readonly CodeImportVersion[] = state.status === 'ready' ? readyVersions(state.value.versions) : item.current ? [item.current] : []
  const chosen = versionOfTag(value)
  // a release that names a version the list does not have keeps it
  const other = chosen !== null && !versions.some((v) => v.number === chosen)
  return (
    <div className="flex min-w-0 flex-col gap-2 ps-6">
      <select value={value} disabled={disabled} aria-label={t('specs.uploads.releaseVersion', { name: item.name })} className={className} onChange={(event) => onPick(event.target.value)} data-release-upload-version="">
        {other && <option value={value}>{t('specs.uploads.version', { version: formatNumber(chosen) })}</option>}
        {versions.map((v) => <option key={v.number} value={codeVersionTag(v.number)}>{t('specs.uploads.versionOption', { version: formatNumber(v.number), name: v.named ?? v.fileName, day: v.dated ? formatDay(v.dated) : '' })}</option>)}
      </select>
      {state.status === 'error' && <SpecsProblemNotice problem={uploadProblem(state.error)} onRetry={() => void reload(false)} />}
    </div>
  )
}
