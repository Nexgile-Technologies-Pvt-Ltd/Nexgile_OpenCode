/** The dialogs about upgrades of SAP and Salesforce (IMP-9): one and its notes, what somebody says of a component, and the risk of a way. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PLATFORM_LIMITS as L,
  PLATFORM_RISKS,
  PLATFORMS,
  UPGRADE_VERDICTS,
  type CreatePlatformUpgradeBody,
  type Platform,
  type PlatformObjectJson,
  type PlatformOverview,
  type PlatformRisk,
  type PlatformUpgrade,
  type PlatformWayCount,
  type UpgradeVerdict,
} from '@nexgile/platform-client'
import { formatDay } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useOpened } from '../../shell/opened'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, SavedMeanwhile, useOpenedWith } from '../components/SavedMeanwhile'
import { FilePicker, type ChosenFile } from '../demands/FilePicker'
import { describedBy, FIELD, Labelled, SELECT } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { saidMeanwhile } from '../meanwhile'
import { Submitter } from '../submission'
import { lineFault, PLATFORM_KEYS, RISK_KEYS, SAY_KEYS, upgradesProblem, wayWords } from './model'

export interface UpgradesParams {
  orgId: string
  projectId: string
}
interface DialogProps {
  client: SpecsClient
  params: UpgradesParams
  onClose(): void
  /** What the page shows is no longer what is there: it reads again, and the dialog stays with what was typed. */
  onStale(): void
}

const focus = (id: string) => document.getElementById(id)?.focus()
/** One request at a time; when the page behind is out of date it reads again. `wordsOf`: how it is said what somebody else has written there since. */
function useSend(onStale: () => void, wordsOf?: (now: Record<string, unknown>) => string | null) {
  return useOneAction((error) => {
    const problem = (wordsOf && saidMeanwhile(error, wordsOf)) ?? upgradesProblem(error)
    if (problem.stale) onStale()
    return problem
  })
}

