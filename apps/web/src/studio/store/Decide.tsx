/**
 * What can be done with a project of the organisation in the app store (#1775): say yes or no to a version, take back one that nobody
 * approved, take the project out, bring it back, and delete it. Everybody else reads how far it is, if there is something to know.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, STUDIO_STORE_LIMITS, type StudioStoreEntry, type StudioStoreVersion } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD } from '../layout'
import { usePress } from '../meanwhile'
import { studioStoreEntryPath, studioStorePath } from '../paths'
import { textOf } from '../project/name'
import { useStep, WordsField } from '../release/parts'
import { untilGone } from '../studio-errors'
import { mayOnThing } from '../units/Belongs'
import { Refused } from './parts'
import { personWords, storeProblem } from './store-words'

type Asked = 'refuse' | 'takeBack' | 'withdraw' | 'delete'

export function Decide({ client, entry, version, onChanged }: { client: StudioClient; entry: StudioStoreEntry; version: StudioStoreVersion; onChanged(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const me = useKnownSession().session?.user.id
  const { busy, error, run } = useStep(undefined, storeProblem)
  const [asked, setAsked] = useState<Asked | null>(null)
  const press = usePress(storeProblem)
  const mayApprove = memberAllows(org, 'studio.store.approve') && mayOnThing(entry, 'release')
  const isMine = version.putInBy !== null && version.putInBy.id === me
  const params = { orgId, entryId: entry.id }
  const ofVersion = { ...params, number: version.number }
  const { state, decided, number } = version
  const close = () => setAsked(null)

  /** A question before a step that takes something away. */
  const confirm = (name: 'takeBack' | 'withdraw' | 'delete', send: () => Promise<unknown>, after: () => void) => (
    <ConfirmDialog
      name={`studio-store-${name}`} title={t(`studio.store.${name}.title`, { name: written(version.title) })} description={t(`studio.store.${name}.about`)} confirmLabel={t(`studio.store.${name}.button`)} busyLabel={t(`studio.store.${name}.busy`)}
      danger={name !== 'withdraw'} describe={(caught) => storeProblem(null, caught)} onClose={close} onConfirm={() => press().watch((async () => { await send(); close(); after() })())}
    />
  )
  const dialog: Readonly<Record<Asked, () => ReactNode>> = {
    refuse: () => <RefuseDialog client={client} params={ofVersion} onClose={close} onDone={() => { close(); onChanged() }} />,
    // The page of a version that is gone would show nothing
    takeBack: () => confirm('takeBack', () => untilGone(client.call('studio.store.takeBack', { params: ofVersion })), () => navigateShell(entry.newest ? studioStoreEntryPath(slug, entry.id) : studioStorePath(slug))),
    withdraw: () => confirm('withdraw', () => client.call('studio.store.withdraw', { params }), onChanged),
    delete: () => confirm('delete', () => untilGone(client.call('studio.store.delete', { params })), () => navigateShell(studioStorePath(slug))),
  }

  const words = entry.withdrawn ? t('studio.store.say.withdrawn', { name: personWords(t, entry.withdrawn.by), time: formatDateTime(entry.withdrawn.at) })
    : state === 'waiting' ? (mayApprove ? t('studio.store.say.decide') : t('studio.store.say.waiting'))
    : state === 'refused' ? t('studio.store.say.refused', { name: personWords(t, decided!.by), time: formatDateTime(decided!.at) })
    : null
  const step = (name: string, send: () => Promise<unknown>) => () => void run(name, async () => { await send(); onChanged() })
  const buttons: ReactNode[] = []
  if (entry.withdrawn) {
    if (mayApprove) {
      buttons.push(
        <SecondaryButton key="back" onClick={step('bringBack', () => client.call('studio.store.bringBack', { params }))} disabled={busy !== null} data-store-do="bringBack">{t('studio.store.bringBack.button')}</SecondaryButton>,
        <SecondaryButton key="delete" onClick={() => setAsked('delete')} disabled={busy !== null} data-store-do="delete">{t('studio.store.delete.button')}</SecondaryButton>,
      )
    }
  } else if (state === 'approved') {
    if (mayApprove) buttons.push(<SecondaryButton key="withdraw" onClick={() => setAsked('withdraw')} disabled={busy !== null} data-store-do="withdraw">{t('studio.store.withdraw.button')}</SecondaryButton>)
  } else {
    if (mayApprove && state === 'waiting') {
      buttons.push(
        <PrimaryButton key="approve" onClick={step('approve', () => client.call('studio.store.decide', { params: ofVersion, body: { decision: 'approve' } }))} disabled={busy !== null} data-store-do="approve">{t('studio.store.approve.button')}</PrimaryButton>,
        <SecondaryButton key="refuse" onClick={() => setAsked('refuse')} disabled={busy !== null} data-store-do="refuse">{t('studio.store.refuse.button')}</SecondaryButton>,
      )
    }
    if (mayApprove || isMine) buttons.push(<SecondaryButton key="takeBack" onClick={() => setAsked('takeBack')} disabled={busy !== null} data-store-do="takeBack">{t('studio.store.takeBack.button')}</SecondaryButton>)
  }
  const other = entry.open && entry.newest ? (number === entry.newest.number ? entry.open : entry.newest) : null
  if (words === null && buttons.length === 0 && !other) return null
  return (
    <section aria-label={t('studio.store.say.label')} className={CARD} data-store-decide={entry.withdrawn ? 'withdrawn' : state}>
      <SaidHere isResult>{words !== null && <p dir="auto" className="text-label wrap-anywhere">{words}</p>}</SaidHere>
      {!entry.withdrawn && decided?.reason && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere" data-store-reason="">{written(decided.reason)}</blockquote>}
      {other && <p className="text-label-sm"><ShellLink href={studioStoreEntryPath(slug, entry.id, { version: other === entry.newest ? null : String(other.number) })} className={LINK} data-store-other={other.number}>{t(other === entry.newest ? 'studio.store.say.approvedOne' : other.state === 'waiting' ? 'studio.store.say.waitingOne' : 'studio.store.say.refusedOne', { number: other.number })}</ShellLink></p>}
      <Refused error={error} />
      {buttons.length > 0 && <div className="flex min-w-0 flex-wrap gap-2">{buttons}</div>}
      {asked && dialog[asked]()}
    </section>
  )
}

function RefuseDialog({ client, params, onClose, onDone }: { client: StudioClient; params: { orgId: string; entryId: string; number: number }; onClose(): void; onDone(): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useState('')
  const [isMissing, setIsMissing] = useState(false)
  const { busy, error, run } = useStep(undefined, storeProblem)
  const refuse = () => {
    const said = textOf(reason)
    setIsMissing(said === '')
    if (said !== '') void run('refuse', async () => { await client.call('studio.store.decide', { params, body: { decision: 'refuse', reason: said } }); onDone() })
  }
  return (
    <SettingsDialog
      name="studio-store-refuse" title={t('studio.store.refuse.title')} wide busy={busy !== null} onClose={onClose} onSubmit={refuse}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.store.refuse.button')}</PrimaryButton></>}
    >
      <WordsField name="store-reason" label={t('studio.store.refuse.reason')} hint={t('studio.store.refuse.hint')} value={reason} maxLength={STUDIO_STORE_LIMITS.reason} isMissing={isMissing} disabled={busy !== null} onChange={(text) => { setReason(text); setIsMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
