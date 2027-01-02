/**
 * What would come of a yes, as the system itself says it: the finished letter or post in the name of an account, who gets it, who is left out, what it
 * costs. Exactly this is done afterwards, so it stands before the input, on the page of the approval and in a conversation.
 */
import type { SEEN_BY, SeenBy } from '@nexgile/agent-spec/shown-before'
import { useState } from 'react'
import { addressOf } from '../../api/client.ts'
import { isDay, type Times } from '../../runs/times.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { Said } from '../../ui/Voice.tsx'
import type { Approval } from '../words.ts'
import { FileLink } from './GivenFiles.tsx'
import { Section } from './parts.tsx'
import { LongText, OutsideBox, RuledRow } from './Values.tsx'
import type { WhatChangesProps } from './WhatChanges.tsx'

type Comes = NonNullable<Approval['shows']>
type Part = Comes['parts'][number]
export interface ComesOfItProps {
  area: string
  view: Pick<Approval, 'shows' | 'files' | 'asksFirst'>
  times: Times
}

/** Few changes have such a table, so its code comes with it. */
const CHANGES = { path: 'inbox/changes', load: async () => (await withLateTexts(import('./WhatChanges.tsx'), 'inbox.comes', 'inbox.comes.rights', 'inbox.comes.versions')).WhatChanges }
/** So many names at first, and so much of a letter: a usual one stands there as a whole. */
const FIRST_NAMES = 10
const FIRST_SIGNS = 3_000
const FIRST_CHANGES = 10
const TIMES: ReadonlyArray<Comes['facts'][number]['kind']> = ['at', 'until', 'begins', 'ends']

export function ComesOfIt({ area, view: { shows, files, asksFirst }, times }: ComesOfItProps) {
  const { t } = useTexts()
  if (shows === null) return null
  const { as, parts, others, people, records, facts, rights, versions } = shows
  const isPublic = asksFirst.includes('public')
  // of a change of rights or of a version the table says it all, and the part only names the thing
  const isNamed = rights !== undefined || versions !== undefined
  const hasTexts = !isNamed && parts.some(({ title, text, files: with_ }) => title !== null || text !== null || with_.length > 0)
  const isChange = parts.some(({ before }) => before !== undefined)
  // of an email often nothing else is known before than what the company has below it
  const goesOut = hasTexts || facts.some(({ kind }) => kind === 'below')
  return (
    <Section title={t(goesOut && !asksFirst.includes('deletes') && !isChange ? 'inbox.comes.text' : 'inbox.comes.records')}>
      <div className="space-y-3">
        {(as || isPublic) && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {as && (
              // with several accounts of one company, this is what goes wrong
              <span className="min-w-0 break-words">
                <span className="text-label text-secondary">{t(asksFirst.includes('deletes') ? 'inbox.comes.by' : 'inbox.comes.as')}</span> <bdi className="text-title">{visible(as.handle ?? as.name)}</bdi>
              </span>
            )}
            {isPublic && <Pill tone="bad">{t('inbox.comes.public')}</Pill>}
          </p>
        )}
        {parts.length > 0 && (
          <OutsideBox source={t('inbox.comes.source')} note={t('inbox.comes.note')}>
            {hasTexts ? isChange ? <Changes area={area} shows={shows} files={files} /> : <Letters area={area} shows={shows} files={files} /> : <Names names={parts.map(({ to, title }) => to ?? title ?? '')} />}
          </OutsideBox>
        )}
        {isNamed && <OpenPage<WhatChangesProps> page={CHANGES} rights={rights} versions={versions} times={times} />}
        <ul className="space-y-1 text-label">
          {facts.map(({ kind, value }, index) => kind === 'keeps' && <Sum key={index}>{t('inbox.comes.keeps', { version: visible(value) })}</Sum>)}
          {people !== null && <Sum>{t('inbox.comes.people', { count: people })}</Sum>}
          {records !== null && <Sum>{t('inbox.comes.changes', { count: records })}</Sum>}
        </ul>
        <LeftOut all={shows.leftOut} />
        <Facts shows={shows} times={times} />
        {others.length > 0 && !hasTexts && <Names names={others} />}
      </div>
    </Section>
  )
}

const Sum = ({ children }: { children: string }) => (
  <li className="flex items-start gap-2">
    <Icon name="check" className="mt-0.5 size-4 shrink-0" />
    <span className="min-w-0 break-words">{children}</span>
  </li>
)

