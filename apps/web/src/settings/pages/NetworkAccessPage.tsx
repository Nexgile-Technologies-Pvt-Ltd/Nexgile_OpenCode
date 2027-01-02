/**
 * `/o/<slug>/settings/network` (WEB-16 step 7): the hosts this organisation's cloud workspaces may reach besides the
 * built-in ones (RUN-09's egress gateway), for owners and admins. The list is PLT-04's `GET` and `PUT
 * /api/v1/orgs/:orgId/settings/egress` (audited `org.egress_changed`); PLT-07 hands it to each workspace when it next
 * starts. A remote MCP server, an API source or a marketplace on a host that is not listed cannot connect from the
 * cloud, and the Sources screens send people here (`cloud.sources.hostRefused`).
 *
 * Above it stand the systems of the organisation's own network that a relay offers (`PrivateNetworkCard.tsx`, MCH-12), for those who may open them.
 *
 * The rules and the words for each wrong entry are in `network-model.ts`; each shows under the list before anything
 * is sent, and a refusal of the server is shown for the entry its `details[].path` names.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { Check, Clock3, Globe, Plus, ShieldCheck } from 'lucide-react'
import { SettingsCard } from '../components/SettingsCard'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from '../components/SettingsLoading'
import { EGRESS_MAX_HOSTS } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlag, useFlagOffByDefault, useSetFlag } from '../../shell/flags'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { settingsPath } from '../registry'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import {
  addPreset,
  BUILT_IN_HOSTS,
  changedList,
  checkHostLines,
  HOST_FAULT_KEYS,
  hostFault,
  hostsOf,
  hostsText,
  ANDROID_PRESET,
  BUILD_PRESETS,
  CONTAINER_PRESETS,
  EDITOR_PRESET,
  mergeHosts,
  NETWORK_PRESETS,
  networkControls,
  presetListed,
  refusedEntries,
  sameHosts,
} from './network-model'
import { PRIVATE_NETWORK_FLAG } from './private-network-model'
import { PrivateNetworkCard } from './PrivateNetworkCard'

export default function NetworkAccessPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const controls = networkControls(org)
  const isOwnInstallation = !!useKnownSession().session?.isSingleOrg
  const ownNetwork = useFlagOffByDefault(PRIVATE_NETWORK_FLAG, org.orgId)
  const hasSystems = ownNetwork === 'on' && controls.canEdit
  const [saved, setSaved] = useState<string[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)

  useEffect(() => {
    let current = true
    setSaved(null)
    setLoadProblem(null)
    platform.call('orgs.egress.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setSaved(answer.allowedHosts) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId])

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.network.title')}>{t(hasSystems ? 'web.settings.network.descriptionSystems' : 'web.settings.network.description')}</SettingsPageHeading>
      {ownNetwork === 'wait' && controls.canEdit && <div data-answer-waits="" />}
      {hasSystems && <PrivateNetworkCard key={org.orgId} />}
      <SettingsCard icon={Globe} id="settings-network-allowed" title={t('web.settings.network.allowedTitle')}>
        {loadProblem && <ProblemNotice problem={loadProblem} inline />}
        {!loadProblem && saved === null && <SettingsLoading />}
        {saved !== null && (controls.canEdit
          ? <HostsForm key={org.orgId} saved={saved} onSaved={setSaved} />
          : <HostsReadOnly hosts={saved} />)}
      </SettingsCard>
      <SettingsCard icon={ShieldCheck} id="settings-network-built-in" title={t('web.settings.network.builtInTitle')}>
        <AlwaysReached isOwnInstallation={isOwnInstallation} slug={org.slug} />
      </SettingsCard>
    </SettingsColumn>
  )
}

/** An installation of one organisation says itself whom its workspaces reach (CTL-10), on the card that lists everybody. */
export function AlwaysReached({ isOwnInstallation, slug }: { isOwnInstallation: boolean; slug: string }) {
  const { t } = useTranslation()
  if (isOwnInstallation) return (
    <p className="text-label-sm text-secondary" data-network-own="">
      {t('web.settings.network.builtInOwn')}{' '}
      <ShellLink href={settingsPath(slug, 'sign-in-data')} className="font-medium text-accent hover:underline">{t('web.settings.signInData.title')}</ShellLink>
    </p>
  )
  return (
    <>
      <p className="text-label-sm text-secondary">{t('web.settings.network.builtInDescription')}</p>
      <details className="rounded-md border border-border bg-sunken px-4 py-3" data-network-built-in="">
        <summary className="cursor-pointer text-label-sm font-medium text-accent">{t('web.settings.network.builtInShow', { n: formatNumber(BUILT_IN_HOSTS.length) })}</summary>
        <ul className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 border-t border-border pt-3 font-mono text-label-sm text-secondary sm:grid-cols-2 xl:grid-cols-3">
          {BUILT_IN_HOSTS.map(host => <li key={host} className="break-all">{host}</li>)}
        </ul>
      </details>
    </>
  )
}

