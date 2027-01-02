/**
 * The rules of the whole organisation in this Runtime (SAF-1, docs/agents/content-rules.md): which version holds in every area, what of it does not,
 * whether new ones come in from Studio, and a version from its signed file. Everybody with a role reads it. Whoever administers every area decides.
 */
import { type FormEvent, useId, useState } from 'react'
import { type Answer, ApiError } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { makersIn, placesIn } from '../models/goes-to.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice, ErrorWords } from '../ui/ErrorNotice.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Failed } from '../ui/Page.tsx'
import { ReasonDialog } from '../ui/ReasonDialog.tsx'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'

type Rules = Answer<'organization_rules.get'>
type Through = NonNullable<Rules['version']>['through']
const EVERY_MS = 10_000

const listOf = ({ language }: Texts, words: readonly string[]): string => new Intl.ListFormat(language, { type: 'conjunction', style: 'long' }).format(words)
/** `person:olivia@acme.example`, as the signed file says it. */
const personOf = (written: string): string => visible(written.replace(/^person:/, ''))
const throughText = ({ t }: Texts, { kind, name }: Through): string => t(`rules.through.${kind}`, { name: visible(name ?? t('shell.somebody')) })

const PROBLEMS = ['undecided', 'not_wanted', 'away', 'not_found', 'unknown_key', 'key_revoked', 'key_expired', 'bad_signature', 'format_too_new', 'other_organization', 'older_number', 'not_rules'] as const
type Problem = (typeof PROBLEMS)[number]
const isProblem = (problem: string): problem is Problem => PROBLEMS.includes(problem as Problem)
/** Of a newer Runtime there can be one that has no words here yet. */
const problemText = ({ t }: Texts, problem: string): string => (isProblem(problem) ? t(`rules.problem.${problem}`) : t('rules.problem.other', { code: visible(problem) }))

/** `timeZone`: of the area, which the page above it names. */
export function OrganizationRules({ area, timeZone, refresh }: { area: string; timeZone: string; /** Asks what holds in the area now. */ refresh(): void }) {
  const { t } = useTexts()
  const known = useAnswer('organization_rules.get', { params: { area } }, { every: EVERY_MS })
  const { data: rules, error } = known
  return (
    <section aria-labelledby="organization-rules" className="mt-8 max-w-4xl">
      <h2 id="organization-rules" className="mb-2 text-label-lg font-semibold">
        {t('rules.title')}
      </h2>
      {!rules && <Failed error={error} />}
      {rules && (
        <div className="space-y-4 rounded-lg border bg-paper px-4 py-4">
          <Version rules={rules} timeZone={timeZone} />
          <NotHeld rules={rules} />
          <FromStudio area={area} rules={rules} known={known} timeZone={timeZone} />
          {rules.mayDecide ? <FromFile area={area} known={known} refresh={refresh} /> : <p className="text-label text-secondary">{t('rules.whoDecides')}</p>}
        </div>
      )}
    </section>
  )
}

