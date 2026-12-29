/** Hate, threats, sexual content and self-harm (SAF-1, SAF-4): one choice for each, and behind it the levels, who is told, and what people read. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTENT_HARMS, type ContentHarm, HARM_ANSWERS, HARM_CHOICES, HARM_LEVELS, HARM_RULES, type HarmAnswer, harmAnswerProblem, type HarmChoice, harmChoiceOf, type HarmRule, type HarmSetting, levelsOfHarm, LONGEST_HARM_ANSWER,
  looksForAnyHarm, placesBeside, withHarm, withHarmLevel, writtenSays,
} from '@nexgile/agent-spec/content'
import { written } from '@nexgile/agent-spec/signs'
import { formatLanguageName, formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL, SUMMARY } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Card, type CardProps, ChangeDialog, Choice, placeOf, SMALL_BUTTON } from './parts'
import { harmOf, harmToChange, type Rules, withHarmSetting } from './rules'
import { levelsWord } from './words'

const CHOICES = Object.keys(HARM_CHOICES) as HarmChoice[]

/** What stands in some place, and the one choice does not say. */
function Beside({ rules }: { rules: Rules }) {
  const { t } = useTranslation()
  const { places } = harmOf(rules)
  const lines = CONTENT_HARMS.filter((harm) => placesBeside(places, harm).length > 0)
  if (lines.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
      {lines.map((harm) => <li key={harm} className="wrap-anywhere" data-rules-beside={harm}>{t(`studio.contentRules.harm.${harm}`)}: {placesBeside(places, harm).map((place) => `${t(`studio.contentRules.at.${place}`)}: ${levelsWord(t, places[place][harm])}`).join('; ')}</li>)}
    </ul>
  )
}

