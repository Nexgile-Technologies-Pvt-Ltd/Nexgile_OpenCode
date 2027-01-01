/** Brings something onto the list (CTL-14): a plugin out of a file or a repository, a marketplace with all of its plugins, or only a name that is forbidden. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import { ORG_PLUGIN_LIMITS as L, ORG_PLUGIN_NAME, type OrgPlugin, type OrgPluginDetail, type OrgPluginMarketplace } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { detailString } from '../../../shell/errors'
import { platform } from '../../../shell/platform'
import { Choice } from '../../components/form-fields'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import type { SettingsProblem } from '../../settings-errors'
import { pluginProblem } from './model'

/** The same in every language. */
const EXAMPLE = { name: 'ticket-helper', address: 'https://github.com/acme/plugins' } as const

export type AddKind = 'file' | 'repository' | 'marketplace' | 'forbid'
const KINDS: ReadonlyArray<{ value: AddKind; label: string; hint: string }> = [
  { value: 'file', label: 'web.settings.plugins.add.file', hint: 'web.settings.plugins.add.fileHint' },
  { value: 'repository', label: 'web.settings.plugins.add.repository', hint: 'web.settings.plugins.add.repositoryHint' },
  { value: 'marketplace', label: 'web.settings.plugins.add.marketplace', hint: 'web.settings.plugins.add.marketplaceHint' },
  { value: 'forbid', label: 'web.settings.plugins.add.forbid', hint: 'web.settings.plugins.add.forbidHint' },
]
const BUTTONS: Readonly<Record<AddKind, { name: string; busy: string }>> = {
  file: { name: 'web.settings.plugins.add.read', busy: 'web.settings.plugins.add.reading' },
  repository: { name: 'web.settings.plugins.add.read', busy: 'web.settings.plugins.add.reading' },
  marketplace: { name: 'web.settings.plugins.add.read', busy: 'web.settings.plugins.add.reading' },
  forbid: { name: 'web.settings.plugins.standing.forbid', busy: 'web.settings.network.saving' },
}
const TYPES: ReadonlyArray<readonly [RegExp, string]> = [[/\.zip$/i, 'application/zip'], [/\.(tgz|gz)$/i, 'application/gzip'], [/\.tar$/i, 'application/x-tar']]

export interface AddDialogProps {
  orgId: string
  first?: AddKind
  onPlugin(detail: OrgPluginDetail): void
  onForbidden(plugin: OrgPlugin): void
  onMarketplace(marketplace: OrgPluginMarketplace): void
  /** One of this name is on the list already, and the person wants to see it. */
  onThere(plugin: Pick<OrgPlugin, 'id' | 'name'>): void
  onClose(): void
}

