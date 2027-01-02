/**
 * One plugin of the list (CTL-14): what somebody has to look at first, what holds for it, everything that it may do as read from its files, its versions, the
 * workspaces that have trouble with it, and the sets of rules that name it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OrgPlugin, OrgPluginDetail, OrgPluginStanding, OrgPluginVersion } from '@nexgile/platform-client'
import { formatBytes, formatDateTime, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { Choice } from '../../components/form-fields'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { LoadFailed } from '../../components/LoadFailed'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { SettingsLoading } from '../../components/SettingsLoading'
import { useLoaded } from '../../components/use-loaded'
import { settingsPath } from '../../registry'
import type { SettingsProblem } from '../../settings-errors'
import { isChangedMeanwhile, placeWords, pluginProblem, STANDING_KEYS, TROUBLE_KEYS, versionWords } from './model'
import { Brings, Changes, LINK, PlaceProblem, ROW_BUTTON, Trouble } from './parts'
import { STANDINGS } from './use-plugins'
import { UseVersionDialog } from './UseVersionDialog'

export interface PluginDialogProps {
  orgId: string
  orgSlug: string
  /** As the list shows it; with `detail` nothing has to be read first. */
  plugin: Pick<OrgPlugin, 'id' | 'name'>
  detail?: OrgPluginDetail
  onChanged(detail: OrgPluginDetail, said: string): void
  onGone(plugin: OrgPlugin): void
  onClose(): void
}

