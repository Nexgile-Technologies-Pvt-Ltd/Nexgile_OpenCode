/**
 * One approval. What matters stands first: what will happen, whether it can be undone, and how much. Then what it rests on, and at the end the
 * decision, which says all three once more, so that nobody hears a button before them.
 */
import { useEffect } from 'react'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import type { Times } from '../../runs/times.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import { byQuestion, type Before, type Seen as SeenData } from '../earlier.ts'
import { moneyIn } from '../money.ts'
import { askerOf, limitWords, type Now, roleName, toolName, type Approval } from '../words.ts'
import { AskedOutside } from './AskedOutside.tsx'
import { Before as DidBefore } from './Before.tsx'
import { Changes } from './Changes.tsx'
import { Decide } from './Decide.tsx'
import { FilesBehind } from './GivenFiles.tsx'
import { NowOfAll, NowOfOne, useNowOf } from './Now.tsx'
import { CaseLine, Section, TrueValues, Until, Ways, type InboxPlace } from './parts.tsx'
import { Earlier, SaidBefore } from './Said.tsx'
import { OutsideBox, Values } from './Values.tsx'

/** Somebody else can be faster. */
const EVERY_MS = 5000

/** `onNone`: there is no such approval, or it is not for this person. The same address can be a question. */
export function ApprovalPage({ place, id, onNone }: { place: InboxPlace; id: string; onNone(): void }) {
  const { t } = useTexts()
  const known = useAnswer('approvals.get', { params: { area: place.area.id, approval: id } }, { every: EVERY_MS })
  const isNone = known.error?.code === 'not_found'
  useEffect(() => {
    if (isNone) onNone()
  }, [isNone])
  const view = known.data
  const times = useTimes(view?.run.createdAt, view?.endsAt)
  if (isNone) return null
  return (
    <Page title={view?.title ? visible(view.title) : t('inbox.approval')} known={known}>
      {view && (
        <div className="max-w-3xl space-y-6">
          <Standing place={place} view={view} times={times} />
          <Head place={place} view={view} times={times} />
          <TrueValues kinds={view.trueValues} />
          {view.values === 'shown' && <Basis place={place} view={view} times={times} />}
          <DidBefore place={place} view={view} times={times} />
          <SaidBefore view={view} times={times} />
          <AskedOutside area={place.area.id} outside={view.outside} times={times} refresh={known.refresh} at={known.at} />
          <Earlier view={view} times={times} />
          <Decide place={place} view={view} at={known.at} refresh={known.refresh} times={times} />
          <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>
          <Ways place={place} id={id} />
        </div>
      )}
    </Page>
  )
}

