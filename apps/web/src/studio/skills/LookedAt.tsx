/**
 * What the look at a skill has found (LIB-2), and the approval below it. What stands out, such as a key or a hidden order, is confirmed one by
 * one: nobody approves it without having seen it, and the service asks for the same.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Info, ShieldAlert, TriangleAlert, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SKILL_LIMITS, type StudioSkill, type StudioSkillFile, type StudioSkillNotice } from '@nexgile/platform-client'
import { formatBytes, formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { useOnce } from '../once'
import { textOf } from '../project/name'
import { useStep, WordsField } from '../release/parts'
import { useUnsentText } from '../unsent'
import { Refused } from './parts'
import { markedCodes, noticeGroups, noticeWords, skillProblem, type NoticeCode, type NoticeGroup } from './skill-words'

/** Places that a line names. The rest is counted. */
const MOST_PLACES = 10
/** Programs that have a line of their own. */
const MOST_PROGRAMS = 5

const Line = ({ icon: Icon, look, children, ...props }: { icon: LucideIcon; look: string; children: ReactNode } & Record<`data-${string}`, unknown>) => (
  <li className="flex min-w-0 items-start gap-2 text-label" {...props}><Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} /><div className="min-w-0 flex-1 wrap-anywhere">{children}</div></li>
)
const GOOD = 'text-success'

/** The kinds that the second line speaks of. */
const HIDES: ReadonlySet<NoticeCode> = new Set(['secret', 'address', 'unseen_sign', 'unseen_text', 'coded', 'wrong_order', 'wants_all'])

/** Where it stands. Without `pathOf`, only its name and line. */
function Places({ places, pathOf }: { places: NoticeGroup['places']; pathOf: ((file: string, line: number | undefined) => string) | null }) {
  const { t } = useTranslation()
  return (
    <span className="block text-label-sm text-secondary">
      {places.slice(0, MOST_PLACES).map(({ file, line }, index) => {
        const name = line === undefined ? written(file) : t('studio.canvas.place', { file: written(file), line: formatNumber(line) })
        return <span key={index}>{index > 0 && ' · '}{pathOf ? <ShellLink href={pathOf(file, line)} dir="ltr" className={`${LINK} inline-flex min-h-6 items-center wrap-anywhere`} data-notice-place="">{name}</ShellLink> : <bdi dir="ltr">{name}</bdi>}</span>
      })}
      {places.length > MOST_PLACES && <span> · {t('studio.asFile.more', { count: places.length - MOST_PLACES, number: formatNumber(places.length - MOST_PLACES) })}</span>}
    </span>
  )
}

export interface FoundLinesProps {
  list: ReadonlyArray<Pick<StudioSkillFile, 'path' | 'isProgram' | 'runsIn'>>
  /** How many files there are, where their list is not at hand (BLD-7). Null: another place says it. */
  count?: number | null
  sizeBytes: number
  notices: readonly StudioSkillNotice[]
  pathOf?: (file: string, line: number | undefined) => string
  /** The name of the skill, where several stand on one page. */
  of?: string
  /** The marked kinds that the person has confirmed. Without it, nothing is to be confirmed here. */
  seen?: { codes: ReadonlySet<NoticeCode>; onSee(code: NoticeCode, isSeen: boolean): void; disabled: boolean }
}

