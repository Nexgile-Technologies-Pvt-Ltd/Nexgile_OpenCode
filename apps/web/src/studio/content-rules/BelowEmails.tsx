/**
 * What the company has below each email of its agents: which company writes, where it has its seat, and who leads it (docs/agents/below-emails.md). One text for every language, one more for
 * each language that needs its own, and who gets emails without it.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BELOW_EMAILS_LIMITS, EVERY_LANGUAGE, isExceptBelow, whyNotBelow } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import { WRITTEN_LANGUAGES } from '@nexgile/agent-spec/schema'
import { formatLanguageName, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, LABEL } from '../release/parts'
import { useUnsentFields } from '../unsent'
import { Lines } from './Lists'
import { Card, type CardProps, ChangeDialog, Choice, placeOf, SMALL_BUTTON } from './parts'
import { belowOf, differenceOf, linesOf, withBelow } from './rules'

const useNames = (): ((language: string) => string) => {
  const { t } = useTranslation()
  return (language) => (language === EVERY_LANGUAGE ? t('studio.contentRules.harm.says.any') : formatLanguageName(language))
}
/** The text for every other language is the last one, as in a list of exceptions. */
const inOrder = (languages: Iterable<string>): string[] => [...new Set(languages)].toSorted((a, b) => Number(a === EVERY_LANGUAGE) - Number(b === EVERY_LANGUAGE))