/** Without `upgrade` a new one. Notes that the person cannot open are named so: with them the files cannot be changed, since the notes are read again as this person. */
export function UpgradeDialog({ client, params, platforms, upgrade, onClose, onStale, onDone }: DialogProps & { platforms: readonly Platform[]; upgrade: PlatformUpgrade | null; onDone(upgrade: PlatformUpgrade): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSend(onStale)
  const [platform, setPlatform] = useState<Platform>(upgrade?.platform ?? platforms[0] ?? 'salesforce')
  const [name, setName] = useState(upgrade?.name ?? '')
  const [plannedOn, setPlannedOn] = useState(upgrade?.plannedOn ?? '')
  const before = useMemo<ChosenFile[]>(() => (upgrade?.notes ?? []).map((n) => ({ id: n.fileId, name: n.name ?? t('specs.demands.files.hidden') })), [upgrade, t])
  const [files, setFiles] = useState(before)
  const { opened, theirs, heard } = useOpened(() => ({ name: upgrade?.name ?? '', plannedOn: upgrade?.plannedOn ?? null, fileIds: before.map((f) => f.id) }))
  const [tried, setTried] = useState(false)
  const { orgId, projectId } = params
  const make = useMemo(() => new Submitter((body: CreatePlatformUpgradeBody, idempotencyKey) => client.call('specs.platform.upgrades.create', { params: { orgId, projectId }, body }, { idempotencyKey })), [client, orgId, projectId])
  const wrongName = lineFault(name, L.nameChars, 'specs.upgrades.dialog.nameMissing')
  const nameSaid = tried && wrongName ? t(wrongName.key, wrongName.values) : null
  const filesSaid = tried && files.length === 0 ? t('specs.demands.files.missing') : null
  const nameHint = t('specs.upgrades.dialog.nameHint')

  function submit() {
    setTried(true)
    if (wrongName) return focus(`${id}-name`)
    if (files.length === 0) return void document.querySelector<HTMLElement>('[data-settings-dialog="platform-upgrade"] [data-add-field="file"]')?.focus()
    void run(async () => {
      const fileIds = files.map((f) => f.id)
      if (upgrade) {
        const sameFiles = fileIds.length === opened.fileIds.length && fileIds.every((f, i) => f === opened.fileIds[i])
        // only what this person changed: what somebody else changed meanwhile stays
        const body = { ...(name.trim() === opened.name ? {} : { name: name.trim() }), ...((plannedOn || null) === opened.plannedOn ? {} : { plannedOn: plannedOn || null }), ...(sameFiles ? {} : { fileIds }) }
        // nothing was changed: nothing to send
        if (Object.keys(body).length === 0) return onDone(upgrade)
        try {
          return onDone(await client.call('specs.platform.upgrades.update', { params: { ...params, upgradeId: upgrade.id }, body: { ...body, was: opened } }))
        } catch (error) {
          heard(error)
          throw error
        }
      }
      const outcome = await make.submit({ platform, name: name.trim(), plannedOn: plannedOn || null, fileIds })
      if (outcome.kind === 'failed') throw outcome.error
      if (outcome.kind === 'done') onDone(outcome.value)
    })
  }

  return (
    <SettingsDialog
      name="platform-upgrade"
      title={t(upgrade ? 'specs.upgrades.dialog.editTitle' : 'specs.upgrades.dialog.newTitle')}
      description={<p>{t('specs.upgrades.dialog.intro')}</p>}
      busy={busy}
      wide="lg"
      scrollBody
      steady
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-upgrade-save="">{t(busy ? 'specs.upgrades.dialog.busy' : upgrade ? 'specs.upgrades.dialog.save' : 'specs.upgrades.dialog.create')}</PrimaryButton>
        </>
      }
    >
      {!upgrade && (
        <Labelled id={`${id}-platform`} label={t('specs.upgrades.filter.platform')}>
          <select id={`${id}-platform`} className={SELECT} value={platform} disabled={busy} onChange={(event) => setPlatform(event.target.value as Platform)} data-upgrade-platform="">
            {PLATFORMS.map((p) => <option key={p} value={p}>{t(PLATFORM_KEYS[p])}</option>)}
          </select>
        </Labelled>
      )}
      <Labelled id={`${id}-name`} label={t('specs.upgrades.dialog.name')} hint={nameHint} fault={nameSaid}>
        <input id={`${id}-name`} className={FIELD} dir="auto" autoComplete="off" autoFocus value={name} disabled={busy} onChange={(event) => setName(event.target.value)} {...describedBy(`${id}-name`, { hint: nameHint, fault: nameSaid })} data-upgrade-name="" />
      </Labelled>
      <Labelled id={`${id}-planned`} label={t('specs.upgrades.dialog.plannedOn')}>
        <input id={`${id}-planned`} type="date" className={SELECT} value={plannedOn} disabled={busy} onChange={(event) => setPlannedOn(event.target.value)} data-upgrade-planned="" />
      </Labelled>
      <div role="group" aria-labelledby={`${id}-files`} aria-describedby={`${id}-files-hint`} className="flex min-w-0 flex-col gap-2">
        <p id={`${id}-files`} className="text-label-sm font-medium">{t('specs.upgrades.dialog.files')}</p>
        <p id={`${id}-files-hint`} className="text-label-sm text-foreground/70">{t('specs.upgrades.dialog.filesHint')}</p>
        <FilePicker client={client} orgId={params.orgId} projectId={params.projectId} files={files} limit={{ max: L.notes, full: t('specs.upgrades.dialog.filesFull', { max: L.notes }) }} busy={busy} fault={filesSaid} onFiles={setFiles} />
      </div>
      <SpecsProblemNotice problem={problem} />
      {theirs && (
        <BothChanged
          fields={[
            theirs.name !== undefined && [t('specs.upgrades.dialog.name'), theirs.name],
            theirs.plannedOn !== undefined && [t('specs.upgrades.dialog.plannedOn'), theirs.plannedOn ? formatDay(theirs.plannedOn) : ''],
            // the page has read the names of the files of now
            theirs.fileIds !== undefined && [t('specs.upgrades.dialog.files'), before.map((f) => f.name).join('\n')],
          ]}
        />
      )}
    </SettingsDialog>
  )
}