function Version({ rules: { version }, timeZone }: { rules: Rules; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  if (version === null) return <p>{t('rules.none')}</p>
  const { number, organization, approvedAt, approvedBy, writtenBy, reason, takenAt, through, models, memory, outside, clouds } = version
  return (
    <div className="space-y-1">
      <p className="flex items-baseline gap-2 font-medium">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-success" />
        <span className="min-w-0 break-words">{t('rules.holds', { number, name: visible(organization) })}</span>
      </p>
      <p className="text-label break-words text-secondary">
        {t('rules.approved', { who: personOf(approvedBy), at: momentIn(language, Date.parse(approvedAt), timeZone), writers: listOf(texts, writtenBy.map(personOf)) })} {t('rules.why', { reason: visible(reason) })}
      </p>
      <p className="text-label break-words text-secondary">
        {t('rules.taken', { at: momentIn(language, Date.parse(takenAt), timeZone) })} {throughText(texts, through)}
      </p>
      {models && (
        <p className="text-label break-words">
          {[...(models.names ? [t('rules.models.names', { names: listOf(texts, models.names.map(visible)) })] : []), ...(models.labels.length > 0 ? [t('rules.models.labels', { labels: listOf(texts, models.labels.map(visible)), count: models.labels.length })] : []), ...(models.notFrom.length > 0 ? [t('rules.models.notFrom', { names: makersIn(texts, models.notFrom) })] : []), ...(models.notIn.length > 0 ? [t('rules.models.notIn', { places: placesIn(texts, models.notIn) })] : [])].join(' ')}
        </p>
      )}
      {outside && <p className="text-label break-words">{outside.places.length === 0 ? t('rules.outside.nowhere') : t('rules.outside.only', { names: listOf(texts, outside.places.map(({ title }) => visible(title))) })}</p>}
      {memory && <p className="text-label break-words">{memory.services.length === 0 ? t('rules.memory.nowhere') : t('rules.memory.only', { names: listOf(texts, memory.services.map(({ title }) => visible(title))) })}</p>}
      {clouds && <p className="text-label break-words">{clouds.services.length === 0 ? t('rules.clouds.nowhere') : t('rules.clouds.only', { names: listOf(texts, clouds.services.map(({ title }) => visible(title))) })}</p>}
    </div>
  )
}

function NotHeld({ rules: { notHeld } }: { rules: Rules }) {
  const { t } = useTexts()
  if (notHeld.length === 0) return null
  return (
    <Notice kind="bad" title={t('rules.notHeld')}>
      <ul className="mt-1 list-disc space-y-1 ps-5">
        {notHeld.map(({ what, why }) => (
          <li key={what} className="wrap-anywhere">
            <code>{visible(what)}</code>: {t(`rules.notHeld.${why}`, { part: what === 'content.sources' || what === 'content.whatWasDone' || what === 'content.everyQuestion' ? 'answer_sources' : 'organization_rules' })}
          </li>
        ))}
      </ul>
      <p className="mt-1">{t('rules.notHeld.rest')}</p>
    </Notice>
  )
}

function FromStudio({ area, rules, known, timeZone }: { area: string; rules: Rules; known: Shown<Rules>; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const { studio, offered, takes, isLocked, choice, mayDecide } = rules
  if (studio === null) return <p className="border-t border-subtle pt-4 text-label text-secondary">{t('rules.studio.none')}</p>
  return (
    <div className="space-y-2 border-t border-subtle pt-4">
      <h3 className="font-medium">{t('rules.studio')}</h3>
      <Said when={offered && `${offered.number}/${offered.problem}`} className="empty:hidden">
        {offered && offered.problem !== 'not_wanted' && (
          <Notice kind={offered.problem === 'undecided' || offered.problem === 'away' ? 'info' : 'bad'} title={t('rules.offered', { number: offered.number })}>
            <p>{problemText(texts, offered.problem)}</p>
          </Notice>
        )}
      </Said>
      <p>{t(takes === null ? 'rules.studio.undecided' : takes ? 'rules.studio.takes' : 'rules.studio.takesNot', { name: visible(studio.organization) })}</p>
      {offered?.problem === 'not_wanted' && <p className="text-label text-secondary">{t('rules.offered', { number: offered.number })}</p>}
      {isLocked ? (
        <p className="text-label text-secondary">{t('rules.studio.locked')}</p>
      ) : (
        choice && (
          <p className="text-label break-words text-secondary">
            {t('rules.studio.decided', { at: momentIn(language, Date.parse(choice.at), timeZone) })} {throughText(texts, choice.by)} {t('rules.why', { reason: visible(choice.reason) })}
          </p>
        )
      )}
      {mayDecide && !isLocked && (
        <div className="flex flex-wrap gap-2">
          {takes !== true && <Decide key="yes" takes area={area} known={known} />}
          {takes !== false && <Decide key="no" takes={false} area={area} known={known} />}
        </div>
      )}
    </div>
  )
}

function Decide({ takes, area, known }: { takes: boolean; area: string; known: Shown<Rules> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const way = takes ? 'take' : 'takeNot'
  return (
    <ReasonDialog
      label={t(`rules.${way}`)}
      look={takes ? 'main' : 'usual'}
      confirmLook="main"
      title={t(`rules.${way}.title`)}
      confirm={t(`rules.${way}.now`)}
      reasonLabel={t('rules.reason')}
      send={(reason) => client('organization_rules.choose', { params: { area }, body: { takes, reason } })}
      failed={({ error, isHeard: isKnown }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isKnown ? 'shell.notDone' : 'rules.unsure')}</Notice>)}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.takes === takes}
      said={() => t(takes ? 'rules.take.done' : 'rules.takeNot.done')}
      onDone={() => void known.refresh()}
      goesAway
    >
      <p className="text-label">{t(`rules.${way}.more`)}</p>
    </ReasonDialog>
  )
}