export function PluginDialog({ orgId, orgSlug, plugin: { id: pluginId, name }, detail: first, onChanged, onGone, onClose }: PluginDialogProps) {
  const { t } = useTranslation()
  const params = { orgId, pluginId }
  const { state, reload, set } = useLoaded<OrgPluginDetail>(`plugin:${orgId}:${pluginId}`, () => (first ? Promise.resolve(first) : platform.call('orgPlugins.get', { params })))
  const detail = state.status === 'ready' ? state.data : null
  const [picked, setPicked] = useState<OrgPluginStanding | null>(null)
  const [isBusy, setBusy] = useState<'save' | 'look' | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [said, setSaid] = useState('')
  const [open, setOpen] = useState<{ kind: 'remove' } | { kind: 'use'; version: { number: number; version: string | null }; isNew: boolean } | null>(null)
  const plugin = detail?.plugin
  const standing = picked ?? plugin?.standing ?? null
  const isChanged = plugin !== undefined && standing !== null && standing !== plugin.standing
  /** Nothing of it is used yet: what was read last is used once somebody says what holds. Of a forbidden one nothing counts as new, so its versions are asked. */
  const toBegin = plugin && !plugin.used ? (plugin.news ?? detail?.versions[0] ?? null) : null
  const isOnlyName = plugin?.from.kind === 'nowhere'

  /** Somebody else changed it: what they saved is shown, and the choice that was made here stays. */
  const readAgain = () => platform.call('orgPlugins.get', { params }).then((next) => { set(next); onChanged(next, '') }, () => {})
  const describe = (error: unknown): SettingsProblem => {
    if (isChangedMeanwhile(error)) void readAgain()
    return pluginProblem(error)
  }
  const changed = (next: OrgPluginDetail, words: string) => {
    set(next)
    setPicked(null)
    setSaid(words)
    onChanged(next, words)
  }
  async function save() {
    if (!plugin || !standing || !isChanged || isBusy) return
    setBusy('save')
    setProblem(null)
    setSaid('')
    try {
      const use = standing !== 'forbidden' && toBegin ? { use: toBegin.number } : {}
      changed(await platform.call('orgPlugins.update', { params, body: { standing, ...use, expectedVersion: plugin.revision } }), t('web.settings.plugins.said.standing', { name: plugin.name, standing: t(STANDING_KEYS[standing].name) }))
    } catch (error) {
      setProblem(describe(error))
    } finally {
      setBusy(null)
    }
  }
  async function look() {
    if (!plugin || isBusy) return
    setBusy('look')
    setProblem(null)
    setSaid('')
    try {
      const next = await platform.call('orgPlugins.look', { params })
      set(next)
      const words = t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.said.looking' : next.plugin.problem ? 'web.settings.plugins.said.notRead' : (next.plugin.news?.number ?? 0) > (plugin.news?.number ?? 0) ? 'web.settings.plugins.said.found' : 'web.settings.plugins.said.nothingNew')
      setSaid(words)
      onChanged(next, words)
    } catch (error) {
      setProblem(describe(error))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsDialog
      name="plugin" wide="lg" scrollBody title={<span className="wrap-anywhere">{name}</span>} busy={isBusy === 'save'} onClose={onClose} onSubmit={() => void save()}
      description={plugin && <PluginHead plugin={plugin} />}
      actions={(
        <>
          {plugin && <SecondaryButton className="me-auto" disabled={isBusy !== null} onClick={() => setOpen({ kind: 'remove' })} data-plugin-remove="">{t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.remove.undo' : 'web.settings.plugins.remove.open')}</SecondaryButton>}
          <SecondaryButton disabled={isBusy === 'save'} onClick={onClose}>{t('web.settings.plugins.close')}</SecondaryButton>
          {plugin && !isOnlyName && <PrimaryButton type="submit" aria-disabled={isBusy !== null || !isChanged || undefined} data-plugin-save="">{t(isBusy === 'save' ? 'web.settings.network.saving' : 'web.settings.network.save')}</PrimaryButton>}
        </>
      )}
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="plugin" />}
      <span role="status" data-press-result="" className={said ? 'text-label-sm text-secondary' : 'sr-only'} data-plugin-said="">{said}</span>
      <ProblemNotice problem={problem} inline />
      {detail && plugin && (
        <>
          {plugin.news && plugin.used && (
            <Part title={t('web.settings.plugins.detail.news', { version: versionWords(plugin.news, t) })} name="news">
              <Changes changes={plugin.news.changes} />
              {plugin.standing !== 'forbidden' && <PrimaryButton className="self-start" disabled={isBusy !== null} onClick={() => setOpen({ kind: 'use', version: plugin.news!, isNew: true })} data-plugin-take="">{t('web.settings.plugins.takeOver')}</PrimaryButton>}
            </Part>
          )}
          {isOnlyName
            ? <p className="text-label-sm">{t('web.settings.plugins.detail.onlyName')}</p>
            : (
                <div className="flex min-w-0 flex-col gap-2">
                  <Choice
                    legend={t('web.settings.plugins.detail.standing')} name="standing" value={standing} busy={isBusy === 'save'} onPick={(next) => { setPicked(next); setSaid(''); setProblem(null) }}
                    options={STANDINGS.map((value) => ({ value, label: t(STANDING_KEYS[value].name), hint: t(STANDING_KEYS[value].hint) }))}
                  />
                  {toBegin && standing !== 'forbidden' && <p className="text-label-sm text-secondary">{t('web.settings.plugins.detail.firstVersion', { version: versionWords(toBegin, t) })}</p>}
                </div>
              )}
          {detail.versions.length > 0 && (
            <Part title={t('web.settings.plugins.detail.brings')} hint={t('web.settings.plugins.detail.bringsHint')} name="brings">
              <Brings brings={detail.brings ?? detail.versions[0]!.brings} name="all" />
              <Findings version={detail.versions.find(({ number }) => number === plugin.used?.number) ?? detail.versions[0]!} />
            </Part>
          )}
          {detail.troubles.length > 0 && (
            <Part title={t('web.settings.plugins.detail.troubles')} name="troubles">
              <ul className="flex min-w-0 flex-col gap-2">
                {detail.troubles.map(({ workspace, what, words, at }) => (
                  <li key={`${workspace.id}:${what}`} className="flex min-w-0 flex-col gap-0.5 text-label-sm">
                    <span className="font-medium wrap-anywhere"><bdi>{workspace.name}</bdi> <span className="font-normal text-secondary">{formatDateTime(at)}</span></span>
                    <Trouble name={what}>{`${t(TROUBLE_KEYS[what])}${words ? ` ${words}` : ''}`}</Trouble>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {detail.sets.length > 0 && (
            <Part title={t('web.settings.plugins.detail.sets')} name="sets">
              <ul className="flex min-w-0 flex-col gap-1 text-label-sm">
                {detail.sets.map(({ id, name: set, gives }) => <li key={id} className="wrap-anywhere">{t(gives ? 'web.settings.plugins.detail.setGives' : 'web.settings.plugins.detail.setAllows', { name: set })}</li>)}
              </ul>
              <p className="text-label-sm"><ShellLink href={settingsPath(orgSlug, 'rule-sets')} className={LINK}>{t('web.settings.plugins.detail.toSets')}</ShellLink></p>
            </Part>
          )}
          {detail.versions.length > 0 && (
            <Part title={t('web.settings.plugins.detail.versions')} name="versions">
              <ul className="flex min-w-0 flex-col divide-y divide-border">
                {detail.versions.map((version) => <Version key={version.number} version={version} plugin={plugin} isBusy={isBusy !== null} onUse={() => setOpen({ kind: 'use', version, isNew: version.number === plugin.news?.number })} />)}
              </ul>
              {(plugin.from.kind === 'repository' || plugin.from.kind === 'marketplace') && <SecondaryButton className="self-start" disabled={isBusy !== null} onClick={() => void look()} data-plugin-look="">{t(isBusy === 'look' ? 'web.settings.plugins.looking' : 'web.settings.plugins.look')}</SecondaryButton>}
              {plugin.from.kind === 'file' && <p className="text-label-sm text-secondary">{t('web.settings.plugins.detail.newFile')}</p>}
            </Part>
          )}
          {open?.kind === 'use' && (
            <UseVersionDialog
              orgId={orgId} plugin={plugin} version={open.version} {...(open.isNew && plugin.news && { changes: plugin.news.changes })} onStale={() => void readAgain()} onClose={() => setOpen(null)}
              onUsed={(next) => { setOpen(null); changed(next, t('web.settings.plugins.said.used', { name: plugin.name, version: versionWords(open.version, t) })) }}
            />
          )}
          {open?.kind === 'remove' && (
            <ConfirmDialog
              name="plugin-remove" danger title={<span className="wrap-anywhere">{t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.remove.undoTitle' : 'web.settings.plugins.remove.title', { name: plugin.name })}</span>}
              description={<p>{t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.remove.undoText' : plugin.standing === 'forbidden' ? 'web.settings.plugins.remove.forbiddenText' : 'web.settings.plugins.remove.text')}</p>}
              confirmLabel={t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.remove.undo' : 'web.settings.plugins.remove.open')} busyLabel={t('web.settings.plugins.remove.busy')} describe={describe} onClose={() => setOpen(null)}
              onConfirm={async () => {
                await platform.call('orgPlugins.remove', { params, query: { expectedVersion: plugin.revision } })
                onGone(plugin)
              }}
            />
          )}
        </>
      )}
    </SettingsDialog>
  )
}

function PluginHead({ plugin }: { plugin: OrgPlugin }) {
  const { t } = useTranslation()
  return (
    <>
      {plugin.description && <p dir="auto" className="wrap-anywhere">{plugin.description}</p>}
      <p className="text-secondary wrap-anywhere">
        {plugin.used ? t('web.settings.plugins.detail.used', { version: versionWords(plugin.used, t) }) : plugin.from.kind !== 'nowhere' && t('web.settings.plugins.detail.noneUsed')}{' '}{placeWords(plugin.from, t)}
      </p>
      {plugin.problem && <PlaceProblem problem={plugin.problem} />}
    </>
  )
}

function Part({ title, hint, name, children }: { title: string; hint?: string; name: string; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5 border-t border-border pt-4" data-plugin-part={name}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 id={id} className="text-label font-semibold wrap-anywhere">{title}</h3>
        {hint && <p className="text-label-sm text-secondary">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** What the check of the files found that somebody should look at. */
function Findings({ version: { scan } }: { version: OrgPluginVersion }) {
  const { t } = useTranslation()
  if (scan.findings.length === 0) return <p className="text-label-sm text-secondary" data-plugin-findings={0}>{t('web.settings.plugins.detail.noFindings')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-1" data-plugin-findings={scan.findings.length}>
      <h4 className="text-label-sm font-medium">{t('web.settings.plugins.detail.findings')} <span className="font-normal text-secondary">{formatNumber(scan.findings.length)}</span></h4>
      <ul className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border bg-sunken" tabIndex={0} aria-label={t('web.settings.plugins.detail.findings')}>
        {scan.findings.map(({ file, line, reason, severity }, i) => (
          <li key={i} className="flex min-w-0 flex-col px-3 py-1.5 text-label-sm">
            <span className="wrap-anywhere">{severity === 'high' && <strong className="font-semibold text-destructive">{t('web.settings.plugins.detail.serious')} </strong>}{reason}</span>
            <code dir="ltr" className="font-mono text-caption text-secondary wrap-anywhere">{line > 0 ? `${file}:${line}` : file}</code>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Version({ version, plugin, isBusy, onUse }: { version: OrgPluginVersion; plugin: OrgPlugin; isBusy: boolean; onUse(): void }) {
  const { t } = useTranslation()
  const isUsed = version.number === plugin.used?.number
  const words = versionWords(version, t)
  const by = version.takenBy ?? version.foundBy
  return (
    <li className="flex min-w-0 items-center justify-between gap-3 py-2" data-plugin-version={version.number}>
      <div className="flex min-w-0 flex-col text-label-sm">
        <span className="font-medium wrap-anywhere">{words}{isUsed && <span className="font-normal text-secondary"> · {t('web.settings.plugins.detail.isUsed')}</span>}</span>
        <span className="text-caption text-secondary wrap-anywhere">
          {[
            version.takenAt
              ? by ? t('web.settings.plugins.detail.takenBy', { when: formatDateTime(version.takenAt), name: by.name }) : t('web.settings.plugins.detail.taken', { when: formatDateTime(version.takenAt) })
              : by ? t('web.settings.plugins.detail.foundBy', { when: formatDateTime(version.foundAt), name: by.name }) : t('web.settings.plugins.detail.found', { when: formatDateTime(version.foundAt) }),
            t('web.settings.plugins.detail.size', { count: version.files, number: formatNumber(version.files), size: formatBytes(version.bytes) }),
            ...(version.commit ? [version.commit.slice(0, 10)] : []),
          ].join(' · ')}
        </span>
        <code dir="ltr" className="font-mono text-caption text-tertiary wrap-anywhere" title={version.sha256}>{t('web.settings.plugins.detail.checksum', { sum: version.sha256.slice(0, 16) })}</code>
      </div>
      {!isUsed && plugin.used && plugin.standing !== 'forbidden' && <SecondaryButton className={ROW_BUTTON} disabled={isBusy} aria-label={t('web.settings.plugins.use.thisNamed', { version: words })} onClick={onUse} data-plugin-use={version.number}>{t('web.settings.plugins.use.this')}</SecondaryButton>}
    </li>
  )
}
