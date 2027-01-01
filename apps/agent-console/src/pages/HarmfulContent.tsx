/**
 * Hate, threats, sexual content and self-harm in the texts of an area (SAF-4): what happens with each from which level on. Everybody with a role reads
 * it. Administrators change it here where the part `settings` is on: with a reason, and with a second administrator when more would go through.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { TextKey, Texts } from '../i18n/index.ts'
import { useAnswer, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Failed } from '../ui/Page.tsx'
import {
  AT_FIRST, changesOf, type Choice, choiceOf, CHOICES, contentWith, type Harm, type HarmChange, harmIn, type HarmPlaces, type HarmSetting, isTooLoose, letsMoreThrough, type Levels, LEVELS, levelsOf, looksAtAll, looksFor,
  type HarmRule, placesOf, problemOfText, RULES, type Subject, SUBJECTS, withLevel, withLevels,
} from './harm.ts'
import type { AreaOfMe } from './index.ts'
import { OfOrganization } from './organization.tsx'
import { SaveDraft, useSettingDraft, WaitingChange } from './SettingDraft.tsx'

type AnswerName = keyof Harm['says']
/** What the program says until an area writes words of its own. */
export type Words = Harm['says']

const ROLES = ['operator', 'approver', 'administrator', 'builder', 'auditor'] as const
const ANSWERS = ['self_harm', 'refused'] as const satisfies readonly AnswerName[]
const LANGUAGE_FIRST = ['de', 'en'] as const
const SMALL_SUMMARY = 'min-h-8 cursor-pointer py-1 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:py-2.5'

interface Props {
  area: AreaOfMe
  me: { id: string }
  harm: Harm | null
  words: Words
  /** What the organisation asks for, whatever the area says. Null: nothing. */
  asked: Pick<Harm, 'places' | 'away'> | null
  /** Asks what holds now. */
  refresh(): void
}

export function HarmfulContent(props: Props) {
  const { t } = useTexts()
  const { area, harm, asked } = props
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <>
      {harm !== null && harm.notPossible !== null && (
        <div className="mt-4">
          <Notice kind="bad" title={t('content.harm.notPossible')}>
            <p>{t(`content.notPossible.${harm.notPossible}`)}</p>
            <p>{t(harm.away === 'wait' ? 'content.notPossible.then' : 'content.harm.notPossible.goesOn')}</p>
          </Notice>
        </div>
      )}
      <section aria-labelledby="harm" className="mt-4 rounded-lg border bg-paper px-4 pt-3 pb-4">
        <h3 id="harm" className="mb-3 font-medium">
          {t('content.harm')}
        </h3>
        {mayChange ? <HarmForm {...props} /> : <HarmFacts {...props} />}
        {asked && <OfTheOrganization {...asked} />}
      </section>
    </>
  )
}

const listOf = ({ language }: Texts, words: readonly string[]): string => new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
const roleName = ({ t }: Texts, role: string): string => ((ROLES as readonly string[]).includes(role) ? t(`role.${role}` as TextKey) : visible(role))

/** `Stop from “medium”`, or each level: `“low”: Note, “medium”: Ask a person, “high”: Stop`. */
function levelsText({ t, ...texts }: Texts, levels: Levels): string {
  const choice = choiceOf(levels)
  return choice === null ? listOf({ t, ...texts }, LEVELS.map((level) => t('content.harm.oneLevel', { level: t(`content.harm.level.${level}`), what: t(`content.harm.rule.${levels[level]}`) }))) : t(`content.harm.choice.${choice}`)
}
const placesText = (texts: Texts, places: HarmPlaces, subject: Subject): string =>
  placesOf(places, subject).map((place) => `${texts.t(`content.at.${place}`)}: ${levelsText(texts, places[place][subject])}`).join('; ')
/** All that is said about a subject, in one line. */
function subjectText(texts: Texts, places: HarmPlaces, subject: Subject): string {
  const chosen = levelsOf(places, subject)
  return [...(chosen ? [levelsText(texts, chosen)] : []), placesText(texts, places, subject)].filter(Boolean).join('; ')
}