/** The lines of the look: how much it is, what is fine, what stands out, and what its programs do. */
export function FoundLines({ list, count = list.length, sizeBytes, notices, pathOf, of, seen }: FoundLinesProps) {
  const { t } = useTranslation()
  const id = useId()
  const groups = noticeGroups(notices)
  const codes = new Set(notices.map(({ code }) => code))
  const programs = list.filter(({ runsIn }) => runsIn !== null)
  const size = count === null ? null : t('studio.skills.look.size', { count, number: formatNumber(count), size: formatBytes(sizeBytes) })
  // The kinds that name a name can stand in several lines, and are confirmed once
  const asked = new Set<NoticeCode>()
  return (
    <ul role="list" aria-label={of} className="flex min-w-0 flex-col gap-2.5" data-skill-look={groups.length}>
      {size !== null && <Line icon={Check} look={GOOD}>{codes.has('program_elsewhere') ? size : t('studio.skills.look.noneElsewhere', { size })}</Line>}
      {![...HIDES].some((code) => codes.has(code)) && <Line icon={Check} look={GOOD} data-look-clean="">{t('studio.skills.look.clean')}</Line>}
      {groups.map((group, index) => {
        const { code, isMarked, places } = group
        const asks = seen && isMarked && !asked.has(code)
        asked.add(code)
        return (
          <Line key={index} icon={isMarked ? ShieldAlert : Info} look={isMarked ? 'text-destructive' : 'text-accent'} data-notice={code} data-notice-marked={isMarked || undefined}>
            <span id={`${id}-${index}`} className={isMarked ? 'font-medium' : ''}>{isMarked && <span className="text-destructive">{t('studio.skills.look.marked')} </span>}{noticeWords(t, group)}</span>
            <Places places={places} pathOf={pathOf ?? null} />
            {asks && (
              <label className="mt-1 inline-flex min-h-7 items-center gap-2 text-label-sm">
                <input type="checkbox" aria-describedby={`${id}-${index}`} checked={seen.codes.has(code)} disabled={seen.disabled} onChange={({ target }) => seen.onSee(code, target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-notice-seen={code} />{t('studio.skills.look.seen')}
              </label>
            )}
          </Line>
        )
      })}
      {programs.slice(0, programs.length > MOST_PROGRAMS ? 0 : MOST_PROGRAMS).map(({ path, runsIn }) => (
        <Line key={path} icon={TriangleAlert} look="" data-look-program={path}><bdi dir="ltr">{written(path.split('/').at(-1)!)}</bdi> {t(runsIn === 'python' ? 'studio.skills.look.runsPython' : 'studio.skills.look.runsJavaScript')}</Line>
      ))}
      {programs.length > MOST_PROGRAMS && <Line icon={TriangleAlert} look="" data-look-program={programs.length}>{t('studio.skills.look.runsMany', { count: programs.length, number: formatNumber(programs.length) })}</Line>}
    </ul>
  )
}

export function LookedAt({ client, of: { skill, shown }, pathOf, onChanged, children }: { client: StudioClient; of: StudioSkill; pathOf(file: string, line: number | undefined): string; onChanged(next: StudioSkill | null): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [codes, setCodes] = useState<ReadonlySet<NoticeCode>>(new Set())
  const [isRefusing, setIsRefusing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(() => onChanged(null), skillProblem)
  const userId = useKnownSession().session?.user.id
  const { version, mayDecide, writtenBy, decidedBy, decidedAt, state, reason, notices } = shown
  const params = { orgId, textId: skill.id, version }
  const missing = markedCodes(notices).filter((code) => !codes.has(code))
  const approve = () => void run('approve', async () => {
    const body = { decision: 'approve' as const, seen: [...codes] }
    onChanged(await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.skills.decide', { params, body }, { idempotencyKey })))
  })
  const who = decidedBy?.name || t('studio.changes.maker.nobody')
  const words = mayDecide === 'yes' ? null
    : mayDecide === 'own_work' ? t('studio.skills.decide.ownWork') : mayDecide === 'no_right' ? t('studio.skills.decide.noRight') : mayDecide === 'overtaken' ? t('studio.skills.decide.overtaken')
    : decidedAt === null ? t('studio.skills.decide.before') : t(state === 'refused' ? 'studio.skills.decide.refusedBy' : 'studio.skills.decide.approvedBy', { name: who, time: formatDateTime(decidedAt) })
  return (
    <section aria-labelledby={id} className={CARD} data-skill-decide={mayDecide}>
      <h3 id={id} className={SECTION_TITLE}>{t('studio.skills.look.title')}</h3>
      <FoundLines list={shown.list} sizeBytes={shown.sizeBytes} notices={notices} pathOf={pathOf} seen={mayDecide === 'yes' ? { codes, disabled: busy !== null, onSee: (code, isSeen) => setCodes(new Set(isSeen ? [...codes, code] : [...codes].filter((one) => one !== code))) } : undefined} />
      <SaidHere isResult>{words !== null && <p className="text-label-sm text-secondary" data-skill-decided="">{words}</p>}</SaidHere>
      {reason !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere" data-skill-reason="">{written(reason)}</blockquote>}
      <Refused error={error} />
      {children}
      {mayDecide === 'yes' && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <PrimaryButton onClick={approve} disabled={busy !== null || missing.length > 0} aria-describedby={`${id}-who`} data-skill-approve="">{t('studio.skills.decide.approve', { version: formatNumber(version) })}</PrimaryButton>
          <SecondaryButton onClick={() => setIsRefusing(true)} disabled={busy !== null} data-skill-refuse="">{t('studio.skills.decide.refuse')}</SecondaryButton>
          <p id={`${id}-who`} className="text-label-sm text-secondary">{missing.length > 0 ? t('studio.skills.decide.seeFirst', { count: missing.length, number: formatNumber(missing.length) }) : t(writtenBy?.id === userId ? 'studio.skills.decide.alone' : 'studio.skills.decide.somebodyElse')}</p>
        </div>
      )}
      {isRefusing && <RefuseDialog client={client} params={params} onClose={() => setIsRefusing(false)} onDone={(next) => { setIsRefusing(false); onChanged(next) }} />}
    </section>
  )
}

function RefuseDialog({ client, params, onClose, onDone }: { client: StudioClient; params: { orgId: string; textId: string; version: number }; onClose(): void; onDone(next: StudioSkill): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useUnsentText(`skills.refuse.${params.textId}.${params.version}`)
  const [isMissing, setIsMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, skillProblem)
  const refuse = () => {
    const said = textOf(reason)
    setIsMissing(said === '')
    if (said === '') return
    const body = { decision: 'refuse' as const, reason: said }
    void run('refuse', async () => {
      const next = await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.skills.decide', { params, body }, { idempotencyKey }))
      setReason('')
      onDone(next)
    })
  }
  return (
    <SettingsDialog
      name="studio-skill-refuse" title={t('studio.skills.refuse.title', { version: formatNumber(params.version) })} wide busy={busy !== null} onClose={onClose} onSubmit={refuse}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.skills.refuse.button')}</PrimaryButton></>}
    >
      <WordsField name="skill-reason" label={t('studio.skills.refuse.reason')} hint={t('studio.skills.refuse.hint')} value={reason} maxLength={STUDIO_SKILL_LIMITS.reason} isMissing={isMissing} disabled={busy !== null} onChange={(text) => { setReason(text); setIsMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
