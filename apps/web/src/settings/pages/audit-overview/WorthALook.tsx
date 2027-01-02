/** What is unusual in the time above the audit log (SEE-6), each with why, and with who has seen it. It never says that somebody did something wrong. */
import { type FormEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye } from 'lucide-react'
import { AUDIT_LOOK_KINDS, AUDIT_OVERVIEW_LIMITS, type AuditLook, type AuditLooks, firstLooks, lookWords, memberAllows } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { codeOf, detailString, reasonOf } from '../../../shell/errors'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import { sessionStore } from '../../../shell/session'
import { useUnsentText } from '../../../studio/unsent'
import type { AuditFilterValues } from '../../audit-filters'
import { LoadFailed } from '../../components/LoadFailed'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsDialog } from '../../components/SettingsDialog'
import { SettingsTableSkeleton } from '../../components/SettingsLoading'
import type { useLoaded } from '../../components/use-loaded'
import { settingsProblem } from '../../settings-errors'
import { useKept } from './use-kept'
import { KEY, lookFilters, momentWords, wordsOfLooks } from './words'

const FIRST = AUDIT_LOOK_KINDS.length
const TONES = { unusual: 'bg-info-tint text-info', told: 'bg-sunken text-secondary', stopped: 'bg-destructive-tint text-destructive' } as const
const COLUMNS = { what: 'w-[42%]', why: 'w-[32%]', seen: '' } as const
const BUTTON = '!min-h-8 whitespace-nowrap !px-3 !py-1 !text-label-sm'

export interface WorthALookProps {
  orgId: string
  loaded: ReturnType<typeof useLoaded<AuditLooks>>
  /** The whole time that was asked for begins here. */
  from: string
  /** Shows what a line is about in the list, and nothing else. */
  onShow(filters: Partial<AuditFilterValues>): void
}