/** Words that take the place of others: people compare them, so all of them stand below each other. */
function Changes({ area, shows: { as, parts, others }, files }: { area: string; shows: Comes; files: Approval['files'] }) {
  const { t } = useTexts()
  const [isAll, setAll] = useState(false)
  // two more need no button
  const seen = isAll || parts.length <= FIRST_CHANGES + 2 ? parts : parts.slice(0, FIRST_CHANGES)
  return (
    <>
      <ol className="divide-y divide-dashed divide-control">
        {seen.map((part, nth) => <li key={nth} className="py-2 first:pt-0 last:pb-0"><Letter area={area} as={as} part={part} files={files} /></li>)}
      </ol>
      {seen.length === parts.length && others.length > 0 && <div className="mt-2 space-y-1"><p className="text-secondary">{t('inbox.comes.notWhole.others')}</p><Names names={others} /></div>}
      {seen.length < parts.length && <Button className="mt-2" onClick={() => setAll(true)}>{t('inbox.comes.all', { count: parts.length + others.length })}</Button>}
    </>
  )
}

/** One after the other, each as whoever gets it will read it. */
function Letters({ area, shows: { as, parts, others }, files }: { area: string; shows: Comes; files: Approval['files'] }) {
  const { t } = useTexts()
  const [at, setAt] = useState(0)
  const count = parts.length + others.length
  // it can be another one when the page asks again
  const nth = Math.min(at, count - 1)
  const part = parts[nth]
  return (
    <>
      {part ? <Letter key={nth} area={area} as={as} part={part} files={files} /> : (
        <>
          <p className="font-semibold break-words"><bdi>{visible(others[nth - parts.length]!)}</bdi></p>
          <p className="text-secondary">{t('inbox.comes.notWhole')}</p>
        </>
      )}
      {count > 1 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-dashed border-control pt-2">
          <Said className="text-secondary">{t('inbox.comes.nth', { nth: nth + 1, count })}</Said>
          <span className="flex gap-2">
            <Button disabled={nth === 0} onClick={() => setAt(nth - 1)}>{t('inbox.comes.before')}</Button>
            <Button disabled={nth === count - 1} onClick={() => setAt(nth + 1)}>{t('inbox.comes.next')}</Button>
          </span>
        </div>
      )}
    </>
  )
}

function Letter({ area, as, part: { to, title, text, before, files: named, described = [] }, files }: { area: string; as: Comes['as']; part: Part; files: Approval['files'] }) {
  const { t } = useTexts()
  const its = named.flatMap((id) => files.find((file) => file.id === id) ?? [])
  return (
    <div className="space-y-1">
      {as && (
        <p className="flex min-w-0 items-center gap-2 break-words">
          <span aria-hidden className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-tint font-semibold text-accent">{[...visible(as.name)][0]?.toUpperCase()}</span>
          <span className="min-w-0"><bdi className="font-semibold">{visible(as.name)}</bdi>{as.handle !== null && <bdi className="ms-2 text-secondary">{visible(as.handle)}</bdi>}</span>
        </p>
      )}
      {to !== null && <p className="break-words text-secondary">{t('inbox.comes.to')} <bdi className="font-medium text-primary">{visible(to)}</bdi></p>}
      {title !== null && <p dir="auto" className="text-label-lg font-semibold wrap-anywhere">{visible(title)}</p>}
      {before !== undefined && <Side of="now" text={before} />}
      {text !== null && (before === undefined ? <LongText text={text} label={title ?? to ?? ''} first={FIRST_SIGNS} /> : <Side of="then" text={text} />)}
      {its.map((file) => <With key={file.id} area={area} file={file} />)}
      {described.length > 0 && <Described all={described} />}
    </div>
  )
}

/** Words that stand there now, and those that take their place. The heading says which ones they are, not only a colour. */
function Side({ of, text }: { of: 'now' | 'then'; text: string }) {
  const { t } = useTexts()
  const label = t(`inbox.comes.${of}`)
  return (
    <div className={`border-s-2 ps-3 ${of === 'now' ? 'border-control' : 'border-accent'}`}>
      <p className="text-label text-secondary">{label}</p>
      {text === '' ? <p className="text-secondary">{t('inbox.comes.nothing')}</p> : <LongText text={text} label={label} first={FIRST_SIGNS} />}
    </div>
  )
}

