/**
 * Sends an approved version of the organisation's own store to Nexgile for the check (LIB-4). What the program finds stands in the form with the way to the place, and nothing that was typed is lost.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { INDUSTRIES, type Industry } from '@nexgile/agent-spec/app-store'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_GIVEN_LICENCES, STUDIO_GIVEN_LIMITS, type StudioGivenLicence, type StudioGiving, type StudioGivingProject, type StudioStoreEntry } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { studioStoreEntryPath, studioStorePath } from '../../paths'
import { textOf } from '../../project/name'
import { FIELD, LABEL, useStep, WordsField } from '../../release/parts'
import { isTyped, keepUnsent, unsentOf } from '../../unsent'
import { INDUSTRY_WORDS } from '../store-words'
import { givenProblem, givenRefusalOf, LICENCE_WORDS, STOP_WORDS } from './given-words'
import { Found, GivenRefused } from './parts'

interface SendProps {
  client: StudioClient
  giving: StudioGiving
  /** The one that somebody came with. Null: they choose. */
  entryId: string | null
  onClose(): void
  onSent(project: StudioGivingProject): void
}

type Sendable = StudioStoreEntry & { newest: NonNullable<StudioStoreEntry['newest']> }
const isSendable = (entry: StudioStoreEntry): entry is Sendable => entry.newest !== null && !entry.withdrawn

export function SendDialog(props: SendProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const { client, onClose } = props
  const read = useCallback((signal: AbortSignal) => client.call('studio.store.list', { params: { orgId } }, { signal }), [client, orgId])
  const { value, error, again } = useRead(read)
  const entries = value?.entries.filter(isSendable)
  if (entries && entries.length > 0) return <Form {...props} entries={entries} />
  return (
    <SettingsDialog name="studio-given-send" title={t('studio.gift.send.button')} wide="lg" onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {error !== null ? <Problem error={error} onRetry={again} /> : entries ? <p className="text-label-sm" data-send-none="">{t('studio.gift.send.none')} <ShellLink href={studioStorePath(slug)} className={LINK}>{t('studio.store.back')}</ShellLink></p> : <LoadingRows label={t('studio.store.loading')} />}
    </SettingsDialog>
  )
}

const EVERY = 'every'
type Missing = 'entry' | 'industry' | 'licence' | 'confirmed'