/** What the organisation asks for. The choices of the area stand beside it, and the stricter one holds. */
function OfTheOrganization({ places, away }: Pick<Harm, 'places' | 'away'>) {
  const texts = useTexts()
  const { t } = texts
  const lines = [
    ...SUBJECTS.filter((subject) => looksFor(places, subject)).map((subject) => ({ key: subject, words: `${t(`content.harm.${subject}`)}: ${subjectText(texts, places, subject)}` })),
    ...(away === 'wait' ? [{ key: 'away', words: t('content.harm.away.wait') }] : []),
  ]
  if (lines.length === 0) return null
  return (
    <div className="mt-3 text-label">
      <p>
        <OfOrganization /> {t('content.organization.harm')}
      </p>
      <ul className="mt-1 list-disc space-y-1 ps-5 text-secondary">
        {lines.map(({ key, words }) => (
          <li key={key} className="break-words">
            {words}
          </li>
        ))}
      </ul>
    </div>
  )
}

const LOOKS: Record<HarmRule, string> = { refuse: 'bg-destructive-tint text-destructive', ask: 'bg-info-tint text-info', note: 'bg-fill-selected', let_through: 'bg-fill-selected text-secondary' }

/** For whoever reads it. `fold`: whether the details are open, which stays as it is while the facts make place for the form. */
function HarmFacts({ harm, words, fold, children }: Pick<Props, 'harm' | 'words'> & { fold?: { isOpen: boolean; onOpen(isOpen: boolean): void }; children?: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  if (harm === null || !looksAtAll(harm)) {
    return (
      <>
        <p className="text-secondary">{t('content.harm.off')}</p>
        {children ?? <p className="mt-1 text-secondary">{t('content.harm.off.file')}</p>}
      </>
    )
  }
  return (
    <>
      <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {SUBJECTS.map((subject) => {
          const chosen = levelsOf(harm.places, subject)
          return (
            <div key={subject} className="min-w-0">
              <dt className="mb-1 text-label text-secondary">{t(`content.harm.${subject}`)}</dt>
              <dd>
                <span className={`inline-block rounded-md px-2 py-0.5 text-label font-medium ${LOOKS[(chosen ?? harm.places.input[subject]).high]}`}>{chosen ? levelsText(texts, chosen) : t('content.harm.choice.byPlace')}</span>
              </dd>
            </div>
          )
        })}
      </dl>
      <ByPlace places={harm.places} />
      <p className="mt-3 text-label text-secondary">{t('content.harm.how')}</p>
      {children}
      <details className="mt-2" {...(fold && { open: fold.isOpen, onToggle: (event) => fold.onOpen(event.currentTarget.open) })}>
        <summary className={SMALL_SUMMARY}>{t('content.harm.more')}</summary>
        <div className="mt-2 space-y-4 text-label">
          <dl className="grid gap-4 sm:grid-cols-2">
            {SUBJECTS.map((subject) => (
              <div key={subject} className="min-w-0">
                <dt className="font-medium">{t(`content.harm.${subject}`)}</dt>
                {LEVELS.map((level) => (
                  <dd key={level} className="text-secondary">
                    {t('content.harm.oneLevel', { level: t(`content.harm.level.${level}`), what: t(`content.harm.${subject}.${level}`) })}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
          <p>{t(`content.harm.away.${harm.away}`)}</p>
          <p>{t('content.harm.told', { roles: listOf(texts, harm.tell.map((role) => roleName(texts, role))) })}</p>
          {ANSWERS.map((answer) => (
            <div key={answer}>
              <h4 className="font-medium">{t(`content.harm.says.${answer}`)}</h4>
              {Object.entries(harm.says[answer] ?? words[answer]).map(([language, text]) => (
                <blockquote key={language} lang={language === 'any' ? undefined : language} className="mt-1 border-s-2 border-control ps-3 break-words whitespace-pre-line text-secondary">
                  <bdi>{visible(text)}</bdi>
                </blockquote>
              ))}
            </div>
          ))}
        </div>
      </details>
    </>
  )
}

/** What the one choice of a subject does not say. */
function ByPlace({ places }: { places: HarmPlaces }) {
  const texts = useTexts()
  const lines = SUBJECTS.filter((subject) => placesOf(places, subject).length > 0)
  if (lines.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-label text-secondary">
      {lines.map((subject) => (
        <li key={subject} className="break-words">
          {`${texts.t(`content.harm.${subject}`)}: ${placesText(texts, places, subject)}`}
        </li>
      ))}
    </ul>
  )
}

function HarmForm({ area, me, harm, words, asked, refresh }: Props) {
  const texts = useTexts()
  const { t } = texts
  const { form, isLocked, error } = useSettingDraft<HarmSetting | null>({ area: area.id, me: me.id, name: 'content', read: harmIn, isSame: (a, b) => (a === null || b === null ? a === b : changesOf(a, b).length === 0), refresh })
  const [isOpen, setOpen] = useState(false)
  /** How often somebody wanted to save what cannot be saved. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('fieldset[aria-invalid=true] input:enabled, textarea[aria-invalid=true]')?.focus()
  }, [tries])
  const fold = { isOpen, onOpen: setOpen }
  if (form === null) return <HarmFacts harm={harm} words={words} fold={fold}>{isLocked ? <p className="mt-1 text-label text-secondary">{t('content.change.locked')}</p> : <Failed error={error} />}</HarmFacts>

  const { now, file, draft, setting, change } = form
  const shown = draft ?? now
  // nothing can be saved until somebody has said yes or no to it, so nothing can be chosen either
  if (form.waiting) {
    return (
      <HarmFacts harm={harm} words={words} fold={fold}>
        <WaitingChange form={form} isHere={([first]) => first === 'harm'} changes={(is) => <Changes was={now} is={is} />} />
      </HarmFacts>
    )
  }
  if (shown === null) {
    return (
      <>
        <p className="text-secondary">{t(asked ? 'content.organization.harm.off' : 'content.harm.off')}</p>
        <Button className="mt-3" onClick={() => change(AT_FIRST)}>
          {t('content.harm.start')}
        </Button>
      </>
    )
  }
  const isWrong = ANSWERS.some((answer) => Object.values(shown.says[answer] ?? {}).some((text) => problemOfText(text) !== null)) || shown.tell.length === 0
  return (
    <div ref={box}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {SUBJECTS.map((subject) => (
          <OneSubject key={subject} subject={subject} harm={shown} file={file} onChange={(levels) => change(withLevels(shown, subject, levels, file))} />
        ))}
      </div>
      <ByPlace places={shown.places} />
      <p className="mt-3 text-label text-secondary">{t('content.harm.how')}</p>
      {!looksAtAll(shown) && <p className="mt-1 text-label text-secondary">{t('content.harm.off')}</p>}
      <details className="mt-2" open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className={SMALL_SUMMARY}>{t('content.harm.more')}</summary>
        <Details area={area.id} harm={shown} file={file} words={words} showsProblems={tries > 0} change={change} />
      </details>
      <SaveDraft
        form={form}
        title={t('content.harm.save.title')}
        valueWith={(harm, held) => contentWith(held, harm!)}
        needsSecond={draft !== null && letsMoreThrough(now, draft)}
        onWrong={
          isWrong
            ? () => {
                setOpen(true)
                setTries(tries + 1)
              }
            : undefined
        }
        onDone={() => setTries(0)}
      >
        <Changes was={now} is={draft} />
      </SaveDraft>
    </div>
  )
}

/** One list for a subject, as the picture of the plan has it. What the settings file does not allow cannot be chosen. */
function OneSubject({ subject, harm, file, onChange }: { subject: Subject; harm: HarmSetting; file: HarmSetting | null; onChange(levels: Levels): void }) {
  const { t } = useTexts()
  const levels = levelsOf(harm.places, subject)
  const choice = levels && choiceOf(levels)
  return (
    <label className="min-w-0 text-label">
      <span className="mb-1 block text-secondary">{t(`content.harm.${subject}`)}</span>
      <select value={choice ?? ''} onChange={(event) => onChange(CHOICES[event.target.value as Choice])} className={FIELD}>
        {choice === null && <option value="">{t(levels === null ? 'content.harm.choice.byPlace' : 'content.harm.choice.byLevel')}</option>}
        {(Object.keys(CHOICES) as Choice[]).map((one) => (
          <option key={one} value={one} disabled={isTooLoose(file, subject, CHOICES[one])}>
            {t(`content.harm.choice.${one}`)}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Each level, who is told, what holds while the small model is away, and what people read. */
function Details({ area, harm, file, words, showsProblems, change }: { area: string; harm: HarmSetting; file: HarmSetting | null; words: Words; showsProblems: boolean; change(next: HarmSetting): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  // an area has roles of its own beside the five, such as one for the people who care for employees
  const known = useAnswer('people.roles', { params: { area } }).data?.roles ?? []
  const roles = [...new Set<string>([...ROLES, ...known.map(({ role }) => role), ...harm.tell])]
  const nobody = harm.tell.filter((role) => known.some((one) => one.role === role && one.people === 0))
  return (
    <div className="mt-2 space-y-5 text-label">
      {file !== null && <p className="text-secondary">{t('content.harm.file')}</p>}
      {SUBJECTS.map((subject) => {
        const levels = levelsOf(harm.places, subject)
        return (
          <fieldset key={subject} className="min-w-0">
            <legend className="mb-1 font-medium">{t(`content.harm.${subject}`)}</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {LEVELS.map((level) => (
                <label key={level} className="flex min-w-0 flex-col justify-between">
                  <span className="mb-1 block text-secondary">{t('content.harm.oneLevel', { level: t(`content.harm.level.${level}`), what: t(`content.harm.${subject}.${level}`) })}</span>
                  <select value={levels?.[level] ?? ''} disabled={levels === null} onChange={(event) => change(withLevels(harm, subject, withLevel(levels!, level, event.target.value as HarmRule), file))} className={FIELD}>
                    {levels === null && <option value="">{t('content.harm.choice.byPlace')}</option>}
                    {RULES.map((rule) => (
                      <option key={rule} value={rule} disabled={levels !== null && isTooLoose(file, subject, withLevel(levels, level, rule))}>
                        {t(`content.harm.rule.${rule}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
      <fieldset aria-invalid={harm.tell.length === 0} aria-describedby={`${id}-tell`}>
        <legend className="font-medium">{t('content.harm.tell')}</legend>
        <p id={`${id}-tell`} className="text-secondary">
          {t('content.harm.tell.more')}
        </p>
        <div className="flex flex-wrap gap-x-5">
          {roles.map((role) => (
            <label key={role} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="size-4 shrink-0"
                checked={harm.tell.includes(role)}
                disabled={file?.tell.includes(role) ?? false}
                onChange={(event) => change({ ...harm, tell: event.target.checked ? [...harm.tell, role] : harm.tell.filter((one) => one !== role) })}
              />
              <span className="min-w-0 break-words">{roleName(texts, role)}</span>
            </label>
          ))}
        </div>
        {harm.tell.length === 0 && <p className="font-medium text-destructive">{t('content.harm.tell.nobody')}</p>}
        {nobody.length > 0 && <p className="font-medium">{t('content.harm.tell.empty', { roles: listOf(texts, nobody.map((role) => roleName(texts, role))) })}</p>}
      </fieldset>
      <label className="block max-w-prose">
        <span className="mb-1 block font-medium">{t('content.harm.away')}</span>
        <select value={harm.away} onChange={(event) => change({ ...harm, away: event.target.value as Harm['away'] })} className={FIELD}>
          {(['wait', 'go_on'] as const).map((one) => (
            <option key={one} value={one} disabled={one === 'go_on' && file?.away === 'wait'}>
              {t(`content.harm.away.${one}`)}
            </option>
          ))}
        </select>
      </label>
      {ANSWERS.map((answer) => (
        <OwnWords key={answer} answer={answer} harm={harm} words={words[answer]} showsProblems={showsProblems} change={change} />
      ))}
    </div>
  )
}

/** What somebody reads instead of an answer: the words of the program at first, and then those of the area. */
function OwnWords({ answer, harm, words, showsProblems, change }: { answer: AnswerName; harm: HarmSetting; words: Record<string, string>; showsProblems: boolean; change(next: HarmSetting): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const own = harm.says[answer]
  const texts = own ?? words
  const inOrder = [...LANGUAGE_FIRST.filter((one) => one in texts), ...Object.keys(texts).filter((one) => !(LANGUAGE_FIRST as readonly string[]).includes(one))]
  const names = new Intl.DisplayNames([language], { type: 'language' })
  const { [answer]: _, ...others } = harm.says
  return (
    <fieldset className="min-w-0">
      <legend className="font-medium">{t(`content.harm.says.${answer}`)}</legend>
      <p className="mb-2 text-secondary">{t(own ? 'content.harm.says.own' : 'content.harm.says.program')}</p>
      <div className="space-y-3">
        {inOrder.map((one) => {
          const problem = own ? problemOfText(texts[one]!) : null
          return (
            <div key={one}>
              <label htmlFor={`${id}-${one}`} className="mb-1 block text-secondary">
                {one === 'any' ? t('content.harm.says.any') : (names.of(one) ?? one)}
              </label>
              <textarea
                id={`${id}-${one}`}
                lang={one === 'any' ? undefined : one}
                rows={4}
                value={texts[one]}
                aria-invalid={showsProblems && problem !== null}
                aria-describedby={problem === null ? undefined : `${id}-${one}-problem`}
                // the words of the others stay beside it: somebody who writes in another language would read these ones otherwise
                onChange={(event) => change({ ...harm, says: { ...harm.says, [answer]: { ...texts, [one]: event.target.value } } })}
                className={FIELD}
              />
              {problem !== null && (
                <p id={`${id}-${one}-problem`} className="mt-1 font-medium text-destructive">
                  {t(problem)}
                </p>
              )}
            </div>
          )
        })}
      </div>
      {own && (
        <Button className="mt-2" onClick={() => change({ ...harm, says: others })}>
          {t('content.harm.says.back')}
        </Button>
      )}
    </fieldset>
  )
}

/** What will be different, in words. */
function Changes({ was, is }: { was: HarmSetting | null; is: HarmSetting | null }) {
  const texts = useTexts()
  const { t } = texts
  if (is === null) return <p className="text-label">{t('content.harm.off.then')}</p>
  const off: HarmPlaces = was?.places ?? withNothing(is.places)
  const sentence = (what: HarmChange): string => {
    if (what === 'away') return t(`content.harm.away.${is.away}`)
    if (what === 'tell') return t('content.harm.told', { roles: listOf(texts, is.tell.map((role) => roleName(texts, role))) })
    if ('answer' in what) return t('content.harm.change.words', { what: t(`content.harm.says.${what.answer}`) })
    return t('content.harm.change', { subject: t(`content.harm.${what.subject}`), now: subjectText(texts, is.places, what.subject), before: subjectText(texts, off, what.subject) })
  }
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {changesOf(was, is).map((what) => (
        <li key={typeof what === 'string' ? what : 'answer' in what ? what.answer : what.subject} className="break-words">
          {sentence(what)}
        </li>
      ))}
    </ul>
  )
}
const withNothing = (places: HarmPlaces): HarmPlaces =>
  Object.fromEntries(Object.keys(places).map((place) => [place, Object.fromEntries(SUBJECTS.map((subject) => [subject, CHOICES.let_through]))])) as unknown as HarmPlaces