interface Said {
  verdict: UpgradeVerdict
  reason: string
}
/** A person's word on a component: it stands over what was found, with a reason. */
export function SayDialog({ client, params, upgradeId, component, onClose, onStale, onSaid }: DialogProps & { upgradeId: string; component: PlatformObjectJson; onSaid(component: PlatformObjectJson): void }) {
  const { t } = useTranslation()
  const id = useId()
  const said = component.finding?.said ?? null
  // what the agent said of it is not what a person said: that may be written over
  const opened = useOpened<{ say: Said | null }>({ say: said && !said.agent ? { verdict: said.verdict, reason: said.reason } : null })
  const { busy, problem, run } = useSend(onStale, ({ say }) => (say ? `${t(SAY_KEYS[(say as Said).verdict])}: ${(say as Said).reason}` : null))
  const [verdict, setVerdict] = useState<UpgradeVerdict | null>(said?.agent ? null : (said?.verdict ?? null))
  const [reason, setReason] = useState(said && !said.agent ? said.reason : '')
  const [tried, setTried] = useState(false)
  const wrong = lineFault(reason, L.reasonChars, 'specs.upgrades.say.reasonMissing')
  const reasonSaid = tried && wrong ? t(wrong.key, wrong.values) : null
  const hint = t('specs.upgrades.say.reasonHint')
  const verdictSaid = tried && verdict === null ? t('specs.upgrades.say.verdictMissing') : null
  const send = (say: Said | null) =>
    run(async () => onSaid(await opened.send((was) => client.call('specs.platform.upgrades.say', { params: { ...params, upgradeId }, body: { objectId: component.id, say, was: was.say } }))))
  return (
    <SettingsDialog
      name="upgrade-say"
      title={t('specs.upgrades.say.title', { name: component.name })}
      description={<p>{t('specs.upgrades.say.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (verdict === null) return focus(`${id}-touched`)
        if (wrong) return focus(`${id}-reason`)
        // a line of the platform has no breaks
        void send({ verdict, reason: reason.replace(/\s+/g, ' ').trim() })
      }}
      actions={
        <>
          {said && <DangerButton disabled={busy} onClick={() => void send(null)} data-say-back="">{t('specs.upgrades.say.takeBack')}</DangerButton>}
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-say-save="">{t(busy ? 'specs.upgrades.dialog.busy' : 'specs.upgrades.dialog.save')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={verdictSaid ? `${id}-verdict-fault` : undefined}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.upgrades.say.verdict')}</legend>
        {UPGRADE_VERDICTS.map((v) => (
          <label key={v} className="flex min-w-0 items-start gap-2 text-label-sm">
            <input id={`${id}-${v}`} type="radio" name={`${id}-verdict`} className="mt-1" checked={verdict === v} disabled={busy} onChange={() => setVerdict(v)} data-say-verdict={v} />
            <span>{t(SAY_KEYS[v])}</span>
          </label>
        ))}
        {verdictSaid && <p id={`${id}-verdict-fault`} role="alert" className="text-label-sm text-destructive">{verdictSaid}</p>}
      </fieldset>
      <Labelled id={`${id}-reason`} label={t('specs.upgrades.reason')} hint={hint} fault={reasonSaid}>
        <textarea id={`${id}-reason`} rows={3} className={FIELD} dir="auto" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} {...describedBy(`${id}-reason`, { hint, fault: reasonSaid })} data-say-reason="" />
      </Labelled>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** How much an upgrade puts one way at risk in this project, when it is not as usual. */
export function RiskDialog({ client, params, platform, way, onClose, onStale, onDone }: DialogProps & { platform: Platform; way: PlatformWayCount; onDone(overview: PlatformOverview): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, run } = useSend(onStale)
  const { send, isTold } = useOpenedWith(way.changed?.at ?? null)
  const [risk, setRisk] = useState<PlatformRisk>(way.risk)
  const [reason, setReason] = useState(way.changed?.reason ?? '')
  const [tried, setTried] = useState(false)
  const isUsual = risk === way.usualRisk
  const wrong = isUsual ? null : lineFault(reason, L.reasonChars, 'specs.upgrades.riskDialog.reasonMissing')
  const reasonSaid = tried && wrong ? t(wrong.key, wrong.values) : null
  const words = wayWords(platform, way.way)
  return (
    <SettingsDialog
      name="platform-risk"
      title={t('specs.upgrades.riskDialog.title', { way: t(words.name) })}
      description={<p>{t(words.text)}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (wrong) return focus(`${id}-reason`)
        void run(async () => {
          const body = { platform, way: way.way, change: isUsual ? null : { risk, reason: reason.replace(/\s+/g, ' ').trim() } }
          onDone(await send((expectedUpdatedAt) => client.call('specs.platform.risk', { params, body: { ...body, expectedUpdatedAt } })))
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-risk-save="">{t(busy ? 'specs.upgrades.dialog.busy' : 'specs.upgrades.dialog.save')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-risk`} label={t('specs.upgrades.filter.risk')}>
        <select id={`${id}-risk`} className={SELECT} value={risk} disabled={busy} onChange={(event) => setRisk(event.target.value as PlatformRisk)} data-risk-choice="">
          {PLATFORM_RISKS.map((r) => <option key={r} value={r}>{r === way.usualRisk ? t('specs.upgrades.riskDialog.usual', { risk: t(RISK_KEYS[r]) }) : t(RISK_KEYS[r])}</option>)}
        </select>
      </Labelled>
      {!isUsual && (
        <Labelled id={`${id}-reason`} label={t('specs.upgrades.reason')} fault={reasonSaid}>
          <textarea id={`${id}-reason`} rows={3} className={FIELD} dir="auto" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} {...describedBy(`${id}-reason`, { fault: reasonSaid })} data-risk-reason="" />
        </Labelled>
      )}
      <SpecsProblemNotice problem={problem} />
      {isTold && <SavedMeanwhile by={way.changed?.by?.name}>{way.changed && [t(RISK_KEYS[way.risk]), way.changed.reason].join('\n')}</SavedMeanwhile>}
    </SettingsDialog>
  )
}