function Form({ client, giving, entryId, entries, onClose, onSent }: SendProps & { entries: readonly Sendable[] }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const place = `gift.send.${orgId}`
  /** What somebody typed before their session ended. */
  const [kept] = useState(() => unsentOf(place, isTyped) ?? {})
  const sentBefore = useCallback((entry: string | undefined) => {
    const project = giving.projects.find((one) => one.entryId === entry && !one.ended)
    return project?.open ?? project?.newest ?? null
  }, [giving])
  const [wanted, setWanted] = useState(() => {
    const first = entryId ?? kept.entry
    return first !== undefined && entries.some((entry) => entry.id === first) ? first : entries.length === 1 ? entries[0]!.id : ''
  })
  const isKept = kept.entry === wanted
  const last = sentBefore(wanted)
  const [industry, setIndustry] = useState<string>(isKept && kept.industry ? kept.industry : last ? last.industry ?? EVERY : '')
  const [licence, setLicence] = useState<string>(isKept && kept.licence ? kept.licence : last?.licence ?? '')
  const [note, setNote] = useState(isKept ? kept.note ?? '' : '')
  const [isConfirmed, setIsConfirmed] = useState(false)
  const [missing, setMissing] = useState<readonly Missing[]>([])
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, givenProblem)
  const entry = entries.find((one) => one.id === wanted)
  const isBusy = busy !== null
  useEffect(() => { keepUnsent(place, wanted === '' && note === '' ? null : { entry: wanted, industry, licence, note }) }, [place, wanted, industry, licence, note])
  // The first field that is missing, in the order of the form
  useEffect(() => {
    if (missing.length > 0) document.getElementById(`${id}-form`)?.querySelector<HTMLElement>('[aria-invalid="true"]:not(fieldset), fieldset[aria-invalid="true"] input')?.focus()
  }, [missing, id])
  const choose = (next: string) => {
    const before = sentBefore(next)
    setWanted(next)
    if (before) { setIndustry(before.industry ?? EVERY); setLicence(before.licence) }
    setIsConfirmed(false)
    setMissing([])
  }
  const close = () => { keepUnsent(place, null); onClose() }
  const send = () => {
    const without: Missing[] = [...(entry ? [] : ['entry' as const]), ...(industry === '' ? ['industry' as const] : []), ...(licence === '' ? ['licence' as const] : []), ...(isConfirmed ? [] : ['confirmed' as const])]
    setMissing(without)
    if (without.length > 0 || !entry) return
    void run('send', async () => {
      const body = { entryId: entry.id, number: entry.newest.number, industry: industry === EVERY ? null : industry as Industry, licence: licence as StudioGivenLicence, note: textOf(note), confirmed: true as const }
      const sent = await once(body, (idempotencyKey) => client.call('studio.giving.send', { params: { orgId }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onSent(sent)
    })
  }
  const refusal = givenRefusalOf(error)
  const without = (field: Missing) => ({ 'aria-required': true, 'aria-invalid': missing.includes(field) || undefined, 'aria-describedby': missing.includes(field) ? `${id}-${field}-missing` : undefined })
  const missed = (field: Missing, words: string) => missing.includes(field) && <p id={`${id}-${field}-missing`} className="text-label-sm text-destructive" data-send-missing={field}>{words}</p>
  return (
    <SettingsDialog
      name="studio-given-send" title={t('studio.gift.send.button')} wide="lg" scrollBody busy={isBusy} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={isBusy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isBusy}>{isBusy ? t('studio.gift.send.busy') : t('studio.gift.send.do')}</PrimaryButton></>}
    >
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.gift.send.about', { name: written(giving.maker) })}</p>
      <div id={`${id}-form`} className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-entry`} className={LABEL}>{t('studio.gift.send.which')}</label>
          <select id={`${id}-entry`} value={wanted} disabled={isBusy} {...without('entry')} onChange={(event) => choose(event.target.value)} className={`${FIELD} h-9 w-full truncate`} data-send-entry="">
            <option value="">{t('studio.gift.choose')}</option>
            {entries.map((one) => <option key={one.id} value={one.id}>{t('studio.gift.titleAndVersion', { title: written(one.newest.title), number: formatNumber(one.newest.number) })}</option>)}
          </select>
          {missed('entry', t('studio.gift.send.whichMissing'))}
          {entry && <p dir="auto" className="line-clamp-4 text-label-sm text-secondary wrap-anywhere">{written(entry.newest.description)}</p>}
          {entry && <ShellLink href={studioStoreEntryPath(slug, entry.id)} className={`self-start ${LINK}`} target="_blank">{t('studio.gift.send.look')}</ShellLink>}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-industry`} className={LABEL}>{t('studio.store.find.industry')}</label>
          <select id={`${id}-industry`} value={industry} disabled={isBusy} {...without('industry')} onChange={(event) => { setIndustry(event.target.value); setMissing([]) }} className={`${FIELD} h-9 w-full`} data-send-industry="">
            <option value="">{t('studio.gift.choose')}</option>
            <option value={EVERY}>{t('studio.gift.send.everyCompany')}</option>
            {INDUSTRIES.map((one) => <option key={one} value={one}>{t(INDUSTRY_WORDS[one].label)}</option>)}
          </select>
          {missed('industry', t('studio.gift.send.industryMissing'))}
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2" disabled={isBusy} role="radiogroup" aria-labelledby={`${id}-licence`} {...without('licence')} data-send-licence="">
          <legend id={`${id}-licence`} className={LABEL}>{t('studio.gift.send.licence')}</legend>
          {STUDIO_GIVEN_LICENCES.map((one) => (
            <label key={one} className="flex min-w-0 cursor-pointer items-start gap-2.5 text-label-sm">
              <input type="radio" name={`${id}-licence`} value={one} checked={licence === one} onChange={() => { setLicence(one); setMissing([]) }} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" />
              <span className="min-w-0"><span className="font-medium">{LICENCE_WORDS[one].name}</span> <span className="block text-secondary">{t(LICENCE_WORDS[one].about)}</span></span>
            </label>
          ))}
          {missed('licence', t('studio.gift.send.licenceMissing'))}
        </fieldset>
        <WordsField name="given-note" label={t('studio.store.note.new')} hint={t('studio.gift.send.noteHint')} value={note} maxLength={STUDIO_GIVEN_LIMITS.note} disabled={isBusy} onChange={setNote} />
        <div className="flex min-w-0 flex-col gap-1">
          <label className="flex min-w-0 cursor-pointer items-start gap-2.5 text-label-sm">
            <input type="checkbox" checked={isConfirmed} disabled={isBusy} {...without('confirmed')} onChange={(event) => { setIsConfirmed(event.target.checked); setMissing([]) }} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-send-confirmed="" />
            <span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.gift.send.confirm', { name: written(giving.maker) })}</span>
          </label>
          {missed('confirmed', t('studio.gift.send.confirmMissing'))}
        </div>
      </div>
      <GivenRefused error={error}>{refusal && entry && <Found places={refusal.places} total={refusal.total} words={STOP_WORDS} name="stops" hrefOf={(file) => studioStoreEntryPath(slug, entry.id, { file })} />}</GivenRefused>
    </SettingsDialog>
  )
}
