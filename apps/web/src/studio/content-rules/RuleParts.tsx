/** What somebody does about one rule of a ready set (SAF-8, GRD-1): answer its question, repair a setting, or say what holds for them. The page of a set and the page "Laws and standards" use the same. */
import { startTransition, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type AreaFactId, asksPerson, findLawSet, isOlderEdition, type LawRule, type LawSetId, mayNotApply, nameOfArea, SET_ANSWERS, SET_LIMITS, type SetAnswer, type SetAnswerWord, type SetRuleState, wantedOf, wordsOfBound, wordsOfRepair, wordsOfRule,
  wordsOfValue,
} from '@nexgile/agent-spec/content-rules'
import type { StudioRuleSetsSeen } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatList, formatNumber, typedNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink } from '../../shell/ShellLink'
import { consolePath } from '../all-runtimes/words'
import { LINK } from '../changes/parts'
import { localDay } from '../findings/words'
import { BADGE } from '../judges/parts'
import { useKeptOpen } from '../kept-place'
import { studioContentRulesPath, studioProjectPath, studioRuntimesPath } from '../paths'
import { LABEL, WordsField } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { type AreaNow, areasNow, consolePageOf, factOf, stricterOnes, whyWords } from './laws'
import { type CardProps, ChangeDialog, placeOf, SMALL_BUTTON } from './parts'
import { isSameAnswer, type Rules, type SameQuestion, sameQuestion, withAnswer, withAnswerIn } from './rules'
import type { RuleNow } from './use-sets'
import { factWords, setTitle } from './words'

const TONES: Record<SetRuleState | 'outside', string> = {
  kept: 'bg-success-tint text-success', not_kept: 'bg-destructive-tint text-destructive', needs_answer: 'bg-info-tint text-info', old: 'bg-info-tint text-info',
  not_ours: 'bg-fill-selected text-secondary', not_known: 'bg-fill-selected text-secondary', outside: 'bg-fill-selected text-secondary',
}
export const State = ({ state }: { state: SetRuleState | 'outside' }) => {
  const { t } = useTranslation()
  return <span className={`${BADGE} whitespace-nowrap ${TONES[state]}`} data-set-state={state}>{t(state === 'outside' ? 'studio.contentRules.sets.laws.outside' : `studio.contentRules.sets.state.${state}`)}</span>
}

type Edit = NonNullable<CardProps['edit']>
/** Where the person is: an answer of this morning is none that is still to come, also in Auckland. */
export const today = (): string => localDay(serverNow())

/** One choice of a few, with what it says under it. */
export const Radio = ({ name, value, isOn, onChoose, children, mark }: { name: string; value: string; isOn: boolean; onChoose(): void; children: ReactNode; mark: string }) => (
  <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 text-label-sm max-md:min-h-11">
    <input type="radio" name={name} value={value} checked={isOn} onChange={onChoose} className="size-4 shrink-0 accent-[var(--accent-solid)]" {...{ [mark]: value }} /><span className="min-w-0 wrap-anywhere">{children}</span>
  </label>
)

/**
 * `again`: the answer is old after so many days, so the day on which it was done can be written beside it. `needsReason`: a standard asks why a point is left out.
 * `beside`: the other sets in use that ask the same. The answer goes to those that say the same as this one until now, and one that was given there already
 * stands in the fields here.
 */