/** What the pictures show, for people who cannot see them. Where nobody has written it, that stands out. */
function Described({ all }: { all: ReadonlyArray<string | null> }) {
  const { t } = useTexts()
  return (
    <div className="space-y-1 text-label">
      <p className="text-secondary">{t('inbox.comes.described', { count: all.length })}</p>
      <ol className={all.length > 1 ? 'list-decimal space-y-1 ps-5' : ''}>
        {all.map((words, index) => <li key={index} className="break-words" dir="auto">{words === null ? <span className="font-medium text-destructive">{t('inbox.comes.notDescribed')}</span> : visible(words)}</li>)}
      </ol>
    </div>
  )
}

/** A picture stands there as everybody will see it. */
function With({ area, file }: { area: string; file: Approval['files'][number] }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [isLost, setLost] = useState(false)
  if (file.values !== 'shown') return <p><bdi className="break-words">{visible(file.name)}</bdi></p>
  return (
    <div>
      {file.type.startsWith('image/') && !isLost && <img src={address.base + addressOf('files.page_picture', { area, file: file.id, page: 1 })} alt={t('inbox.comes.picture', { name: visible(file.name) })} onError={() => setLost(true)} className="my-2 max-h-96 max-w-full rounded-md object-contain" />}
      <FileLink area={area} file={file} />
    </div>
  )
}

function Names({ names }: { names: readonly string[] }) {
  const { t } = useTexts()
  const [isAll, setAll] = useState(false)
  // two more need no button
  const shown = isAll || names.length <= FIRST_NAMES + 2 ? names : names.slice(0, FIRST_NAMES)
  return (
    <>
      <ul className={`space-y-1 ${isAll ? 'max-h-96 overflow-auto' : ''}`} {...(isAll && { tabIndex: 0 })}>
        {shown.map((name, index) => <li key={index} className="break-words"><bdi>{visible(name)}</bdi></li>)}
      </ul>
      {shown.length < names.length && <Button className="mt-2" onClick={() => setAll(true)}>{t('inbox.comes.all', { count: names.length })}</Button>}
    </>
  )
}

/** Who gets nothing of it, and why: one line for each reason. */
function LeftOut({ all }: { all: Comes['leftOut'] }) {
  const { t } = useTexts()
  if (all.length === 0) return null
  const reasons = [...new Set(all.map(({ why }) => why))]
  return (
    <div className="space-y-1 text-label">
      {reasons.map((why) => {
        const names = all.filter((one) => one.why === why).map(({ name }) => visible(name))
        const words = t(`inbox.comes.leftOut.${why}`, { count: names.length })
        return names.length <= FIRST_NAMES ? (
          <p key={why} className="break-words">{words} <bdi className="text-secondary">{names.join(', ')}</bdi></p>
        ) : (
          <details key={why}>
            <summary className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{words}</summary>
            <p className="max-h-60 overflow-auto break-words text-secondary" tabIndex={0}><bdi>{names.join(', ')}</bdi></p>
          </details>
        )
      })}
    </div>
  )
}

/** Who sees it, when it is no name: the sentence that stands in the record, and the end of the key of its words here. */
const SEEN = {
  Everybody: 'everybody', 'Everybody, from this time on': 'from_then_on', 'Everybody who has the address': 'with_the_address', 'Everybody who sees the goal': 'with_the_goal', 'Everybody in Asana': 'in_asana',
  'Your contacts': 'contacts', 'The people whom the account lets in': 'let_in', 'Only you': 'only_you', 'Only the channel itself': 'only_the_channel', Nobody: 'nobody', 'Nobody any more': 'nobody_any_more',
} as const satisfies Record<(typeof SEEN_BY)[SeenBy], SeenBy>
const isSeenBy = (value: string): value is keyof typeof SEEN => Object.hasOwn(SEEN, value)

function Facts({ shows, times }: { shows: Comes; times: Times }) {
  const { t } = useTexts()
  const facts = shows.facts.filter(({ kind }) => kind !== 'keeps')
  if (facts.length === 0) return null
  return (
    <dl className="@container divide-y divide-subtle text-label">
      {facts.map(({ kind, value }, index) => (
        <RuledRow key={index} name={t(`inbox.comes.fact.${kind}`)}>
          {TIMES.includes(kind) && !Number.isNaN(Date.parse(value)) ? <time dateTime={value}>{isDay(value) ? times.asOf(value) : times.moment(value)}</time> : <bdi className="whitespace-pre-line wrap-anywhere">{kind === 'seen_by' && isSeenBy(value) ? t(`inbox.comes.seen.${SEEN[value]}`) : visible(value)}</bdi>}
        </RuledRow>
      ))}
    </dl>
  )
}