export function BelowEmails({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const says = belowOf(rules)
  const [isOpen, setOpen] = useState(false)
  const nameOf = useNames()
  const languages = inOrder(Object.keys(says?.text ?? {}))
  return (
    <Card
      title={t('studio.contentRules.below.title')} name="below"
      aside={edit && <SecondaryButton onClick={() => setOpen(true)} className={SMALL_BUTTON} aria-label={t(says ? 'studio.contentRules.below.change' : 'studio.contentRules.below.write')} data-rules-change="below">{t(says ? 'studio.contentRules.change' : 'studio.contentRules.below.write')}</SecondaryButton>}
    >
      <p className="text-label-sm text-secondary">{t('studio.contentRules.below.about')}</p>
      {says === null ? <p className="text-label-sm" data-rules-fact="below">{t('studio.contentRules.areasDecide')}</p> : (
        <dl className="flex min-w-0 flex-col gap-3 text-label-sm">
          {languages.map((language) => (
            <div key={language} className="min-w-0" data-rules-below={language}>
              <dt className="font-medium">{languages.length === 1 ? t('studio.contentRules.below.all') : nameOf(language)}</dt>
              <dd dir="auto" lang={language === EVERY_LANGUAGE ? undefined : language} className="whitespace-pre-line wrap-anywhere text-secondary">{says.text[language]}</dd>
            </div>
          ))}
          <div className="min-w-0" data-rules-except={says.except.length}>
            <dt className="font-medium">{t('studio.contentRules.below.except')}</dt>
            <dd className="min-w-0">
              {says.except.length === 0 ? <span className="text-secondary">{t('studio.contentRules.messages.except.none')}</span> : (
                <ul role="list" className="mt-1 flex min-w-0 flex-wrap gap-1.5">
                  {says.except.map((one) => <li key={one} dir="auto" className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 wrap-anywhere">{one}</li>)}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      )}
      {edit && isOpen && <BelowDialog rules={rules} edit={edit} onClose={() => setOpen(false)} />}
    </Card>
  )
}

const EXCEPT = 'except'
const WRONG = {
  short: 'studio.contentRules.below.problem.short', long: 'studio.contentRules.below.problem.long', lines: 'studio.contentRules.below.problem.lines', signs: 'studio.contentRules.below.problem.signs',
} as const

function BelowDialog({ rules, edit, onClose }: CardProps & { edit: NonNullable<CardProps['edit']>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const nameOf = useNames()
  /** The rule as it was when the dialog opened. */
  const [was] = useState(() => belowOf(rules))
  const all = [...new Set([EVERY_LANGUAGE, ...Object.keys(was?.text ?? {}), ...WRITTEN_LANGUAGES])]
  const { first, fields, type, forget } = useUnsentFields<string>(placeOf(edit, 'below'), { ...Object.fromEntries(all.map((language) => [language, was?.text[language] ?? ''])), [EXCEPT]: (was?.except ?? []).join('\n') })
  const [added, setAdded] = useState<readonly string[]>([])
  const [isTouched, setTouched] = useState(false)
  const isEmpty = (language: string) => fields[language]!.trim() === ''
  const shown = inOrder(all.filter((language) => language === EVERY_LANGUAGE || first[language] !== '' || !isEmpty(language) || added.includes(language)))
  const isGone = all.every(isEmpty)
  const problemOf = (language: string): string | null => {
    if (isEmpty(language)) return language === EVERY_LANGUAGE && !isGone ? t('studio.contentRules.below.problem.any') : null
    const why = whyNotBelow(fields[language]!)
    return why && t(WRONG[why], { least: formatNumber(BELOW_EMAILS_LIMITS.least), text: formatNumber(BELOW_EMAILS_LIMITS.text), lines: formatNumber(BELOW_EMAILS_LIMITS.lines) })
  }
  const except = [...new Set(linesOf(fields[EXCEPT]!).map((one) => one.toLowerCase()))]
  const wrong = except.find((one) => !isExceptBelow(one))
  const most = formatNumber(BELOW_EMAILS_LIMITS.except)
  const exceptProblem = wrong !== undefined
    ? t('studio.contentRules.below.except.wrong', { word: startOf(wrong, 40) })
    : except.length > BELOW_EMAILS_LIMITS.except ? t('studio.contentRules.words.tooMany', { most, number: formatNumber(except.length) }) : null
  const isWrong = exceptProblem !== null || all.some((language) => problemOf(language) !== null)
  const left = WRITTEN_LANGUAGES.filter((language) => !shown.includes(language))
  return (
    <ChangeDialog
      name="below" title={t(was ? 'studio.contentRules.below.change' : 'studio.contentRules.below.write')} about={<p>{t('studio.contentRules.below.how')}</p>} wide="xl" save={edit.save} forget={forget} onClose={onClose}
      change={() => {
        setTouched(true)
        return isWrong ? null : withBelow(was, Object.fromEntries(all.filter((language) => fields[language] !== first[language]).map((language) => [language, fields[language]!])), differenceOf(was?.except ?? [], except))
      }}
    >
      {shown.map((language) => {
        const problem = isTouched ? problemOf(language) : null
        const field = `${id}-${language}`
        return (
          <div key={language} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={field} className={LABEL}>{shown.length === 1 ? t('studio.contentRules.below.all') : nameOf(language)}</label>
            <textarea
              id={field} rows={5} dir="auto" lang={language === EVERY_LANGUAGE ? undefined : language} value={fields[language]} autoFocus={added.at(-1) === language} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${field}-problem` : undefined}
              placeholder={language === EVERY_LANGUAGE ? t('studio.contentRules.below.example') : undefined} onChange={(event) => type(language, event.target.value)} className={`${FIELD} w-full py-1.5 text-label-sm`} data-rules-below-text={language}
            />
            {problem && <p id={`${field}-problem`} role="alert" className="text-label-sm text-destructive" data-rules-problem="">{problem}</p>}
          </div>
        )
      })}
      {left.length > 0 && (
        <Choice<string>
          name="below-language" label={t('studio.contentRules.fit.says.add')} value="" options={[['', t('studio.contentRules.fit.says.choose')], ...left.map((language) => [language, nameOf(language)] as const).toSorted(([, a], [, b]) => a.localeCompare(b))]}
          onChange={(language) => setAdded([...added, language])} className="max-w-60"
        />
      )}
      <Lines
        id={`${id}-except`} name="below-except" label={t('studio.contentRules.below.except')} hint={`${t('studio.contentRules.below.except.about')} ${t('studio.contentRules.words.hint', { most })}`} value={fields[EXCEPT]!} rows={3}
        problem={isTouched ? exceptProblem : null} onChange={(text) => type(EXCEPT, text)}
      />
    </ChangeDialog>
  )
}