/** The list for members who may not change it (the server refuses their `PUT` with 403). */
function HostsReadOnly({ hosts }: { hosts: string[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-2" data-network-read-only="">
      {hosts.length === 0
        ? <p className="text-label-sm text-secondary">{t('web.settings.network.none')}</p>
        : <ul className="flex flex-col gap-0.5 font-mono text-label-sm">{hosts.map(host => <li key={host} className="break-all">{host}</li>)}</ul>}
      <p className="text-label-sm text-secondary">{t('web.settings.network.readOnly')}</p>
    </div>
  )
}

const presetGroups = (hasEditor: boolean, hasContainers: boolean, hasPhones: boolean) => [
  { id: 'presets-sources', labelKey: 'web.settings.network.presetsLabel', presets: NETWORK_PRESETS },
  { id: 'presets-build', labelKey: 'web.settings.network.presetsBuild', presets: [...BUILD_PRESETS, ...(hasPhones ? [ANDROID_PRESET] : []), ...(hasEditor ? [EDITOR_PRESET] : [])] },
  ...(hasContainers ? [{ id: 'presets-containers', labelKey: 'web.settings.network.presetsContainers', presets: CONTAINER_PRESETS }] : []),
]

/** The editable list: one host per line, the presets, each wrong line's words, and Save. */
function HostsForm({ saved, onSaved }: { saved: string[]; onSaved(hosts: string[]): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const groups = presetGroups(useFlag('cloud.web_editor', org.orgId), useSetFlag('cloud.containers', org.orgId), useSetFlag('cloud.phone_emulator', org.orgId))
  const [text, setText] = useState(() => hostsText(saved))
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  // The entries (by their place in what was sent) the server refused, and whether it refused the list's length
  const [refused, setRefused] = useState<{ sent: string[]; indexes: number[]; list: boolean } | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  // Somebody else saved the list meanwhile: theirs is in the text now, with this person's edits
  const [merged, setMerged] = useState(false)

  const entries = useMemo(() => checkHostLines(text), [text])
  const hosts = hostsOf(entries)
  const changed = !sameHosts(hosts, saved)
  const faults = entries.filter(entry => entry.fault)
  // A refusal still applies while the entry it names is the same host in the same place
  const serverFaults = refused
    ? entries.filter((entry, index) => !entry.fault && refused.indexes.includes(index) && refused.sent[index] === entry.host)
    : []
  const listRefused = !!refused?.list && sameHosts(refused.sent, hosts)
  const blocked = faults.length > 0
  const disabled = busy || !changed || blocked
  const faultsId = `${id}-faults`
  const hostsRef = useRef<HTMLTextAreaElement>(null)
  const faultTexts = [
    ...faults.map(entry => t('web.settings.network.faultLine', { line: entry.line, host: shorten(entry.host), message: t(HOST_FAULT_KEYS[entry.fault!], { max: EGRESS_MAX_HOSTS }) })),
    ...serverFaults.map(entry => t('web.settings.network.faultLine', { line: entry.line, host: shorten(entry.host), message: t(HOST_FAULT_KEYS[hostFault(entry.host) ?? 'invalid'], { max: EGRESS_MAX_HOSTS }) })),
    ...(listRefused ? [t(HOST_FAULT_KEYS.tooMany, { max: EGRESS_MAX_HOSTS })] : []),
  ]
  // WEB-12: after the server refused hosts, the summary (the list's first problem) and the focus on the list
  const errors = useErrorSummary([{ id: `${id}-hosts`, label: t('web.settings.network.hostsLabel'), message: faultTexts[0] }])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled) return
    setBusy(true)
    setProblem(null)
    setRefused(null)
    setJustSaved(false)
    setMerged(false)
    try {
      const answer = await platform.call('orgs.egress.set', { params: { orgId: org.orgId }, body: { allowedHosts: hosts, expectedHosts: saved } })
      onSaved(answer.allowedHosts)
      setText(hostsText(answer.allowedHosts))
      setJustSaved(true)
    } catch (error) {
      const found = refusedEntries(error)
      const theirs = changedList(error)
      if (theirs) {
        onSaved(theirs)
        setText(hostsText(mergeHosts(hosts, saved, theirs)))
        setMerged(true)
        hostsRef.current?.focus()
      } else if (found.indexes.length > 0 || found.list) {
        setRefused({ sent: hosts, ...found })
        errors.show()
        hostsRef.current?.focus()
      } else setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={event => void submit(event)} className="flex min-w-0 flex-col gap-4" aria-labelledby="settings-network-allowed" data-network-form="">
      {errors.summary}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <label htmlFor={`${id}-hosts`} className="text-label-sm font-medium">{t('web.settings.network.hostsLabel')}</label>
          <span className="text-label-sm tabular-nums text-secondary" aria-live="polite">{t('web.settings.network.count', { n: formatNumber(entries.length), max: EGRESS_MAX_HOSTS })}</span>
        </div>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.settings.network.hostsHint')}</p>
        <div className="@container">
          <textarea
            ref={hostsRef}
            id={`${id}-hosts`}
            name="allowedHosts"
            rows={8}
            placeholder={t('web.settings.network.hostsPlaceholder')}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            value={text}
            // the answer takes the place of the list: what is added meanwhile would go with it
            readOnly={busy}
            aria-invalid={blocked || serverFaults.length > 0 || listRefused ? true : undefined}
            aria-describedby={`${id}-hint${blocked || serverFaults.length > 0 || listRefused ? ` ${faultsId}` : ''}`}
            onChange={(event) => {
              setText(event.target.value)
              setJustSaved(false)
              setProblem(null)
            }}
            className="relative block min-h-32 w-full resize-y rounded-t-lg border border-[color:var(--border-control)] bg-background px-4 py-3 font-mono text-label-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-accent aria-invalid:border-destructive"
            data-network-hosts=""
          />
          <div className="flex flex-col gap-3 rounded-b-lg border border-t-0 border-border bg-sunken p-3 @min-[27rem]:px-4">
            {groups.map(group => (
              <div key={group.id} className="flex flex-col gap-2 @min-[27rem]:flex-row @min-[27rem]:items-baseline @min-[27rem]:gap-3" role="group" aria-labelledby={`${id}-${group.id}`}>
                <span className="text-label-sm font-medium @min-[27rem]:w-28 @min-[27rem]:shrink-0" id={`${id}-${group.id}`}>{t(group.labelKey)}</span>
                <div className="flex flex-wrap gap-2 @max-[18rem]:flex-col">
                  {group.presets.map(preset => {
                    const listed = presetListed(text, preset)
                    return (
                      <SecondaryButton
                        key={preset.id}
                        className="gap-1.5 !px-2 !text-label-sm disabled:border-accent/25 disabled:bg-accent-tint disabled:!text-accent disabled:!opacity-100 @min-[27rem]:!px-3 @max-[27rem]:flex-auto"
                        disabled={listed}
                        onClick={() => { if (busy) return; setText(current => addPreset(current, preset)); setJustSaved(false) }}
                        title={preset.hosts.join(', ')}
                        data-network-preset={preset.id}
                      >
                        {listed ? <Check aria-hidden="true" className="size-3.5" /> : <Plus aria-hidden="true" className="size-3.5" />}
                        {t(preset.labelKey)}
                      </SecondaryButton>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
        {(blocked || serverFaults.length > 0 || listRefused) && (
          <ul id={faultsId} className="flex flex-col gap-1 text-label-sm wrap-anywhere text-destructive" data-network-faults="">
            {faults.map((entry, index) => (
              <li key={`${entry.line}:${entry.host}`} data-network-fault={entry.fault} data-line={entry.line}>
                {faultTexts[index]}
              </li>
            ))}
            {serverFaults.map((entry, index) => (
              <li key={`server:${entry.line}:${entry.host}`} data-network-fault="server" data-line={entry.line}>
                {faultTexts[faults.length + index]}
              </li>
            ))}
            {listRefused && <li data-network-fault="list">{t(HOST_FAULT_KEYS.tooMany, { max: EGRESS_MAX_HOSTS })}</li>}
          </ul>
        )}
      </div>
      <ProblemNotice problem={problem} />
      {merged && <Notice tone="info">{t('web.settings.network.merged')}</Notice>}
      {justSaved && <Notice tone="info">{t('web.settings.network.saved')}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-label-sm text-secondary">
          <Clock3 aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.network.appliesOnStart')}
        </span>
        <div className="ms-auto flex flex-wrap gap-2 max-sm:w-full">
          {text !== hostsText(saved) && (
            <SecondaryButton className="min-h-9 max-sm:flex-1" disabled={busy} onClick={() => {
              setText(hostsText(saved))
              setRefused(null)
              setProblem(null)
              setJustSaved(false)
              setMerged(false)
              hostsRef.current?.focus()
            }}>
              {t('web.settings.general.discard')}
            </SecondaryButton>
          )}
          <PrimaryButton type="submit" className="min-h-9 max-sm:flex-1" disabled={disabled} aria-disabled={disabled} data-network-save="">
            {busy ? t('web.settings.network.saving') : t('web.settings.network.save')}
          </PrimaryButton>
        </div>
      </div>
    </form>
  )
}

/** A long entry in a message: its start and end, so a 254-character name does not fill the screen. */
function shorten(host: string): string {
  return host.length > 60 ? `${host.slice(0, 28)}…${host.slice(-28)}` : host
}