export function AddDialog({ orgId, first = 'file', onPlugin, onForbidden, onMarketplace, onThere, onClose }: AddDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId }
  const [kind, setKind] = useState<AddKind>(first)
  const [file, setFile] = useState<File | null>(null)
  const [address, setAddress] = useState('')
  const [name, setName] = useState('')
  const [isForbidden, setForbidden] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [isAsked, setAsked] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [there, setThere] = useState<{ id: string; name: string } | null>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const isTooLarge = file !== null && file.size > L.upload
  const place = address.trim()
  const faults = {
    file: kind !== 'file' ? null : file === null ? t('web.settings.plugins.add.noFile') : isTooLarge ? t('web.settings.plugins.problem.tooLargeFile', { size: formatBytes(file.size), max: formatNumber(L.upload / 1024 / 1024) }) : file.size === 0 ? t('web.settings.plugins.add.emptyFile') : null,
    address: (kind === 'repository' || kind === 'marketplace') && place === '' ? t('web.settings.plugins.problem.noAddress') : null,
    name: kind === 'forbid' && !ORG_PLUGIN_NAME.test(name.trim()) ? t('web.settings.plugins.problem.name') : null,
  }
  const again = () => { setProblem(null); setThere(null) }

  async function submit() {
    if (isBusy) return
    setAsked(true)
    again()
    if (faults.file || faults.address || faults.name) return
    setBusy(true)
    try {
      if (kind === 'file') {
        const rawBody = { contentType: TYPES.find(([ending]) => ending.test(file!.name))?.[1] ?? 'application/octet-stream', bytes: new Uint8Array(await file!.arrayBuffer()) }
        onPlugin(await platform.call('orgPlugins.fromFile', { params, query: { fileName: file!.name.slice(-300) } }, { rawBody }))
      } else if (kind === 'repository') onPlugin(await platform.call('orgPlugins.fromRepository', { params, body: { address: place } }))
      else if (kind === 'marketplace') onMarketplace(await platform.call('orgPlugins.addMarketplace', { params, body: { address: place, forbid: isForbidden } }))
      else onForbidden(await platform.call('orgPlugins.forbid', { params, body: { name: name.trim(), ...(place !== '' && { address: place }) } }))
    } catch (error) {
      setProblem(pluginProblem(error))
      const pluginId = detailString(error, 'pluginId')
      if (pluginId) setThere({ id: pluginId, name: kind === 'forbid' ? name.trim() : '' })
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="plugin-add" wide scrollBody title={t('web.settings.plugins.add.title')} busy={isBusy} onClose={onClose} onSubmit={() => void submit()}
      actions={(
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={isBusy || undefined} data-plugin-add-submit="">{t(isBusy ? BUTTONS[kind].busy : isForbidden && kind === 'marketplace' ? 'web.settings.plugins.standing.forbid' : BUTTONS[kind].name)}</PrimaryButton>
        </>
      )}
    >
      <Choice
        legend={t('web.settings.plugins.add.what')} name="what" value={kind} busy={isBusy} onPick={(next) => { setKind(next); setAsked(false); again() }}
        options={KINDS.map(({ value, label, hint }) => ({ value, label: t(label), hint: t(hint, { size: formatNumber(L.bytes / 1024 / 1024), files: formatNumber(L.files) }) }))}
      />
      {kind === 'file' && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-label-sm font-medium">{t('web.settings.plugins.add.fileLabel')}</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <input ref={chooser} type="file" accept=".zip,.tar,.tgz,.gz" className="sr-only" tabIndex={-1} aria-label={t('web.settings.plugins.add.fileLabel')} disabled={isBusy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); event.target.value = ''; again() }} data-plugin-file="" />
            <SecondaryButton className="gap-1.5 max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isBusy} aria-invalid={isAsked && faults.file ? true : undefined} aria-describedby={`${id}-file`} onClick={() => chooser.current?.click()} data-plugin-choose="">
              <Paperclip aria-hidden="true" className="size-4" />{t(file ? 'web.settings.plugins.add.otherFile' : 'web.settings.plugins.add.choose')}
            </SecondaryButton>
            {file && <span className="min-w-0 text-label-sm wrap-anywhere"><bdi>{file.name}</bdi> <span className="text-secondary">{formatBytes(file.size)}</span></span>}
          </div>
          <p id={`${id}-file`} className="text-label-sm text-destructive empty:hidden">{(isAsked || isTooLarge) && faults.file}</p>
        </div>
      )}
      {kind === 'forbid' && (
        <TextField
          id={`${id}-name`} label={t('web.settings.plugins.add.name')} hint={t('web.settings.plugins.add.nameHint')} error={isAsked ? faults.name : null} value={name} disabled={isBusy} maxLength={L.name} className="w-full" autoComplete="off" spellCheck={false}
          autoCapitalize="none" placeholder={EXAMPLE.name} onChange={(event) => { setName(event.target.value); again() }} data-plugin-name=""
        />
      )}
      {kind !== 'file' && (
        <TextField
          id={`${id}-address`} label={t(kind === 'forbid' ? 'web.settings.plugins.add.addressToo' : 'web.settings.plugins.add.address')} hint={t(kind === 'marketplace' ? 'web.settings.plugins.add.marketplaceAddressHint' : kind === 'repository' ? 'web.settings.plugins.add.addressHint' : 'web.settings.plugins.add.addressTooHint')}
          error={isAsked ? faults.address : null} value={address} disabled={isBusy} maxLength={L.address} className="w-full" autoComplete="off" spellCheck={false} autoCapitalize="none" inputMode="url" placeholder={EXAMPLE.address}
          onChange={(event) => { setAddress(event.target.value); again() }} data-plugin-address=""
        />
      )}
      {kind === 'marketplace' && (
        <label className="flex min-w-0 cursor-pointer items-start gap-2.5 text-label-sm">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={isForbidden} disabled={isBusy} onChange={(event) => setForbidden(event.target.checked)} data-market-forbid="" />
          <span className="flex min-w-0 flex-col gap-0.5"><span>{t('web.settings.plugins.add.forbidMarketplace')}</span><span className="text-secondary">{t('web.settings.plugins.add.forbidMarketplaceHint')}</span></span>
        </label>
      )}
      <ProblemNotice problem={problem} inline />
      {there && <SecondaryButton className="self-start" onClick={() => onThere(there)} data-plugin-there="">{t('web.settings.plugins.add.showThere')}</SecondaryButton>}
    </SettingsDialog>
  )
}