/** `before`: the version that held when the file was sent. */
type Sent = 'idle' | 'missing' | 'empty' | 'sends' | { taken: number } | ApiError | { lost: Lost; before: number | null }

function FromFile({ area, known, refresh }: { area: string; known: Shown<Rules>; refresh(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const [state, setState] = useState<Sent>('idle')
  const now = known.data?.version?.number ?? null
  const lost = typeof state === 'object' && 'lost' in state ? state : null
  const isKnown = lost !== null && isHeard(known.at, lost.lost.since)
  // the answer got lost, and the version that holds says that it was done
  const taken = typeof state === 'object' && 'taken' in state ? state.taken : isKnown && now !== lost.before ? now : null
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const form = event.currentTarget
    const file = new FormData(form).get('file')
    // no file chosen is one without a name
    if (!(file instanceof File) || file.size === 0) return setState(file instanceof File && file.name !== '' ? 'empty' : 'missing')
    setState('sends')
    try {
      const { version } = await client('organization_rules.take', { params: { area }, body: new Blob([file], { type: 'application/json' }) })
      setState({ taken: version!.number })
    } catch (error) {
      const failure = failureOf(error)
      setState(failure instanceof Lost ? { lost: failure, before: now } : failure)
    }
    void known.refresh()
    refresh()
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-2 border-t border-subtle pt-4">
      <h3 className="font-medium">{t('rules.file')}</h3>
      <p className="text-label text-secondary">{t('rules.file.about')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-0 text-label">
          <span className="mb-1 block text-secondary">{t('rules.file.choose')}</span>
          <input name="file" type="file" accept=".json,application/json" aria-invalid={state === 'missing' || state === 'empty'} aria-describedby={`${id}-problem`} className="max-w-full text-label file:me-3 file:rounded-md file:border file:border-control file:bg-paper file:px-3 file:py-1 pointer-coarse:min-h-11" />
        </label>
        <Button type="submit" disabled={state === 'sends'}>
          {t('rules.file.take')}
        </Button>
      </div>
      <Said when={`${state === 'sends'}/${taken}`} className="empty:hidden">
        {taken !== null && <Notice kind="good">{t('rules.file.taken', { number: taken })}</Notice>}
      </Said>
      <div role="alert" className="empty:hidden">
        {(state === 'missing' || state === 'empty') && <p id={`${id}-problem`} className="text-label font-medium text-destructive">{t(state === 'empty' ? 'rules.file.empty' : 'rules.file.missing')}</p>}
        {state instanceof ApiError &&
          (state.reason !== null && isProblem(state.reason) ? (
            <Notice kind="bad" title={t('rules.file.refused')}>
              <p>{problemText(texts, state.reason)}</p>
            </Notice>
          ) : (
            <ErrorNotice error={state} />
          ))}
        {lost !== null && taken === null && <Notice kind="bad">{t(isKnown ? 'shell.notDone' : 'rules.unsure')}</Notice>}
      </div>
    </form>
  )
}
