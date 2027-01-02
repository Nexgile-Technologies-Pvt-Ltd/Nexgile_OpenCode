/**
 * `/o/:orgSlug/settings/mail-designs` (STP-3, docs/agents/mail-designs.md): the designs of an organisation for the emails in which it asks people, and the pages
 * that may stand in front of ours. Every member sees them. Owners and Admins make a design, open it, and say which pages are allowed.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { frontPageProblem } from '@nexgile/agent-spec/mail-designs'
import { STUDIO_MAIL_DESIGN_LIMITS as L, type StudioMailDesignFront, type StudioMailDesignInfo, type StudioMailDesignList, StudioMailDesignName } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading, SettingsSection } from '../../settings/components/SettingsPageHeading'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { useFlagOffByDefault } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { Refused } from '../content-rules/parts'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled } from '../judges/parts'
import { useOnce } from '../once'
import { mailDesignKeyPath, mailDesignPath } from '../paths'
import { useStep, WordsField } from '../release/parts'
import { nameOr } from '../release/words'
import { useKeptFresh } from '../tests/use-kept'
import { useUnsentFields } from '../unsent'
import { useWhileOn } from '../while-on'
import { KeyOfDesigns } from './KeyOfDesigns'
import { plainName } from './pictures'
import { designProblem } from './words'

const SMALL = 'h-8 shrink-0 text-label-sm max-md:h-11'
const COLUMNS = ['studio.mailDesigns.name', 'studio.mailDesigns.list.name', 'studio.mailDesigns.list.state', 'studio.mailDesigns.list.changed']
const CELL = 'py-2.5 pe-4 align-top text-start'

interface Of { client: StudioClient; orgId: string; slug: string }

export function DesignsView({ client, orgId, slug }: Of) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const read = useCallback((signal: AbortSignal) => client.call('studio.mailDesigns.list', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, reading, again } = useKeptFresh(read)
  const [answered, setAnswered] = useState<{ after: StudioMailDesignList | null; list: StudioMailDesignList } | null>(null)
  const list = answered && answered.after === value ? answered.list : value
  const [said, setSaid] = useState('')
  const [open, setOpen] = useState<'new' | 'front' | StudioMailDesignFront | null>(null)
  const isOff = useWhileOn(error, orgId)
  if (isOff) return isOff
  const openIt = (what: NonNullable<typeof open>) => { setSaid(''); setOpen(what) }
  const done = (next: StudioMailDesignList, words: string) => { setAnswered({ after: value, list: next }); setOpen(null); setSaid(words) }
  return (
    <SettingsColumn>
      <div data-mail-designs={list?.designs.length} data-ready={list ? '' : undefined}>
        <SettingsPageHeading title={t('web.settings.mailDesigns.title')}>{t('studio.mailDesigns.intro')}</SettingsPageHeading>
      </div>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!list && error === null && <LoadingRows label={t('studio.mailDesigns.reading')} />}
      <SaidHere isResult>{said && <p dir="auto" className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm wrap-anywhere" data-designs-said="">{said}</p>}</SaidHere>
      {list && (
        <>
          {list.mayWrite && !list.key && <Notice tone="info"><span data-no-key="">{t('studio.mailDesigns.refused.noKey')} <ShellLink href={mailDesignKeyPath(slug)} className={`${LINK} underline underline-offset-2`}>{t('studio.releases.need.key.link')}</ShellLink></span></Notice>}
          <SettingsSection id="mail-designs" title={t('studio.mailDesigns.list.title')}>
            {list.designs.length === 0 ? <p className="text-label-sm text-secondary" data-no-designs="">{t(list.mayWrite ? 'studio.mailDesigns.list.none' : 'studio.mailDesigns.list.noneOthers')}</p> : <Designs designs={list.designs} slug={slug} />}
            {list.mayWrite && (list.designs.length < list.limit
              ? <PrimaryButton className="w-fit" onClick={() => openIt('new')} data-design-new="">{t('studio.mailDesigns.new.press')}</PrimaryButton>
              : <p className="text-label-sm text-secondary">{t('studio.mailDesigns.refused.tooMany', { most: formatNumber(list.limit) })}</p>)}
          </SettingsSection>
          <SettingsSection id="mail-fronts" title={t('studio.mailDesigns.fronts.title')}>
            <p className="text-label-sm text-secondary">{t('studio.mailDesigns.fronts.about')}</p>
            {list.fronts.length === 0 ? <p className="text-label-sm" data-no-fronts="">{t('studio.mailDesigns.fronts.none')}</p> : <Fronts fronts={list.fronts} mayWrite={list.mayWrite} onRemove={openIt} />}
            {list.mayWrite && list.fronts.length < L.fronts && <SecondaryButton className="w-fit" onClick={() => openIt('front')} data-front-new="">{t('studio.mailDesigns.fronts.press')}</SecondaryButton>}
          </SettingsSection>
          {open === 'new' && <NewDesign client={client} orgId={orgId} designs={list.designs} onClose={() => setOpen(null)} onMade={(id) => leadOn(mailDesignPath(slug, id))} />}
          {open === 'front' && <NewFront client={client} orgId={orgId} onClose={() => setOpen(null)} onDone={(next, address) => done(next, t('studio.mailDesigns.fronts.allowed', { address }))} />}
          {open !== null && typeof open === 'object' && <RemoveFront client={client} orgId={orgId} front={open} onRefused={again} onClose={() => setOpen(null)} onDone={(next) => done(next, t('studio.mailDesigns.fronts.removed', { address: open.address }))} />}
        </>
      )}
    </SettingsColumn>
  )
}

const stateOf = ({ number, waiting, hasDraft }: StudioMailDesignInfo): 'waiting' | 'draft' | 'changed' | 'used' => (waiting !== null ? 'waiting' : number === null ? 'draft' : hasDraft ? 'changed' : 'used')
const TONES = { used: 'bg-success-tint text-success', changed: 'bg-info-tint text-info', waiting: 'bg-info-tint text-info', draft: 'bg-fill-selected text-secondary' } as const

function Designs({ designs, slug }: { designs: readonly StudioMailDesignInfo[]; slug: string }) {
  const { t } = useTranslation()
  return (
    <div className="min-w-0 overflow-x-auto" role="region" aria-labelledby="mail-designs" tabIndex={0}>
      <table className="w-full min-w-[36rem] border-collapse text-label-sm">
        <thead><tr className="border-b border-border text-secondary">{COLUMNS.map((column) => <th key={column} scope="col" className={`${CELL} font-medium`}>{t(column)}</th>)}</tr></thead>
        <tbody>
          {designs.map((design) => {
            const { id, name, title, number, waiting, colours, changed } = design
            const state = stateOf(design)
            return (
              <tr key={id} className="border-b border-border last:border-b-0" data-design-row={name} data-state={state}>
                <th scope="row" className={`${CELL} font-medium`}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span aria-hidden="true" className="inline-flex shrink-0 overflow-hidden rounded border border-border forced-color-adjust-none"><span className="size-4" style={{ backgroundColor: colours.header }} /><span className="size-4" style={{ backgroundColor: colours.button }} /></span>
                    <ShellLink href={mailDesignPath(slug, id)} className={`${LINK} min-w-0 wrap-anywhere max-md:py-2.5`}><span dir="auto">{title}</span></ShellLink>
                  </span>
                </th>
                <td className={CELL}><code className="font-mono wrap-anywhere">{name}</code></td>
                <td className={CELL}><span className={`inline-block rounded-full px-2 py-0.5 font-medium ${TONES[state]}`}>{t(`studio.mailDesigns.list.is.${state}`, { number: formatNumber(waiting ?? number ?? 1) })}</span></td>
                <td className={`${CELL} text-secondary`}><span dir="auto">{t('studio.mailDesigns.list.by', { name: nameOr(t, changed.by), time: formatDateTime(changed.at) })}</span></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Fronts({ fronts, mayWrite, onRemove }: { fronts: readonly StudioMailDesignFront[]; mayWrite: boolean; onRemove(front: StudioMailDesignFront): void }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex min-w-0 flex-col">
      {fronts.map((front) => (
        <li key={front.address} className="flex min-w-0 flex-wrap items-start justify-between gap-3 border-b border-border py-2.5 text-label-sm last:border-b-0" data-front={front.address}>
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
            <span dir="ltr" className="font-medium wrap-anywhere">{front.address}</span>
            <span dir="auto" className="wrap-anywhere">{front.reason}</span>
            <span dir="auto" className="text-secondary wrap-anywhere">{t('studio.mailDesigns.fronts.by', { name: nameOr(t, front.added.by), time: formatDateTime(front.added.at) })}{front.usedBy.length > 0 && ` ${t('studio.mailDesigns.fronts.usedBy', { designs: formatList(front.usedBy) })}`}</span>
          </div>
          {mayWrite && <SecondaryButton className={SMALL} aria-label={t('studio.mailDesigns.fronts.removeOf', { address: front.address })} onClick={() => onRemove(front)} data-front-remove="">{t('studio.mailDesigns.fronts.remove')}</SecondaryButton>}
        </li>
      ))}
    </ul>
  )
}

// ── dialogs ──────────────────────────────────────────────────────────────────

interface DialogProps { client: StudioClient; orgId: string; onClose(): void }

function NewDesign({ client, orgId, designs, onClose, onMade }: DialogProps & { designs: readonly StudioMailDesignInfo[]; onMade(id: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { fields, type, forget } = useUnsentFields(`mail-design-new.${orgId}`, { title: '', name: '', from: '' })
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, designProblem)
  const once = useOnce()
  const title = fields.title.trim()
  const name = fields.name.trim() || plainName(title, 64)
  const isWrongName = title !== '' && !StudioMailDesignName.safeParse(name).success
  const isTaken = designs.some((one) => one.name === name)
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="mail-design-new" title={t('studio.mailDesigns.new.title')} busy={busy !== null} wide onClose={close}
      onSubmit={() => {
        setTouched(true)
        if (title === '' || isWrongName || isTaken) return
        void run('new', async () => {
          const body = { title, name, ...(designs.some((one) => one.id === fields.from) && { from: fields.from }) }
          const { info } = await once(body, (idempotencyKey) => client.call('studio.mailDesigns.create', { params: { orgId }, body }, { idempotencyKey }))
          forget()
          onMade(info.id)
        })
      }}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-design-make="">{t(busy ? 'studio.mailDesigns.new.busy' : 'studio.mailDesigns.new.press')}</PrimaryButton></>}
    >
      <TextField id={`${id}-title`} label={t('studio.mailDesigns.name')} hint={t('studio.mailDesigns.nameHint')} value={fields.title} maxLength={L.title} autoComplete="off" disabled={busy !== null} error={isTouched && title === '' ? t('studio.mailDesigns.nameMissing') : null} onChange={(event) => type('title', event.target.value)} />
      <TextField id={`${id}-name`} label={t('studio.mailDesigns.new.id')} hint={t('studio.mailDesigns.new.idHint')} placeholder={name} value={fields.name} maxLength={64} dir="ltr" autoComplete="off" spellCheck={false} disabled={busy !== null} error={isTaken ? t('studio.mailDesigns.refused.nameTaken') : isWrongName ? t('studio.mailDesigns.new.idWrong') : null} onChange={(event) => type('name', event.target.value)} />
      {designs.length > 0 && (
        <Labelled id={`${id}-from`} label={t('studio.mailDesigns.new.from')}>
          <select id={`${id}-from`} value={fields.from} disabled={busy !== null} onChange={(event) => type('from', event.target.value)} className={`${FIELD} h-9 w-full text-label-sm max-md:h-11`}>
            <option value="">{t('studio.mailDesigns.new.plain')}</option>
            {designs.map((one) => <option key={one.id} value={one.id}>{one.title}</option>)}
          </select>
        </Labelled>
      )}
      <Refused error={error} problemOf={designProblem} stays />
    </SettingsDialog>
  )
}

function NewFront({ client, orgId, onClose, onDone }: DialogProps & { onDone(list: StudioMailDesignList, address: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  // allowing a page can ask for a new sign-in, which leaves the page
  const { fields, type, forget } = useUnsentFields(`mail-front-new.${orgId}`, { address: '', reason: '' })
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, designProblem)
  const [address, reason] = [fields.address.trim(), fields.reason.trim()]
  const problem = address === '' ? t('studio.mailDesigns.fronts.addressMissing') : frontPageProblem(address)
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="mail-front-new" title={t('studio.mailDesigns.fronts.newTitle')} description={t('studio.mailDesigns.fronts.newAbout')} busy={busy !== null} wide onClose={close}
      onSubmit={() => {
        setTouched(true)
        if (problem !== null || reason === '') return
        void run('front', async () => {
          const next = await client.call('studio.mailDesigns.allowFront', { params: { orgId }, body: { address, reason } })
          forget()
          onDone(next, address)
        })
      }}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-front-allow="">{t(busy ? 'studio.mailDesigns.fronts.allowing' : 'studio.mailDesigns.fronts.allow')}</PrimaryButton></>}
    >
      <TextField id={`${id}-address`} type="url" label={t('studio.mailDesigns.fronts.address')} hint={t('studio.mailDesigns.fronts.addressHint')} value={fields.address} maxLength={L.address} autoComplete="off" spellCheck={false} disabled={busy !== null} error={isTouched ? problem : null} onChange={(event) => type('address', event.target.value)} />
      <WordsField name="front-reason" label={t('studio.mailDesigns.fronts.reason')} hint={t('studio.mailDesigns.fronts.reasonHint')} value={fields.reason} maxLength={L.reason} disabled={busy !== null} isMissing={isTouched && reason === ''} onChange={(text) => type('reason', text)} />
      <Refused error={error} problemOf={designProblem} stays />
    </SettingsDialog>
  )
}

function RemoveFront({ client, orgId, front, onRefused, onClose, onDone }: DialogProps & { front: StudioMailDesignFront; onRefused(): void; onDone(list: StudioMailDesignList): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep(onRefused, designProblem)
  const isUsed = front.usedBy.length > 0
  return (
    <SettingsDialog
      name="mail-front-remove" title={t('studio.mailDesigns.fronts.removeTitle')} busy={busy !== null} onClose={onClose}
      onSubmit={() => { if (!isUsed) void run('remove', async () => onDone(await client.call('studio.mailDesigns.removeFront', { params: { orgId }, body: { address: front.address } }))) }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton>{!isUsed && <PrimaryButton type="submit" disabled={busy !== null} data-front-sure="">{t('studio.mailDesigns.fronts.remove')}</PrimaryButton>}</>}
    >
      <p dir="ltr" className="text-label-sm font-medium wrap-anywhere">{front.address}</p>
      <p dir="auto" className="text-label-sm wrap-anywhere" data-front-used={isUsed}>{isUsed ? t('studio.mailDesigns.fronts.stillUsed', { designs: formatList(front.usedBy) }) : t('studio.mailDesigns.fronts.removeAbout')}</p>
      <Refused error={error} problemOf={designProblem} stays />
    </SettingsDialog>
  )
}

export default function DesignsPage() {
  const { orgId, slug } = useCurrentOrg()
  const state = useFlagOffByDefault('studio.gaps.flw', orgId)
  const isKey = new URLSearchParams(useShellSearch()).get('page') === 'key'
  if (state === 'wait') return <SettingsColumn><SettingsTableSkeleton /></SettingsColumn>
  if (state !== 'on') return <FeatureDisabledPage flag="studio.gaps.flw" />
  const View = isKey ? KeyOfDesigns : DesignsView
  return <View key={orgId} client={platform} orgId={orgId} slug={slug} />
}
