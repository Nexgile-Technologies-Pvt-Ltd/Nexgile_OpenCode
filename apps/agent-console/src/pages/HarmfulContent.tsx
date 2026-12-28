/**
 * Hate, threats, sexual content and self-harm in the texts of an area (SAF-4): what happens with each from which level on. Everybody with a role reads
 * it. Administrators change it here where the part `settings` is on: with a reason, and with a second administrator when more would go through.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice, ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import { momentIn } from '../ui/time.ts'
import {
  AT_FIRST, changesOf, type Choice, choiceOf, CHOICES, contentWith, type Harm, type HarmChange, harmIn, type HarmPlaces, type HarmSetting, isTooLoose, letsMoreThrough, type Levels, LEVELS, levelsOf, looksAtAll,
  type HarmRule, placesOf, problemOfText, RULES, type Subject, SUBJECTS, withLevel, withLevels,
} from './harm.ts'
import type { AreaOfMe } from './index.ts'

type Proposal = Answer<'settings.proposals'>['proposals'][number]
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
  /** Asks what holds now. */
  refresh(): void
}

export function HarmfulContent(props: Props) {
  const { t } = useTexts()
  const { area, harm } = props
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

const LOOKS: Record<HarmRule, string> = { refuse: 'bg-destructive-tint text-destructive', ask: 'bg-info-tint text-info', note: 'bg-fill-selected', let_through: 'bg-fill-selected text-secondary' }

/** For whoever reads it. */
function HarmFacts({ harm, words, children }: Pick<Props, 'harm' | 'words'> & { children?: ReactNode }) {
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
      <details className="mt-2">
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

interface Draft {
  harm: HarmSetting
  /** The newest change that the person has seen. */
  replaces: number | null
}

function HarmForm({ area, me, harm, words, refresh }: Props) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const params = { area: area.id }
  const settings = useAnswer('settings.list', { params })
  const proposals = useAnswer('settings.proposals', { params })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [wasSaved, setSaved] = useState(false)
  const [isOpen, setOpen] = useState(false)
  /** How often somebody wanted to save what cannot be saved. */
  const [tries, setTries] = useState(0)
  const outcome = useRef<'changed' | 'waits' | null>(null)
  const form = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('fieldset[aria-invalid=true] input:enabled, textarea[aria-invalid=true]')?.focus()
  }, [tries])
  const setting = settings.data?.settings.find(({ name }) => name === 'content')
  if (!setting) return <HarmFacts harm={harm} words={words}>{settings.error && <ErrorNotice error={settings.error} />}</HarmFacts>
  if (setting.may === 'locked' || setting.may === 'unknown') return <HarmFacts harm={harm} words={words}><p className="mt-1 text-label text-secondary">{t('content.harm.locked')}</p></HarmFacts>

  const number = setting.change?.number ?? null
  const [now, file] = [harmIn(setting.value), harmIn(setting.file)]
  const waiting = proposals.data?.proposals.find(({ name }) => name === 'content') ?? null
  const all = (): void => void Promise.all([settings.refresh(), proposals.refresh()]).then(refresh)
  const shown = draft?.harm ?? now
  // nothing can be saved until somebody has said yes or no to it, so nothing can be chosen either
  if (waiting) {
    return (
      <HarmFacts harm={harm} words={words}>
        <Waiting area={area} me={me} proposal={waiting} now={now} file={file} at={proposals.at} refresh={all} />
      </HarmFacts>
    )
  }
  if (shown === null) {
    return (
      <>
        <p className="text-secondary">{t('content.harm.off')}</p>
        <Button className="mt-3" onClick={() => setDraft({ harm: AT_FIRST, replaces: number })}>
          {t('content.harm.start')}
        </Button>
      </>
    )
  }
  const change = (next: HarmSetting): void => {
    setSaved(false)
    setDraft(now !== null && changesOf(now, next).length === 0 ? null : { harm: next, replaces: draft?.replaces ?? number })
  }
  const wasOvertaken = draft !== null && draft.replaces !== number
  const isWrong = ANSWERS.some((answer) => Object.values(shown.says[answer] ?? {}).some((text) => problemOfText(text) !== null)) || shown.tell.length === 0
  const send = async (reason: string): Promise<void> => {
    outcome.current = null
    outcome.current = (await client('settings.set', { params: { area: area.id, name: 'content' }, body: { value: contentWith(setting.value, draft!.harm), replaces: draft!.replaces, reason } })).state
  }
  const hasArrived = (): boolean => draft !== null && number !== draft.replaces && now !== null && changesOf(now, draft.harm).length === 0
  return (
    <div ref={form}>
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
        <Details harm={shown} file={file} words={words} showsProblems={tries > 0} change={change} />
      </details>
      {draft !== null && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-subtle pt-4">
          {isWrong ? (
            <Button
              look="main"
              onClick={() => {
                setOpen(true)
                setTries(tries + 1)
              }}
            >
              {t('content.harm.save')}
            </Button>
          ) : (
            <ReasonDialog
              label={t('content.harm.save')}
              look="main"
              title={t('content.harm.save.title')}
              confirm={t('content.harm.save')}
              reasonLabel={t('content.harm.reason')}
              send={send}
              failed={(failure) => <NotSaved failure={failure} />}
              refresh={all}
              at={settings.at === null || proposals.at === null ? null : Math.min(settings.at, proposals.at)}
              hasArrived={hasArrived}
              said={() => t(outcome.current === 'waits' ? 'content.harm.waits' : 'content.harm.saved')}
              onDone={() => {
                setDraft(null)
                setTries(0)
                setSaved(outcome.current !== 'waits')
                all()
              }}
            >
              <Changes was={now} is={draft.harm} />
              <p className="text-label text-secondary">{t(letsMoreThrough(now, draft.harm) ? 'content.harm.save.second' : 'content.harm.save.atOnce')}</p>
            </ReasonDialog>
          )}
          <Button
            onClick={() => {
              setDraft(null)
              setTries(0)
            }}
          >
            {t('content.harm.undo')}
          </Button>
          {wasOvertaken && (
            <div role="alert" className="basis-full">
              <Notice kind="bad">{t('content.harm.behind')}</Notice>
            </div>
          )}
        </div>
      )}
      {/* the dialog has said it aloud already */}
      {wasSaved && draft === null && <p className="mt-2 text-label font-medium text-success">{t('content.harm.saved')}</p>}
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
function Details({ harm, file, words, showsProblems, change }: { harm: HarmSetting; file: HarmSetting | null; words: Words; showsProblems: boolean; change(next: HarmSetting): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const roles = [...ROLES, ...harm.tell.filter((role) => !(ROLES as readonly string[]).includes(role))]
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

/** A change that more would go through with. Another administrator agrees or refuses, and whoever made it can take it back. */
function Waiting({ area, me, proposal, now, file, at, refresh }: { area: AreaOfMe; me: { id: string }; proposal: Proposal; now: HarmSetting | null; file: HarmSetting | null; at: number | null; refresh(): void }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const params = { area: area.id, proposal: proposal.id }
  const others = proposal.differences.filter(({ path }) => path[0] !== 'harm')
  const isAboutHarm = others.length < proposal.differences.length
  const isMine = me.id === proposal.by.id
  const back = proposal.value === null ? file : harmIn(proposal.value)
  const shared = { failed: (failure: Failure) => <NotSaved failure={failure} />, refresh, at, onDone: refresh, goesAway: true }
  if (!isAboutHarm) {
    return (
      <p className="mt-4 text-label">
        {t('content.harm.waits.other')}{' '}
        <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
          {t('content.harm.waits.look')}
        </Link>
      </p>
    )
  }
  return (
    <div className="mt-4">
      <Notice title={t('content.harm.waits')}>
        <p>{t('content.harm.waits.by', { who: proposal.by.name === null ? t('undo.somebody') : visible(proposal.by.name), at: momentIn(language, Date.parse(proposal.at)) })}</p>
        <blockquote className="my-2 border-s-2 border-control ps-3 break-words whitespace-pre-line">
          <bdi>{visible(proposal.reason)}</bdi>
        </blockquote>
        <Changes was={now} is={back} />
        {others.length > 0 && (
          <>
            <p className="mt-2">{t('content.harm.waits.more')}</p>
            <ul className="ms-4 list-disc font-mono text-mono-ui break-all">
              {others.map(({ path, before, after }) => (
                <li key={path.join('.')}>{`${visible(path.join('.'))}: ${visible(JSON.stringify(before) ?? '–')} → ${visible(JSON.stringify(after) ?? '–')}`}</li>
              ))}
            </ul>
          </>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {!isMine && !proposal.more && (
            <ReasonDialog
              label={t('content.harm.agree')}
              look="main"
              title={t('content.harm.agree.title')}
              confirm={t('content.harm.agree')}
              reasonLabel={null}
              send={() => client('settings.approve', { params, body: { digest: proposal.digest } })}
              said={() => t('content.harm.saved')}
              {...shared}
            >
              <Changes was={now} is={back} />
              <p className="text-label text-secondary">{t('content.harm.save.atOnce')}</p>
            </ReasonDialog>
          )}
          <ReasonDialog
            label={t(isMine ? 'content.harm.takeBack' : 'content.harm.refuse')}
            title={t(isMine ? 'content.harm.takeBack.title' : 'content.harm.refuse.title')}
            confirm={t(isMine ? 'content.harm.takeBack' : 'content.harm.refuse')}
            reasonLabel={t('content.harm.reason')}
            send={(reason) => client('settings.refuse', { params, body: { reason } })}
            said={() => t('content.harm.stays')}
            {...shared}
          >
            <p className="text-label">{t('content.harm.stays')}</p>
          </ReasonDialog>
        </div>
      </Notice>
    </div>
  )
}

const REFUSED: Record<string, TextKey> = {
  behind: 'content.harm.behind', waits_already: 'content.harm.waitsAlready', unchanged: 'content.harm.unchanged', looser: 'content.harm.looser', locked: 'content.harm.locked', other_value: 'content.harm.otherValue', own: 'content.harm.own',
  not_there: 'content.harm.notThere',
}

function NotSaved({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'content.harm.unsure')}</Notice>
  const words = error.reason === null ? undefined : REFUSED[error.reason]
  if (words === undefined) return <ErrorWords error={error} />
  return <Notice kind="bad" title={t(words)} />
}