/** An approval that is not open any more says so before everything else. It is read out when it changes under the eyes. */
function Standing({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  const people = [...new Set(view.decisions.filter(({ answer }) => answer === (view.state === 'refused' ? 'no' : 'yes')).map(({ person }) => visible(person)))].join(', ')
  // people said yes, and a rule or a limit refused the action all the same: whoever said yes comes here from an email
  const stand = view.state === 'given' && view.endedReason ? 'notDone' : view.state
  return (
    <Said isAside>
      {stand !== 'open' && (
        <Notice kind={stand === 'notDone' ? 'bad' : stand === 'given' || stand === 'used' ? 'good' : 'info'} title={t(`inbox.state.${stand}`, { people: people || t('inbox.somebody') })}>
          <p>{t(stand === 'given' && view.takesBack ? 'inbox.state.given.takesBack' : `inbox.state.${stand}.more`)}</p>
          {view.endedReason && (stand === 'withdrawn' || stand === 'notDone') && <p className="break-words">{visible(view.endedReason)}</p>}
          {view.endedAt && <p className="text-secondary">{times.moment(view.endedAt)}</p>}
          {view.replacedBy && (
            <p className="mt-1">
              <Link to={areaPath(place.area.id, 'inbox', view.replacedBy) + place.search} className="font-medium underline underline-offset-2">
                {t('inbox.replaced')}
              </Link>
            </p>
          )}
        </Notice>
      )}
      {view.values !== 'shown' && (
        <Notice>{t(`inbox.sight.${view.values}`, { at: times.moment(view.until), role: roleName(texts, view.role) })}</Notice>
      )}
    </Said>
  )
}

function Head({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  return (
    <div className="space-y-3">
      <p>{t(view.takesBack ? 'inbox.what.takesBack' : 'inbox.what')}</p>
      <Undo effect={view.effect} />
      {view.amount && <p className="text-title break-words">{moneyIn(language, view.amount)}</p>}
      {view.limits.map((limit) => {
        const words = limitWords(texts, limit)
        return (
          <div key={limit.name} className="text-label">
            <p>{words.limit}</p>
            <p className={words.isShort ? 'font-semibold text-destructive' : 'text-secondary'}>{words.isShort ? t('inbox.limit.short', { left: words.left }) : t('inbox.limit.left', { left: words.left, after: words.after })}</p>
          </div>
        )
      })}
      <div className="text-label">
        <CaseLine area={place.area} run={view.run} />
        {view.state === 'open' && (
          <p>
            <Until until={view.until} times={times} now={now} />
          </p>
        )}
      </div>
      {view.takenBack && <Notice title={t('inbox.takenBack', { who: view.takenBack.person ?? t('inbox.somebody'), at: times.moment(view.takenBack.at) })}>{t('inbox.takenBack.yes')}</Notice>}
      {view.run.isTest && <Notice>{t('runs.head.test')}</Notice>}
    </div>
  )
}

/** Its words carry it: the colour and the sign only repeat them. */
export function Undo({ effect, id }: { effect: Approval['effect']; id?: string }) {
  const { t } = useTexts()
  return (
    <p id={id} className={effect === 'final' ? 'font-semibold text-destructive' : 'font-medium'}>
      {effect === 'final' && <span aria-hidden>⚠ </span>}
      {t(`inbox.effect.${effect}`)}
    </p>
  )
}

/** What it is done with, the data behind it, what is different from the last time, and why a person is asked. */
function Basis({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <>
      <Section title={t('inbox.input')}>
        <OutsideBox source={t('inbox.input.source', { action: toolName(view.names, 'action', view.action) })} note={t('inbox.fromOutside')}>
          <Values value={view.input} fields={view.inputFields} times={times} />
        </OutsideBox>
      </Section>
      {view.files.length > 0 && (
        <Section title={t('inbox.files')}>
          <p className="mb-2 text-label text-secondary">{t('inbox.files.note')}</p>
          <FilesBehind area={place.area.id} files={view.files} {...(place.area.features?.includes('files') && { action: view })} />
        </Section>
      )}
      <Section title={t('inbox.data')}>
        {view.seen.length === 0 ? (
          <p className="text-label text-secondary">{t('inbox.data.none')}</p>
        ) : view.state === 'open' ? (
          <SeenAndNow place={place} view={view} times={times} />
        ) : (
          <AllSeen view={view} times={times} />
        )}
      </Section>
      <Changes view={view} times={times} />
      <WhyAsked view={view} />
    </>
  )
}

/** Which rule wants that a person looks, and what a server of the company said about it. */
export function WhyAsked({ view }: { view: Approval }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Section title={t('inbox.why')}>
      <p className="break-words">{askerOf(texts, view.askedBy, view.names)}</p>
      {view.hasOpenDocuments && view.askedBy !== 'documents-check' && <p className="mt-1 break-words">{t('inbox.why.documents')}</p>}
      {view.checks.map((check) => (
        <CompanyCheck key={check.name} {...check} />
      ))}
      {view.because && (
        <p className="mt-1 text-label break-words">
          {t('inbox.why.when')} <code className="font-mono text-mono-ui">{visible(view.because)}</code>
        </p>
      )}
    </Section>
  )
}

/** What a server of the company said, in its words. They come from outside of the Runtime. */
function CompanyCheck({ name, reason, isAway }: Approval['checks'][number]) {
  const { t } = useTexts()
  if (reason === null) return <p className="mt-1 text-label break-words">{t(isAway ? 'inbox.why.company.away' : 'inbox.why.company.silent', { name: visible(name) })}</p>
  return (
    <div className="mt-2">
      <OutsideBox source={t('inbox.why.company.says', { name: visible(name) })}>
        <p className="break-words">
          <bdi>{visible(reason)}</bdi>
        </p>
      </OutsideBox>
    </div>
  )
}

/** Once it is decided, the data stands there as it was, and no system is asked any more. */
function SeenAndNow({ place, view, times }: { place: InboxPlace; view: Approval; times: Times }) {
  const now = useNowOf(place, view.id)
  return (
    <>
      <NowOfAll now={now} times={times} />
      <AllSeen view={view} times={times} now={now.data} />
    </>
  )
}

export function AllSeen({ view, times, now }: { view: Approval; times: Times; now?: Now }) {
  const { t } = useTexts()
  return (
    <>
      <ul className="space-y-3">
        {byQuestion(view.seen).map(({ seen, before }) => (
          <li key={seen.receipt}>
            <Seen seen={seen} before={before} view={view} times={times} now={now} />
          </li>
        ))}
      </ul>
      {view.seenLeftOut > 0 && <p className="mt-3 text-label text-secondary">{t('inbox.data.leftOut', { count: view.seenLeftOut })}</p>}
    </>
  )
}

function Seen({ seen, before, view, times, now }: { seen: SeenData; before: Before[]; view: Approval; times: Times; now: Now | undefined }) {
  const { t } = useTexts()
  const { source, at, forPerson, values, question } = seen
  const name = source.kind === 'unknown' ? t('inbox.data.unknown') : toolName(view.names, source.kind, source.id)
  const note = [at && t('inbox.data.at', { at: times.moment(at) }), forPerson && t('inbox.data.for', { person: visible(forPerson) }), values === 'shown' && t('inbox.fromOutside')].filter(Boolean).join(' · ')
  return (
    <OutsideBox source={name} note={note}>
      <NowOfOne now={now} receipt={seen.receipt} fields={seen.fields} times={times} />
      {values === 'shown' && question !== null && question !== undefined && (
        <details className="mb-2">
          <summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{t('inbox.data.question')}</summary>
          <Values value={question} fields={seen.questionFields} times={times} />
        </details>
      )}
      <Answer seen={seen} times={times} />
      {before.length > 0 && <ReadBefore before={before} times={times} now={now} />}
    </OutsideBox>
  )
}

function Answer({ seen: { values, data, fields, forPerson }, times }: { seen: SeenData; times: Times }) {
  const { t } = useTexts()
  return values === 'shown' ? <Values value={data} fields={fields} times={times} /> : <p className="font-medium">{t(`inbox.data.${values}`, { person: visible(forPerson ?? '') })}</p>
}

/** The earlier answers to the same question. They stay folded, but for one that the system answers in another way now. */
function ReadBefore({ before, times, now }: { before: Before[]; times: Times; now: Now | undefined }) {
  const { t } = useTexts()
  const other = before.find(({ is }) => is === 'other')
  const words = before.every(({ is }) => is === 'same') ? 'same' : other ? 'other' : 'plain'
  return (
    <details className="mt-2 border-t border-dashed border-control pt-2" open={before.some(({ seen }) => now?.changes.some(({ receipt }) => receipt === seen.receipt)) || undefined}>
      <summary className={`min-h-6 cursor-pointer pointer-coarse:min-h-11 ${other ? 'font-medium' : 'text-secondary'}`}>
        {t(`inbox.data.before.${words}`, { count: before.length, at: other?.seen.at ? times.moment(other.seen.at) : '' })}
      </summary>
      <ul className="mt-1 divide-y divide-subtle">
        {before.map(({ seen, is }) => (
          <li key={seen.receipt} className="py-2">
            <p className="text-secondary">{seen.at && t('inbox.data.at', { at: times.moment(seen.at) })}</p>
            <NowOfOne now={now} receipt={seen.receipt} fields={seen.fields} times={times} />
            {is === 'same' ? <p>{t('inbox.data.before.equal')}</p> : <Answer seen={seen} times={times} />}
          </li>
        ))}
      </ul>
    </details>
  )
}
