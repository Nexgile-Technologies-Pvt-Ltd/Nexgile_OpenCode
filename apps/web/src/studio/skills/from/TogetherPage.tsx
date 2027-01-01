/**
 * Skills that came in with one press, `/o/:orgSlug/studio/skills/:textId/together` (BLD-7): a second person looks at each and decides about all of them, or
 * about those that they choose. What stands out is confirmed for its own skill: nobody approves twenty without having seen the one with a hidden order.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_SKILL_LIMITS, type StudioSkillsDecide, type StudioSkillsTogether } from '@nexgile/platform-client'
import { formatDateTime, formatList, formatNumber } from '../../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { detailNumber } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem, SaidHere } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { useOnce } from '../../once'
import { studioSkillPath, studioSkillsPath } from '../../paths'
import { textOf } from '../../project/name'
import { useStep, WordsField } from '../../release/parts'
import { keepUnsent, useUnsentText } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { FoundLines } from '../LookedAt'
import { Refused } from '../parts'
import { markedCodes, skillProblem, type NoticeCode } from '../skill-words'
import { shortCommit } from './from-words'
import { LookTable, type LookRow } from './LookTable'

type Waiting = StudioSkillsTogether['skills'][number]
const NONE: ReadonlySet<NoticeCode> = new Set()

function RefuseDialog({ place, count, busy, error, onClose, onRefuse }: { /** Where the words are kept until they are sent. */ place: string; count: number; busy: boolean; error: unknown; onClose(): void; onRefuse(reason: string): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useUnsentText(place)
  const [isMissing, setMissing] = useState(false)
  const send = () => {
    const said = textOf(reason)
    setMissing(said === '')
    if (said !== '') onRefuse(said)
  }
  return (
    <SettingsDialog
      name="studio-skills-refuse" title={t('studio.skills.from.together.refuseTitle', { count, number: formatNumber(count) })} wide busy={busy} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-together-refuse-now="">{t('studio.skills.refuse.button')}</PrimaryButton></>}
    >
      <WordsField name="skills-reason" label={t('studio.skills.refuse.reason')} hint={t('studio.skills.refuse.hint')} value={reason} maxLength={STUDIO_SKILL_LIMITS.reason} isMissing={isMissing} disabled={busy} onChange={(text) => { setReason(text); setMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}

function Decide({ client, place, waiting, onDecided }: { client: StudioClient; place: string; waiting: readonly Waiting[]; onDecided(words: string | null): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  /** Those that the person has taken out. All others are decided about. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [seen, setSeen] = useState<ReadonlyMap<string, ReadonlySet<NoticeCode>>>(new Map())
  const [isRefusing, setRefusing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(() => onDecided(null), skillProblem)
  const mine = waiting.filter(({ mayDecide }) => mayDecide === 'yes')
  const chosen = mine.filter(({ id }) => !left.has(id))
  const missing = chosen.map(({ id, name, notices }) => ({ name, count: markedCodes(notices).filter((code) => !(seen.get(id) ?? NONE).has(code)).length })).filter(({ count }) => count > 0)
  const open = missing.reduce((sum, { count }) => sum + count, 0)
  const count = chosen.length
  const decide = (decision: 'approve' | 'refuse', reason = '') => void run(decision, async () => {
    const body: StudioSkillsDecide = { decision, reason, skills: chosen.map(({ id, version }) => ({ id, version, seen: [...(seen.get(id) ?? NONE)] })) }
    await once({ orgId, ...body }, (idempotencyKey) => client.call('studio.skills.decideAll', { params: { orgId }, body }, { idempotencyKey }))
    setRefusing(false)
    keepUnsent(place, null)
    // those that were taken out come next
    setLeft(new Set())
    onDecided(t(decision === 'approve' ? 'studio.skills.from.together.approved' : 'studio.skills.from.together.refused', { count, number: formatNumber(count) }))
  })
  const refusedAt = error === null ? undefined : detailNumber(error, 'at')
  const refused = refusedAt === undefined ? undefined : chosen[refusedAt]
  const isBusy = busy !== null
  const rows = waiting.map((one): LookRow => {
    const { id, name, title, description, version, before, files, programs, sizeBytes, notices, licence, mayDecide } = one
    const may = mayDecide === 'yes'
    const codes = seen.get(id) ?? NONE
    return {
      key: id, name, sentence: title, isTitle: true, files, programs, licence, notices, cannot: false, startsOpen: markedCodes(notices).length > 0,
      tick: may ? { isChosen: !left.has(id), onChange: (isChosen) => setLeft(new Set(isChosen ? [...left].filter((other) => other !== id) : [...left, id])) } : null,
      last: before === null ? t('studio.skills.from.together.state.new') : t('studio.skills.from.together.state.next', { version: formatNumber(version), before: formatNumber(before) }),
      details: (
        <>
          <p dir="auto" className="text-label wrap-anywhere">{written(description)}</p>
          <FoundLines
            of={written(name)} list={[]} count={files} sizeBytes={sizeBytes} notices={notices} pathOf={(file, line) => studioSkillPath(slug, id, { version: String(version), file: file === 'SKILL.md' ? null : file, line: line === undefined ? null : String(line) })}
            seen={may ? { codes, disabled: isBusy, onSee: (code, isSeen) => setSeen(new Map(seen).set(id, new Set(isSeen ? [...codes, code] : [...codes].filter((other) => other !== code)))) } : undefined}
          />
          <ShellLink href={studioSkillPath(slug, id, { version: String(version) })} className={`${LINK} inline-flex min-h-8 items-center self-start`} aria-label={t('studio.skills.from.together.filesOf', { name: written(name) })} data-together-files={name}>{t('studio.skills.from.together.files')}</ShellLink>
        </>
      ),
    }
  })
  const words = mine.length > 0 ? null : waiting.some(({ mayDecide }) => mayDecide === 'own_work') ? t('studio.skills.from.together.ownWork') : t('studio.skills.from.together.noRight')
  return (
    <>
      <LookTable caption={t('studio.skills.from.together.title')} lastColumn={t('studio.skills.from.together.column.version')} rows={rows} disabled={isBusy} onAll={(isChosen) => setLeft(new Set(isChosen ? [] : mine.map(({ id }) => id)))} toOpen={refused?.id ?? null} />
      {words !== null && <p className="text-label-sm" data-together-words="">{words}</p>}
      {error !== null && !isRefusing && <div className="flex min-w-0 flex-col gap-1">{refused && <p className="text-label-sm font-medium wrap-anywhere">{t('studio.skills.from.about.skill', { name: written(refused.name) })}</p>}<Refused error={error} /></div>}
      {mine.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <PrimaryButton onClick={() => decide('approve')} disabled={isBusy || count === 0 || open > 0} aria-busy={busy === 'approve'} aria-describedby={open > 0 ? 'together-first' : undefined} data-together-approve={count}>{t('studio.skills.from.together.approve', { count, number: formatNumber(count) })}</PrimaryButton>
          <SecondaryButton onClick={() => setRefusing(true)} disabled={isBusy || count === 0} data-together-refuse="">{t('studio.skills.from.together.refuse')}</SecondaryButton>
          {open > 0 && <p id="together-first" className="text-label-sm text-secondary wrap-anywhere" data-together-open={open}>{t('studio.skills.from.together.seeFirst', { count: open, number: formatNumber(open), names: formatList(missing.map(({ name }) => written(name))) })}</p>}
        </div>
      )}
      {isRefusing && <RefuseDialog place={place} count={count} busy={isBusy} error={error} onClose={() => setRefusing(false)} onRefuse={(reason) => decide('refuse', reason)} />}
    </>
  )
}

function OpenTogether({ client, textId }: { client: StudioClient; textId: string }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.skills.from.together.title')
  const { value, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.together', { params: { orgId, textId } }, { signal }), [client, orgId, textId]))
  /** While it is read again after a decision, what was there stays. */
  const known = useRef<StudioSkillsTogether | null>(null)
  if (value) known.current = value
  const [said, setSaid] = useState<string | null>(null)
  const sentence = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (said !== null) sentence.current?.focus() }, [said])
  const off = useWhileOn(error, orgId)
  const now = value ?? (error === null ? known.current : null)
  const waiting = useMemo(() => now?.skills.filter(({ mayDecide }) => mayDecide !== 'decided' && mayDecide !== 'overtaken') ?? [], [now])
  if (off) return off
  const problem = error === null ? null : skillProblem(t, error)
  const from = now?.from
  return (
    <div className={STUDIO_PAGE} data-skills-together={textId} data-ready={value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioSkillsPath(slug)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.skills.back')}</ShellLink>
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.skills.from.together.title')}</h1>
      </header>
      {problem && (problem.isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {!now && error === null && <LoadingRows label={t('studio.skills.from.together.loading')} />}
      {now && (
        <section aria-label={t('studio.skills.from.together.title')} className={CARD}>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-together-from="">
            {from && waiting.length > 0
              ? t('studio.skills.from.together.from', { count: waiting.length, number: formatNumber(waiting.length), repository: written(from.repository), commit: shortCommit(from.commit), name: now.writtenBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(now.writtenAt) })
              : t('studio.skills.from.together.broughtBy', { name: now.writtenBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(now.writtenAt) })}
            {from?.url && <> <a href={from.url} target="_blank" rel="noreferrer noopener" className={`${LINK} underline underline-offset-2`}>{t('studio.skills.from.openCommit')}<span className="sr-only"> {t('studio.skills.source.newTab')}</span></a></>}
          </p>
          <SaidHere isResult>{said !== null && <p ref={sentence} tabIndex={-1} className="text-label font-medium outline-none" data-together-said="">{said}</p>}</SaidHere>
          {waiting.length === 0 ? <p className={said === null ? SECTION_TITLE : 'text-label'} data-together-none="">{t('studio.skills.from.together.none')}</p> : <Decide client={client} place={`skills.together.${textId}`} waiting={waiting} onDecided={(words) => { setSaid(words); again() }} />}
        </section>
      )}
    </div>
  )
}

export default function TogetherPage({ textId, client = platform }: { textId: string; client?: StudioClient }) {
  return <OpenTogether key={`${useCurrentOrg().orgId} ${textId}`} textId={textId} client={client} />
}