export function AnswerDialog({ id, rule, question, was, beside = [], again, needsReason, edit, onClose }: { id: LawSetId; rule: string; question: string; was: SetAnswer | undefined; beside?: readonly SameQuestion[]; again?: number | undefined; needsReason: boolean; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const group = useId()
  const given = was ? undefined : beside.find(({ answer }) => answer)
  const first = was ?? given?.answer
  const others = beside.filter(({ answer }) => isSameAnswer(answer, was)).map(({ set }) => set)
  const [goesToo, setGoesToo] = useState(true)
  const [says, setSays] = useState<SetAnswerWord | null>(first?.says ?? null)
  const { fields: { words, on }, type, forget } = useUnsentFields(placeOf(edit, 'answer', `${id}.${rule}`), { words: first?.words ?? '', on: first?.on ?? '' })
  const [isTried, setTried] = useState(false)
  const lacksReason = needsReason && says === 'not_ours' && words.trim() === ''
  const hasDay = again !== undefined && says === 'yes'
  const isToCome = hasDay && on > today()
  const change = () => {
    setTried(true)
    if (says === null || lacksReason || isToCome) return null
    return withAnswerIn(id, rule, { says, ...(words.trim() !== '' && { words: words.trim() }), ...(hasDay && on !== '' && { on }) }, was, goesToo ? others : [])
  }
  const isMissing = isTried && says === null
  return (
    <ChangeDialog name="answer" title={t('studio.contentRules.sets.answerTitle')} about={<p className="wrap-anywhere">{question}</p>} save={edit.save} change={change} forget={forget} onClose={onClose}>
      {given && <p className="text-label-sm text-secondary wrap-anywhere" data-set-given={given.set}>{t('studio.contentRules.sets.answerGiven', { name: setTitle(t, given.set) })}</p>}
      <fieldset className="flex min-w-0 flex-col gap-1" aria-describedby={isMissing ? `${group}-missing` : undefined}>
        <legend className={`${LABEL} mb-1`}>{t('studio.contentRules.sets.answer')}</legend>
        {SET_ANSWERS.map((one) => <Radio key={one} name={group} value={one} isOn={says === one} onChoose={() => setSays(one)} mark="data-set-says">{t(`studio.contentRules.sets.says.${one}`)}</Radio>)}
        {isMissing && <p id={`${group}-missing`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.sets.answerMissing')}</p>}
      </fieldset>
      {hasDay && (
        <TextField
          id={`${group}-on`} type="date" label={t('studio.contentRules.sets.answerOn')} hint={`${t('studio.contentRules.sets.answerOnHint')} ${t('studio.contentRules.sets.answerAgain', { days: formatNumber(again) })}`} value={on} max={today()} onChange={(event) => type('on', event.target.value)}
          {...(isTried && isToCome && { error: t('studio.contentRules.sets.answerOnToCome') })}
        />
      )}
      <WordsField name="answer" label={t('studio.contentRules.sets.answerWords')} hint={t(needsReason && says === 'not_ours' ? 'studio.contentRules.sets.holds.whyHint' : 'studio.contentRules.sets.answerHint')} value={words} onChange={(text) => type('words', text)} disabled={false} maxLength={SET_LIMITS.words} />
      {isTried && lacksReason && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.sets.holds.whyMissing')}</p>}
      {others.length > 0 && (
        <label className="flex min-h-9 min-w-0 cursor-pointer items-start gap-2 text-label-sm max-md:min-h-11">
          <input type="checkbox" checked={goesToo} onChange={() => setGoesToo(!goesToo)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" data-set-goes-too={others.length} />
          <span className="min-w-0 wrap-anywhere">{t('studio.contentRules.sets.answerToo', { name: formatList(others.map((set) => setTitle(t, set))) })}</span>
        </label>
      )}
    </ChangeDialog>
  )
}

type Holds = 'as_set' | 'own' | 'not_ours'
/** Of a rule about a setting: the number of the set, one of the organisation where the standard names none, or that it is not about them. */
export function HoldsDialog({ id, rule, was, edit, onClose }: { id: LawSetId; rule: LawRule; was: SetAnswer | undefined; edit: Edit; onClose(): void }) {
  const { t } = useTranslation()
  const group = useId()
  const wanted = wantedOf(rule, undefined)
  const mayOwn = wanted !== null && 'own' in rule.held && rule.held.own === true
  const [choice, choose] = useState<Holds>(was?.says === 'not_ours' ? 'not_ours' : was?.value !== undefined ? 'own' : 'as_set')
  const { fields: { words, value }, type, forget } = useUnsentFields(placeOf(edit, 'holds', `${id}.${rule.id}`), { words: was?.words ?? '', value: was?.value?.toString() ?? '' })
  const [isTried, setTried] = useState(false)
  const number = /^\d{1,6}$/.test(typedNumber(value)) ? Number(typedNumber(value)) : 0
  const isWrong = choice === 'own' && (number < 1 || number > SET_LIMITS.value)
  const lacksReason = choice === 'not_ours' && words.trim() === ''
  const change = () => {
    setTried(true)
    if (isWrong || lacksReason) return null
    return withAnswer(id, rule.id, choice === 'as_set' ? null : { says: choice === 'own' ? 'yes' : 'not_ours', ...(words.trim() !== '' && { words: words.trim() }), ...(choice === 'own' && { value: number }) })
  }
  const asSet = wanted ? factWords(t, wordsOfBound(wanted.fact, wanted.bound)) : t(wordsOfRule(id, rule, 'title'))
  return (
    <ChangeDialog name="holds" title={t('studio.contentRules.sets.holds.title')} about={<p className="wrap-anywhere">{t(wordsOfRule(id, rule, 'title'))}</p>} save={edit.save} change={change} forget={forget} onClose={onClose}>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="sr-only">{t('studio.contentRules.sets.holds.title')}</legend>
        <Radio name={group} value="as_set" isOn={choice === 'as_set'} onChoose={() => choose('as_set')} mark="data-set-holds">{t('studio.contentRules.sets.holds.asSet', { what: asSet })}</Radio>
        {mayOwn && <Radio name={group} value="own" isOn={choice === 'own'} onChoose={() => choose('own')} mark="data-set-holds">{t('studio.contentRules.sets.holds.own')}</Radio>}
        <Radio name={group} value="not_ours" isOn={choice === 'not_ours'} onChoose={() => choose('not_ours')} mark="data-set-holds">{t('studio.contentRules.sets.holds.notOurs')}</Radio>
      </fieldset>
      {choice === 'own' && (
        <TextField
          id={`${group}-value`} inputMode="numeric" label={t(wordsOfRule(id, rule, 'own'))} hint={t('studio.contentRules.sets.holds.ownAbout')} value={value} maxLength={8} onChange={(event) => type('value', event.target.value)}
          {...(isTried && isWrong && { error: t('studio.contentRules.sets.holds.numberWrong', { most: formatNumber(SET_LIMITS.value) }) })}
        />
      )}
      {choice !== 'as_set' && (
        <WordsField name="holds" label={t(choice === 'own' ? 'studio.contentRules.sets.answerWords' : 'studio.contentRules.sets.holds.why')} hint={t(choice === 'own' ? 'studio.contentRules.sets.answerHint' : 'studio.contentRules.sets.holds.whyHint')} value={words} onChange={(text) => type('words', text)} disabled={false} maxLength={SET_LIMITS.words} />
      )}
      {isTried && lacksReason && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.sets.holds.whyMissing')}</p>}
    </ChangeDialog>
  )
}

// ── how to repair it ─────────────────────────────────────────────────────────

/** Areas that the table shows before somebody asks for all of them. */
const AREAS_SHOWN = 20

/** What somebody can do on this page itself. */
interface RepairSteps {
  /** Null: the person only reads, or the version waits for somebody else. */
  onHolds: (() => void) | null
  onSwitchOn: (() => void) | null
}

interface RepairProps {
  id: LawSetId
  line: RuleNow
  rules: Rules
  seen: StudioRuleSetsSeen | null
  slug: string
}
/** Where a setting is changed, and how it stands in each area: a link to its page in the Console, or the line of the settings file. */
function RepairDialog({ steps, onClose, ...about }: RepairProps & { steps: RepairSteps; onClose(): void }) {
  const { t } = useTranslation()
  const { id, line: { rule }, rules } = about
  return (
    <SettingsDialog
      name="rules-repair" title={t('studio.contentRules.sets.repair.of', { name: t(wordsOfRule(id, rule, 'title')) })} wide="xl" onClose={onClose} description={<p className="wrap-anywhere">{t(wordsOfRule(id, rule, 'here'))}</p>}
      actions={(
        <>
          {steps.onHolds && rules.sets?.[id] && mayNotApply(rule) && !asksPerson(rule) && <SecondaryButton onClick={steps.onHolds} data-set-holds-open="">{t('studio.contentRules.sets.holds.open')}</SecondaryButton>}
          <SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>
        </>
      )}
    >
      <RepairWords {...about} onSwitchOn={steps.onSwitchOn} />
    </SettingsDialog>
  )
}

export function RepairWords({ id, line, rules, seen, slug, onSwitchOn }: RepairProps & Pick<RepairSteps, 'onSwitchOn'>) {
  const { t } = useTranslation()
  const { rule, why, where } = line
  const answers = rules.sets?.[id]?.answers
  const fact = factOf(rule)
  const wanted = wantedOf(rule, answers)
  const stricter = wanted && stricterOnes(rules, wanted)
  return (
    <>
      {wanted && <p className="text-label-sm" data-set-wanted="">{t('studio.contentRules.sets.period.wanted', { what: factWords(t, wordsOfBound(wanted.fact, wanted.bound)) })}{wanted.isOwn && <span className="block text-secondary">{t('studio.contentRules.sets.holds.isOwn')}</span>}</p>}
      {stricter && <p className="text-label-sm wrap-anywhere" data-set-stricter="">{t('studio.contentRules.sets.repair.stricter', { name: formatList(stricter.sets.map((set) => setTitle(t, set))), what: factWords(t, wordsOfBound(wanted.fact, stricter.holds)) })}</p>}
      <How id={id} line={line} rules={rules} seen={seen} slug={slug} onSwitchOn={onSwitchOn} />
      {fact !== null && seen && seen.areas.length > 0 && <Areas fact={fact} areas={areasNow(rule, answers?.[rule.id], seen.areas)} />}
      {fact === null && where.length > 0 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{whyWords(t, why!, where)}</p>}
    </>
  )
}

function How({ id, line: { rule, why, where }, rules, seen, slug, onSwitchOn }: Parameters<typeof RepairWords>[0]) {
  const { t } = useTranslation()
  const say = (key: string) => <p className="text-label-sm wrap-anywhere" data-set-how={key}>{t(`studio.contentRules.sets.repair.${key}`)}</p>
  const link = (href: string, words: string) => <ShellLink href={href} className={`${LINK} inline-flex min-h-6 items-center self-start text-label-sm`} {...{ 'data-set-goes-to': '' }}>{words}</ShellLink>
  const set = rules.sets?.[id]
  switch (why) {
    case 'not_in_rules':
      if (set) return <>{say('newer')}{isOlderEdition(id, set) && link(studioContentRulesPath(slug, { set: id }), t('studio.contentRules.sets.repair.toSet'))}</>
      return <>{say('setOff')}{onSwitchOn && <SecondaryButton onClick={onSwitchOn} className={`${SMALL_BUTTON} self-start`} data-set-switch-on="">{t('studio.contentRules.sets.turn.on.title', { name: t(`studio.contentRules.sets.of.${id}.title`) })}</SecondaryButton>}</>
    case 'rules_not_taken': return say('notTaken')
    case 'no_area': return <>{say('noArea')}{link(studioRuntimesPath(slug), t('studio.contentRules.sets.repair.toRuntimes'))}</>
    case 'area_not_told': return say('areaNotTold')
    case 'for_ever': return say('ends')
    case 'no_project': return say('noProject')
    case 'different': case 'not_compared': {
      const those = (seen?.projects ?? []).filter(({ title }) => where.includes(title))
      return <>{say('different')}{those.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1">{those.slice(0, AREAS_SHOWN).map((project) => <li key={project.id} dir="auto" className="wrap-anywhere">{link(studioProjectPath(slug, project.id), project.title)}</li>)}{those.length > AREAS_SHOWN && <li>{t('studio.asFile.more', { count: those.length - AREAS_SHOWN, number: formatNumber(those.length - AREAS_SHOWN) })}</li>}</ul>}</>
    }
    default: {
      const wanted = wantedOf(rule, set?.answers)
      if (!wanted) return null
      // whoever writes the number of this set alone comes here again for the stricter one
      const { key, count } = wordsOfRepair(wanted.fact, stricterOnes(rules, wanted)?.holds ?? wanted.bound)
      return <p className="text-label-sm wrap-anywhere" data-set-how="fact">{t(key, { count, number: formatNumber(count) })}</p>
    }
  }
}

function Areas({ fact, areas }: { fact: AreaFactId; areas: readonly AreaNow[] }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen(`areas ${fact}`)
  const page = consolePageOf(fact)
  const head = 'px-2.5 py-2 text-start font-normal'
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm">
      <div className="max-h-96 min-w-0 overflow-auto rounded-lg border border-border outline-none focus-visible:ring-2 focus-visible:ring-accent" role="region" aria-label={t('studio.contentRules.sets.repair.areas')} tabIndex={0}>
        <table className="w-full border-collapse text-start" aria-label={t('studio.contentRules.sets.repair.areas')}>
          <thead>
            <tr className="text-secondary">
              <th scope="col" className={head}>{t('studio.contentRules.where.area')}</th>
              <th scope="col" className={head}>{t('studio.contentRules.sets.repair.now')}</th>
              <th scope="col" className={head}>{t('studio.contentRules.sets.repair.changed')}</th>
            </tr>
          </thead>
          <tbody>
            {(showsAll ? areas : areas.slice(0, AREAS_SHOWN)).map(({ area, value, isRight, changed }) => {
              const { console } = area.runtime
              return (
                <tr key={`${area.runtime.id} ${area.area}`} className="border-t border-border align-top" data-set-area-now={area.area} data-right={isRight ?? undefined}>
                  <th scope="row" dir="auto" className="px-2.5 py-2 text-start font-normal wrap-anywhere">
                    {nameOfArea(area)}
                    {page !== null && console !== null && <a href={consolePath(console, area.area, page)} target="_blank" rel="noopener noreferrer" className={`${LINK} block`} data-set-to-page={page}>{t('studio.contentRules.sets.repair.toPage')}</a>}
                  </th>
                  <td className="px-2.5 py-2 wrap-anywhere">
                    {value !== undefined ? <><span className="block">{factWords(t, wordsOfValue(fact, value))}</span><State state={isRight ? 'kept' : 'not_kept'} /></>
                      : <span className="text-secondary">{area.silentSince ? t('studio.contentRules.sets.repair.silent', { time: formatDateTime(area.silentSince) }) : t(area.why === 'kept_back' ? 'studio.contentRules.sets.proofState.kept_back' : 'studio.contentRules.sets.repair.notTold')}</span>}
                  </td>
                  <td dir="auto" className="px-2.5 py-2 wrap-anywhere" data-set-changed-by={changed?.by ?? ''}>
                    {changed ? t(changed.by === null ? 'studio.contentRules.sets.repair.changedAt' : 'studio.contentRules.sets.repair.changedBy', { name: changed.by ?? '', time: formatDateTime(changed.at), how: t(`studio.contentRules.sets.period.how.${changed.how}`) })
                      : value !== undefined && <span className="text-secondary">{t('studio.contentRules.sets.repair.neverChanged')}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {areas.length > AREAS_SHOWN && <button type="button" aria-expanded={showsAll} onClick={() => startTransition(() => setShowsAll(!showsAll))} className={`${LINK} min-h-9 self-start`} data-set-all-areas="">{t(showsAll ? 'studio.contentRules.sets.fewerAreas' : 'studio.contentRules.sets.allAreas', { number: formatNumber(areas.length) })}</button>}
    </div>
  )
}

/** What the page has open for one rule: only one dialog at a time. */
export type Opened = 'repair' | 'answer' | 'holds' | 'turn'

interface StepsProps {
  id: LawSetId
  line: RuleNow
  rules: Rules
  edit: Edit | null
  onOpen(what: Opened): void
}
/** The button that belongs to the state of a rule. */
export function RuleButtons({ id, line: { rule, state }, rules, edit, onOpen }: StepsProps) {
  const { t } = useTranslation()
  const isOn = rules.sets?.[id] !== undefined
  const was = rules.sets?.[id]?.answers?.[rule.id]
  const name = t(wordsOfRule(id, rule, 'title'))
  const press = (what: Opened, words: string, label: string) => <button type="button" onClick={() => onOpen(what)} aria-label={label} className={`${LINK} font-semibold max-md:min-h-11`} data-rule-step={what}>{words}</button>
  const asks = asksPerson(rule) && isOn && edit !== null && (rule.held.by === 'person' || state === 'needs_answer' || was !== undefined)
  const isWrong = state === 'not_kept' || state === 'not_known'
  return (
    <span className="inline-flex flex-wrap gap-x-3">
      {asks && press('answer', t(was ? 'studio.contentRules.sets.changeAnswer' : 'studio.contentRules.sets.giveAnswer'), t(was ? 'studio.contentRules.sets.changeAnswerOf' : 'studio.contentRules.sets.giveAnswerOf', { question: t(wordsOfRule(id, rule, 'ask')) }))}
      {isWrong && rule.held.by !== 'person' && press('repair', t('studio.contentRules.sets.repair.press'), t('studio.contentRules.sets.repair.of', { name }))}
      {!isWrong && isOn && edit !== null && !asksPerson(rule) && mayNotApply(rule) && press('holds', t('studio.contentRules.change'), t('studio.contentRules.sets.holds.openOf', { name }))}
    </span>
  )
}
/**
 * What such a button opens. It stands beside the list and not in the line of the rule: an answer shows at once, so the line can leave a list of what is
 * missing while the answer is still on its way, and what somebody typed has to be there when the answer was not taken. `turn`: the dialog of the page of sets.
 */
export function RuleDialog({ id, line, rules, seen, edit, slug, turn, open, onOpen, onClose }: StepsProps & { seen: StudioRuleSetsSeen | null; slug: string; open: Opened; turn(onClose: () => void): ReactNode; onClose(): void }) {
  const { t } = useTranslation()
  const { rule } = line
  const isOn = rules.sets?.[id] !== undefined
  // what was answered when the dialog opened: the answer that somebody gives here is in the rules before it is taken
  const [was] = useState(rules.sets?.[id]?.answers?.[rule.id])
  const [beside] = useState(() => sameQuestion(rules, id, rule.id))
  if (open === 'repair') return <RepairDialog id={id} line={line} rules={rules} seen={seen} slug={slug} onClose={onClose} steps={{ onHolds: edit && isOn ? () => onOpen('holds') : null, onSwitchOn: edit && !isOn ? () => onOpen('turn') : null }} />
  if (open === 'turn') return turn(onClose)
  if (edit === null) return null
  if (open === 'holds') return <HoldsDialog id={id} rule={rule} was={was} edit={edit} onClose={onClose} />
  return <AnswerDialog id={id} rule={rule.id} question={t(wordsOfRule(id, rule, 'ask'))} was={was} beside={beside} again={rule.held.by === 'person' ? rule.held.again : undefined} needsReason={findLawSet(id).points !== undefined} edit={edit} onClose={onClose} />
}
/** "Yes. … Done on …": what somebody answered, with who and when. */
export function Answered({ answer, by }: { answer: SetAnswer; by: string }) {
  const { t } = useTranslation()
  return (
    <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-set-answer={answer.says}>
      {t(`studio.contentRules.sets.says.${answer.says}`)}. {answer.words}{answer.on && ` ${t('studio.contentRules.sets.answerDone', { date: formatDate(`${answer.on}T12:00:00`) })}`}
      {answer.at && <span className="block text-secondary">{t('studio.contentRules.sets.answeredBy', { name: by, time: formatDate(answer.at) })}</span>}
    </p>
  )
}
