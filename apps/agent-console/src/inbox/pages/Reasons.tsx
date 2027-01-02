/** Why a person is asked for a yes, and what was read before: on the page of the approval and in a conversation. */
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
import { Translated } from '../in-language.tsx'
import { toolName } from '../tool-name.ts'
import type { Approval, Now } from '../words.ts'
import { NowOfOne } from './Now.tsx'
import { Section } from './parts.tsx'
import { ProgramSeen } from './ProgramSeen.tsx'
import { OutsideBox, Values } from './Values.tsx'

/** Which rule wants that a person looks, and what a server of the company said about it. */
export function WhyAsked({ view }: { view: Approval }) {
  const texts = useTexts()
  const { t } = texts
  // what stands in a file says it better than that something was found
  const isBelow = (by: string): boolean => (by === 'content-check' && (view.inFiles.length > 0 || view.checks.some(({ judged }) => judged !== null))) || (by === 'system-check' && view.asksFirst.length > 0)
  // that somebody was hurt comes before everything else
  const all = [view.askedBy, ...view.alsoBy].filter((by) => !isBelow(by)).toSorted((a, b) => Number(b === 'danger-check') - Number(a === 'danger-check'))
  return (
    <Section title={t('inbox.why')}>
      {all.length > 1 ? (
        <>
          <p>{t('inbox.why.all')}</p>
          <ul className="mt-1 list-disc space-y-1 ps-5">{all.map((by) => <li key={by} className="break-words">{askerOf(texts, by, view.names)}</li>)}</ul>
        </>
      ) : (
        all.map((by) => <p key={by} className="break-words">{askerOf(texts, by, view.names)}</p>)
      )}
      {view.asksFirst.map((reason) => (
        <p key={reason} className="mt-1 break-words first:mt-0">{t(`inbox.why.first.${reason}`)}</p>
      ))}
      {view.isMarked && <p className="mt-1 break-words">{t('inbox.why.marked')}</p>}
      {view.hasOpenDocuments && !all.includes('documents-check') && <p className="mt-1 break-words">{t('inbox.why.documents')}</p>}
      {view.isCalculated && !all.includes('calculation-check') && <p className="mt-1 break-words">{t('inbox.why.calculated')}</p>}
      {view.inFiles.map((file) => (
        <InFile key={file.id} file={file} />
      ))}
      {view.inFiles.some(({ beside }) => beside.length > 0) && <p className="mt-1 break-words">{t('inbox.why.file.beside.then')}</p>}
      {view.checks.map(({ judged, ...check }, at) => (judged === null ? <CompanyCheck key={check.name} {...check} /> : <OpenPage<AgainstRuleProps> key={at} page={AGAINST_RULE} {...judged} name={check.name} reason={check.reason} />))}
      {view.because && (
        <p className="mt-1 text-label break-words">
          {t('inbox.why.when')} <code className="font-mono text-mono-ui">{visible(view.because)}</code>
        </p>
      )}
      {view.because && <Translated text={view.because} />}
    </Section>
  )
}

/** What the check of the content found in a file that goes out. In a file nothing is hidden, so whoever says yes sends it too. */
function InFile({ file: { name, found, beside, isUnread } }: { file: Approval['inFiles'][number] }) {
  const { t, language } = useTexts()
  const about = { name: name === null ? t('inbox.why.file.noName') : visible(name) }
  const what = found.length === 0 ? null : replacedText(found, { t, list: (all) => new Intl.ListFormat(language).format(all) })
  return (
    <>
      {(isUnread || what !== null || beside.length === 0) && <p className="mt-1 break-words">{isUnread ? t('inbox.why.file.unread', about) : what === null ? t('inbox.why.file.holds', about) : t('inbox.why.file.found', { ...about, what })}</p>}
      {beside.length > 0 && <BesidePages name={about.name} beside={beside} />}
    </>
  )
}

/** It goes to somebody outside, and this stands on none of its pages. Whoever sends it has most often not thought of it, so each kind has a line with what it is called. */
function BesidePages({ name, beside }: { name: string; beside: Approval['inFiles'][number]['beside'] }) {
  const { t, language } = useTexts()
  const inWords = ({ what, count, names, inside }: (typeof beside)[number]): string => {
    const quoted = names.map((one) => (what === 'hidden_slides' ? visible(one) : t('inbox.why.file.beside.sheet', { name: visible(one) })))
    const words = t(`inbox.why.file.beside.${what}`, { count, names: new Intl.ListFormat(language).format(names.length > 0 && names.length < count && what !== 'hidden_cells' ? [...quoted, t('inbox.why.file.beside.more')] : quoted) })
    return inside === null ? words : t('inbox.why.file.beside.inside', { what: words, name: visible(inside) })
  }
  return (
    <div className="mt-1 break-words">
      <p>{t('inbox.why.file.beside', { name })}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {beside.map((one, at) => (
          <li key={at}>{inWords(one)}</li>
        ))}
      </ul>
    </div>
  )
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
        <Translated text={reason} />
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