/** The company's own words for people. Whoever approves a version reads them here. */
function Says({ setting: { says } }: { setting: HarmSetting }) {
  const { t } = useTranslation()
  const all = HARM_ANSWERS.flatMap((answer) => Object.entries(says[answer] ?? {}).map(([language, text]) => ({ answer, language, text })))
  if (all.length === 0) return null
  return (
    <details className="text-label-sm" data-rules-says={all.length}>
      <summary className={SUMMARY}>{t('studio.contentRules.harm.says.read')}</summary>
      <dl className="mt-1 flex min-w-0 flex-col gap-2">
        {all.map(({ answer, language, text }) => (
          <div key={`${answer} ${language}`} className="min-w-0">
            <dt className="text-secondary">{t(`studio.contentRules.harm.says.${answer}`)} ({language === 'any' ? t('studio.contentRules.harm.says.any') : formatLanguageName(language)})</dt>
            <dd dir="auto" lang={language === 'any' ? undefined : language} className="whitespace-pre-line wrap-anywhere">{written(text)}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function Harmful({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const setting = harmOf(rules)
  const isOn = looksForAnyHarm(setting)
  return (
    <Card title={t('studio.contentRules.harm.title')} name="harm" aside={edit && isOn && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} data-rules-change="harm">{t('studio.contentRules.harm.more')}</SecondaryButton>}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {CONTENT_HARMS.map((harm) => {
          const levels = levelsOfHarm(setting.places, harm)
          const choice = levels && harmChoiceOf(levels)
          const other = t(levels === null ? 'studio.contentRules.harm.choice.byPlace' : 'studio.contentRules.harm.choice.byLevel')
          return edit ? (
            <Choice<HarmChoice>
              key={harm} name={harm} label={t(`studio.contentRules.harm.${harm}`)} value={choice ?? ''}
              options={[...(choice === null ? [['', other] as const] : []), ...CHOICES.map((one) => [one, t(`studio.contentRules.harm.choice.${one}`)] as const)]}
              onChange={(next) => edit.choose(withHarmSetting((was) => withHarm(was, harm, HARM_CHOICES[next])))}
            />
          ) : (
            <div key={harm} className="flex min-w-0 flex-col gap-1" data-rules-harm={harm}>
              <p className={LABEL}>{t(`studio.contentRules.harm.${harm}`)}</p>
              <p className="text-label-sm text-secondary wrap-anywhere">{levels === null ? other : levelsWord(t, levels)}</p>
            </div>
          )
        })}
      </div>
      <Beside rules={rules} />
      {isOn && (
        <p className="text-label-sm text-secondary wrap-anywhere" data-rules-told="">
          {t('studio.contentRules.harm.told', { roles: formatList(setting.tell.map((role) => t(`studio.contentRules.harm.role.${role}`, { defaultValue: role }))) })} {t(`studio.contentRules.harm.away.${setting.away}`)}
        </p>
      )}
      <Says setting={setting} />
      <p className="text-label-sm text-secondary">{t('studio.contentRules.harm.how')}</p>
      {edit && isOpen && <HarmDialog rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

const ROLES = ['operator', 'approver', 'administrator', 'builder', 'auditor'] as const
const LANGUAGES = ['en', 'de', 'any'] as const
type Say = `${HarmAnswer} ${string}`

function HarmDialog({ rules, edit, onClose }: CardProps & { edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [was] = useState<HarmSetting>(() => harmToChange(rules))
  const [levels, setLevels] = useState<Partial<Record<ContentHarm, NonNullable<ReturnType<typeof levelsOfHarm>>>>>({})
  const [tell, setTell] = useState<readonly string[]>(was.tell)
  const [away, setAway] = useState(was.away)
  const [isTouched, setTouched] = useState(false)
  const languagesOf = (answer: HarmAnswer): string[] => [...LANGUAGES, ...Object.keys(was.says[answer] ?? {}).filter((one) => !(LANGUAGES as readonly string[]).includes(one))]
  const { first, fields: says, type, forget } = useUnsentFields<Say>(placeOf(edit, 'harm'), Object.fromEntries(HARM_ANSWERS.flatMap((answer) => languagesOf(answer).map((language) => [`${answer} ${language}`, was.says[answer]?.[language] ?? '']))) as Record<Say, string>)
  const textOf = (answer: HarmAnswer, language: string): string => says[`${answer} ${language}`]
  const problemOf = (answer: HarmAnswer, language: string) => (textOf(answer, language).trim() === '' ? null : harmAnswerProblem(textOf(answer, language)))
  const isWrong = tell.length === 0 || HARM_ANSWERS.some((answer) => languagesOf(answer).some((language) => problemOf(answer, language) !== null))
  const roles = [...ROLES, ...was.tell.filter((role) => !(ROLES as readonly string[]).includes(role))]
  const next = (now: HarmSetting): HarmSetting => {
    let is = now
    for (const harm of CONTENT_HARMS) if (levels[harm]) is = withHarm(is, harm, levels[harm])
    const answers = Object.fromEntries(HARM_ANSWERS.map((answer) => {
      const texts = { ...now.says[answer] }
      for (const language of languagesOf(answer)) {
        const typed = textOf(answer, language).trim()
        if (textOf(answer, language) === first[`${answer} ${language}`]) continue
        if (typed === '') delete texts[language]
        else texts[language] = typed
      }
      return [answer, texts]
    }))
    return { ...is, tell: tell === was.tell ? is.tell : [...tell], away: away === was.away ? is.away : away, says: writtenSays({ says: answers }) }
  }
  return (
    <ChangeDialog
      name="harm" title={t('studio.contentRules.harm.dialog')} about={<p>{t('studio.contentRules.harm.how')}</p>} wide="xl" save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return isWrong ? null : withHarmSetting(next)
      }}
    >
      {CONTENT_HARMS.map((harm) => {
        const of = levels[harm] ?? levelsOfHarm(was.places, harm)
        return (
          <fieldset key={harm} className="min-w-0" data-rules-levels={harm}>
            <legend className={`${LABEL} mb-1.5`}>{t(`studio.contentRules.harm.${harm}`)}</legend>
            <div className="grid min-w-0 gap-3 sm:grid-cols-3">
              {HARM_LEVELS.map((level) => (
                <Choice<HarmRule>
                  key={level} name={`${harm} ${level}`} className="justify-between" value={of?.[level] ?? ''}
                  label={t('studio.contentRules.harm.oneLevel', { level: t(`studio.contentRules.harm.level.${level}`), what: t(`studio.contentRules.harm.${harm}.${level}`) })}
                  options={[...(of ? [] : [['', t('studio.contentRules.harm.choice.byPlace')] as const]), ...HARM_RULES.map((rule) => [rule, t(`studio.contentRules.harm.rule.${rule}`)] as const)]}
                  onChange={(rule) => setLevels({ ...levels, [harm]: withHarmLevel(of ?? HARM_CHOICES.let_through, level, rule) })}
                />
              ))}
            </div>
          </fieldset>
        )
      })}
      <fieldset className="min-w-0" aria-invalid={isTouched && tell.length === 0 ? true : undefined} aria-describedby={`${id}-tell`}>
        <legend className={LABEL}>{t('studio.contentRules.harm.tell')}</legend>
        <p id={`${id}-tell`} className="text-label-sm text-secondary">{t('studio.contentRules.harm.tellMore')}</p>
        <div className="flex min-w-0 flex-wrap gap-x-5">
          {roles.map((role) => (
            <label key={role} className="flex min-h-9 items-center gap-2 text-label-sm max-md:min-h-11">
              <input type="checkbox" checked={tell.includes(role)} onChange={() => setTell(roles.filter((one) => (one === role ? !tell.includes(one) : tell.includes(one))))} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-rules-tell={role} />
              <span className="min-w-0 wrap-anywhere">{t(`studio.contentRules.harm.role.${role}`, { defaultValue: role })}</span>
            </label>
          ))}
        </div>
        {tell.length === 0 && <p role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t('studio.contentRules.harm.nobody')}</p>}
      </fieldset>
      <Choice<'wait' | 'go_on'> name="harm-away" label={t('studio.contentRules.harm.awayLabel')} value={away} options={(['wait', 'go_on'] as const).map((one) => [one, t(`studio.contentRules.harm.away.${one}`)] as const)} onChange={setAway} className="max-w-xl" />
      {HARM_ANSWERS.map((answer) => (
        <fieldset key={answer} className="flex min-w-0 flex-col gap-2">
          <legend className={LABEL}>{t(`studio.contentRules.harm.says.${answer}`)}</legend>
          <p className="text-label-sm text-secondary">{t('studio.contentRules.harm.says.empty')}{answer === 'self_harm' && ` ${t('studio.contentRules.harm.says.numbers')}`}</p>
          {languagesOf(answer).map((language) => {
            const problem = problemOf(answer, language)
            const field = `${id}-${answer}-${language}`
            return (
              <div key={language} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={field} className="text-label-sm">{language === 'any' ? t('studio.contentRules.harm.says.any') : formatLanguageName(language)}</label>
                <textarea
                  id={field} rows={2} dir="auto" lang={language === 'any' ? undefined : language} value={textOf(answer, language)} aria-invalid={isTouched && problem !== null ? true : undefined} aria-describedby={problem ? `${field}-problem` : undefined}
                  onChange={(event) => type(`${answer} ${language}`, event.target.value)} className={`${FIELD} w-full py-1.5 text-label-sm`} data-rules-says={`${answer} ${language}`}
                />
                {problem && isTouched && <p id={`${field}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{t(`studio.contentRules.harm.says.${problem}`, { max: formatNumber(LONGEST_HARM_ANSWER) })}</p>}
              </div>
            )
          })}
        </fieldset>
      ))}
    </ChangeDialog>
  )
}