export function WorthALook({ orgId, loaded, from, onShow }: WorthALookProps) {
  const { t } = useTranslation()
  const id = useId()
  const { data, isOld, error } = useKept(loaded.state)
  const [isAll, setAll] = useState(false)
  const [open, setOpen] = useState<AuditLook | null>(null)
  /** The lines that this page worked on: they stay where they are when the others are hidden. */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const keep = (look: AuditLook) => setKept((others) => new Set([...others, look.id]))
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const org = useOptionalCurrentOrg()
  const mayAll = org !== null && memberAllows(org, 'org.update')
  const me = sessionStore.snapshot().session?.user.id
  const words = wordsOfLooks(t)
  const unsee = (look: AuditLook) => {
    setProblem(null)
    keep(look)
    platform.call('audit.look.unsee', { params: { orgId }, body: { id: look.id } }).then(
      () => {
        setSaid(t(`${KEY}.look.saidUnseen`))
        loaded.refresh()
      },
      (caught: unknown) => {
        const { key, values, silent } = settingsProblem(caught)
        if (!silent) setProblem(t(codeOf(caught) === 'forbidden' ? `${KEY}.look.dialog.notYours` : key, values))
        loaded.refresh()
      },
    )
  }
  const items = data ? (isAll ? data.items : firstLooks(data.items, FIRST, kept)) : []
  return (
    <SettingsCard icon={Eye} id={id} title={t(`${KEY}.look.title`)} subtitle={t(`${KEY}.look.intro`)}>
      {error !== null && <LoadFailed error={error} onRetry={loaded.reload} name="audit-look" />}
      {data === null && error === null && <SettingsTableSkeleton />}
      <p role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden" data-audit-look-said="">{said}</p>
      {problem && <Notice>{problem}</Notice>}
      {data && (
        <div aria-busy={isOld || undefined} className={`flex min-w-0 flex-col gap-3 ${isOld ? 'opacity-60' : ''}`} data-audit-looks={data.items.length} data-ready={isOld ? undefined : ''}>
          {Date.parse(data.from) > Date.parse(from) && <p className="text-label-sm text-secondary" data-audit-look-from="">{t(`${KEY}.look.onlyLast`, { days: formatNumber(AUDIT_OVERVIEW_LIMITS.lookDays), from: formatDate(data.from) })}</p>}
          {items.length === 0 ? (
            <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-audit-look-none="">
              <p>{t(`${KEY}.look.none`)}</p>
              <p className="text-secondary">{t(`${KEY}.look.noneHint`)}</p>
            </div>
          ) : (
            <table className="w-full border-collapse text-start text-label-sm max-md:block" aria-labelledby={id}>
              <thead className="max-md:sr-only"><tr className="text-secondary">{(['what', 'why', 'seen'] as const).map((column) => <th key={column} scope="col" className={`px-2 py-2 text-start font-normal ${COLUMNS[column]}`}>{t(`${KEY}.look.column.${column}`)}</th>)}</tr></thead>
              <tbody className="max-md:block">
                {items.map((look) => {
                  const { what, why, tone } = lookWords(look, words)
                  const filters = lookFilters(look)
                  const { seen } = look
                  return (
                    <tr key={look.id} className="border-t border-border max-md:flex max-md:flex-col max-md:items-start max-md:gap-1.5 max-md:py-3" data-audit-look={look.kind} data-look-id={look.id} data-seen={seen ? '' : undefined}>
                      <td className="min-w-0 px-2 py-2 align-middle wrap-anywhere max-md:p-0">
                        {filters === null ? <bdi>{what}</bdi> : (
                          <button type="button" onClick={() => onShow(filters)} aria-label={t(`${KEY}.look.inList`, { what })} title={t(`${KEY}.look.inList`, { what })} className="min-h-6 rounded-sm text-start underline decoration-border underline-offset-4 hover:decoration-current focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-look-show="">
                            <bdi>{what}</bdi>
                          </button>
                        )}
                      </td>
                      <td className="min-w-0 px-2 py-2 align-middle max-md:p-0"><span className={`inline-block rounded-xl px-2 py-0.5 text-label-sm font-medium wrap-anywhere ${TONES[tone]}`} data-look-why="">{why}</span></td>
                      <td className="min-w-0 px-2 py-2 align-middle max-md:p-0">
                        {seen === null ? <SecondaryButton onClick={() => { setSaid(''); keep(look); setOpen(look) }} aria-label={t(`${KEY}.look.seeOf`, { what })} className={BUTTON} data-look-see="">{t(`${KEY}.look.see`)}</SecondaryButton> : (
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <span dir="auto" className="min-w-0 rounded-md bg-sunken px-2 py-0.5 text-foreground/80 wrap-anywhere" title={momentWords(seen.at)} data-look-seen="">{t(`${KEY}.look.seenBy`, { name: seen.by === null ? t(`${KEY}.look.gone`) : (seen.by.name ?? t(`${KEY}.look.gone`)), note: seen.note })}</span>
                            {(mayAll || seen.by?.id === me) && (
                              <button type="button" onClick={() => unsee(look)} aria-label={t(`${KEY}.look.unseeOf`, { what })} className="min-h-6 rounded-sm px-1 text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-look-unsee="">{t(`${KEY}.look.unsee`)}</button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
          {data.items.length > FIRST && (
            <SecondaryButton onClick={() => setAll(!isAll)} aria-expanded={isAll} className={`${BUTTON} self-start`} data-look-all="">
              {isAll ? t(`${KEY}.look.showFewer`) : t(`${KEY}.look.showAll`, { count: data.items.length, number: formatNumber(data.items.length) })}
            </SecondaryButton>
          )}
          {data.more > 0 && (isAll || data.items.length <= FIRST) && <p className="text-label-sm text-secondary">{t(`${KEY}.look.more`, { count: data.more })}</p>}
        </div>
      )}
      {open && (
        <SeenDialog
          key={open.id} orgId={orgId} look={open} what={lookWords(open, words).what} onClose={() => setOpen(null)} onChanged={loaded.refresh}
          onSaved={() => {
            setOpen(null)
            setSaid(t(`${KEY}.look.saidSeen`))
            loaded.refresh()
          }}
        />
      )}
    </SettingsCard>
  )
}

/** The note stays in the tab until it is saved: also when saving fails, when somebody else was faster, and when the session ends in between. */
function SeenDialog({ orgId, look, what, onClose, onSaved, onChanged }: { orgId: string; look: AuditLook; what: string; onClose(): void; onSaved(): void; onChanged(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [note, setNote] = useUnsentText(`audit-look.${look.id}`)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [isMissing, setMissing] = useState(false)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setMissing(!note.trim())
    if (!note.trim()) {
      document.getElementById(`${id}-note`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    platform.call('audit.look.see', { params: { orgId }, body: { id: look.id, note: note.trim() } }).then(
      () => {
        setNote('')
        onSaved()
      },
      (caught: unknown) => {
        setBusy(false)
        const isAlready = reasonOf(caught) === 'seen_already'
        const { key, values, silent, retryAfterSeconds } = settingsProblem(caught)
        if (isAlready) setProblem(t(`${KEY}.look.dialog.already`, { name: detailString(caught, 'by') ?? t(`${KEY}.look.somebody`) }))
        else if (codeOf(caught) === 'not_found') setProblem(t(`${KEY}.look.dialog.gone`))
        else if (!silent) setProblem(retryAfterSeconds === undefined && codeOf(caught) !== 'forbidden' ? t(`${KEY}.look.dialog.failed`) : t(key, values))
        if (isAlready) onChanged()
      },
    )
  }
  return (
    <SettingsDialog
      name="audit-look-seen" title={t(`${KEY}.look.dialog.title`)} description={<p dir="auto" className="wrap-anywhere">{what}</p>} busy={busy} onClose={onClose} onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(`${KEY}.look.dialog.cancel`)}</SecondaryButton>
          <PrimaryButton type="submit" aria-disabled={busy} data-look-save="">{t(`${KEY}.look.dialog.save`)}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className="text-label-sm font-medium">{t(`${KEY}.look.dialog.note`)}</label>
        <textarea
          id={`${id}-note`} autoFocus dir="auto" rows={3} value={note} readOnly={busy} maxLength={AUDIT_OVERVIEW_LIMITS.note} aria-invalid={isMissing || undefined} aria-describedby={`${isMissing ? `${id}-missing ` : ''}${id}-hint`} data-look-note=""
          onChange={(event) => { setNote(event.target.value); setMissing(false) }}
          className="min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 py-1.5 text-label-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {isMissing && <p id={`${id}-missing`} className="text-label-sm text-destructive">{t(`${KEY}.look.dialog.noteMissing`)}</p>}
        <p id={`${id}-hint`} className="text-caption text-secondary">{t(`${KEY}.look.dialog.noteHint`, { max: formatNumber(AUDIT_OVERVIEW_LIMITS.note) })}</p>
      </div>
      {problem && <Notice>{problem}</Notice>}
    </SettingsDialog>
  )
}
