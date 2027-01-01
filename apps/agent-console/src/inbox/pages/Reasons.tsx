/** Why a person is asked for a yes, what was read before, and whether it can be undone: on the page of the approval and in a conversation. */
import { useId } from 'react'
import { checkIn } from '@nexgile/agent-spec/content'
import { replacedText } from '../../runs/replaced.ts'
import type { Times } from '../../runs/times.ts'
import { AGAINST_RULE } from '../../rules/against.ts'
import type { AgainstRuleProps } from '../../rules/pages/AgainstRule.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { byQuestion, type Before, type Seen as SeenData } from '../earlier.ts'
import { askerOf } from '../asker.ts'
import { type Now, toolName, type Approval } from '../words.ts'
import { NowOfOne } from './Now.tsx'
import { Section } from './parts.tsx'
import { ProgramSeen } from './ProgramSeen.tsx'
import { OutsideBox, Values } from './Values.tsx'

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

/** Which rule wants that a person looks, and what a server of the company said about it. */
export function WhyAsked({ view }: { view: Approval }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Section title={t('inbox.why')}>
      {/* what stands in a file says it better than that something was found */}
      {!(view.askedBy === 'content-check' && (view.inFiles.length > 0 || view.checks.some(({ judged }) => judged !== null))) && !(view.askedBy === 'system-check' && view.asksFirst.length > 0) && <p className="break-words">{askerOf(texts, view.askedBy, view.names)}</p>}
      {view.asksFirst.map((reason) => (
        <p key={reason} className="mt-1 break-words first:mt-0">{t(`inbox.why.first.${reason}`)}</p>
      ))}
      {view.isMarked && <p className="mt-1 break-words">{t('inbox.why.marked')}</p>}
      {view.hasOpenDocuments && view.askedBy !== 'documents-check' && <p className="mt-1 break-words">{t('inbox.why.documents')}</p>}
      {view.isCalculated && view.askedBy !== 'calculation-check' && <p className="mt-1 break-words">{t('inbox.why.calculated')}</p>}
      {view.inFiles.map((file) => (
        <InFile key={file.id} file={file} />
      ))}
      {view.checks.map(({ judged, ...check }, at) => (judged === null ? <CompanyCheck key={check.name} {...check} /> : <OpenPage<AgainstRuleProps> key={at} page={AGAINST_RULE} {...judged} name={check.name} reason={check.reason} />))}
      {view.because && (
        <p className="mt-1 text-label break-words">
          {t('inbox.why.when')} <code className="font-mono text-mono-ui">{visible(view.because)}</code>
        </p>
      )}
    </Section>
  )
}

/** What the check of the content found in a file that goes out. In a file nothing is hidden, so whoever says yes sends it too. */
function InFile({ file: { name, found, isUnread } }: { file: Approval['inFiles'][number] }) {
  const { t, language } = useTexts()
  const about = { name: name === null ? t('inbox.why.file.noName') : visible(name) }
  const what = found.length === 0 ? null : replacedText(found, { t, list: (all) => new Intl.ListFormat(language).format(all) })
  return <p className="mt-1 break-words">{isUnread ? t('inbox.why.file.unread', about) : what === null ? t('inbox.why.file.holds', about) : t('inbox.why.file.found', { ...about, what })}</p>
}

/** What a server of the company said, in its words. They come from outside of the Runtime, but for those of our own check. */
function CompanyCheck({ name: by, reason: said, isAway }: Omit<Approval['checks'][number], 'judged'>) {
  const { t, language } = useTexts()
  const { name, reason, isOurs } = checkIn(language, by, said)
  if (isOurs && reason !== null) return <p className="mt-1 break-words">{reason}</p>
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
      <OnBench view={view} />
    </>
  )
}

/** The page of the workbench shows what was done there better than this one could. */
function OnBench({ view: { seenOnBench } }: { view: Approval }) {
  const { t } = useTexts()
  return seenOnBench > 0 ? <p className="mt-3 text-label text-secondary">{t('inbox.data.onBench', { count: seenOnBench })}</p> : null
}

function Seen({ seen, before, view, times, now }: { seen: SeenData; before: Before[]; view: Approval; times: Times; now: Now | undefined }) {
  const { t } = useTexts()
  const captionId = useId()
  const { source, at, forPerson, values, question } = seen
  const isCode = source.kind === 'code'
  const name = isCode ? t('inbox.data.code') : source.kind === 'unknown' ? t('inbox.data.unknown') : toolName(view.names, source.kind, source.id)
  const note = [at && !isCode && t('inbox.data.at', { at: times.moment(at) }), forPerson && t('inbox.data.for', { person: visible(forPerson) }), values === 'shown' && t('inbox.fromOutside')].filter(Boolean).join(' · ')
  return (
    <OutsideBox source={name} note={note} captionId={captionId}>
      <NowOfOne now={now} receipt={seen.receipt} fields={seen.fields} times={times} />
      {values === 'shown' && !isCode && question !== null && question !== undefined && (
        <details className="mb-2">
          <summary aria-describedby={captionId} className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{t('inbox.data.question')}</summary>
          <Values value={question} fields={seen.questionFields} times={times} />
        </details>
      )}
      <Answer seen={seen} times={times} />
      {before.length > 0 && <ReadBefore before={before} times={times} now={now} />}
    </OutsideBox>
  )
}

function Answer({ seen: { source, values, question, data, fields, forPerson }, times }: { seen: SeenData; times: Times }) {
  const { t } = useTexts()
  if (source.kind === 'code' && values === 'shown') return <ProgramSeen question={question} data={data} />
  // a program does not say whose data it has used
  if (source.kind === 'code' && values === 'other_person') return <p className="font-medium">{t('inbox.data.other_person.code')}</p>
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
