/** The first depth: what happened, in sentences, with the values beside them. */
import { Fragment, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { byName, GivenFiles, nameOfFile } from '../../inbox/pages/GivenFiles.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { keyOf, type StoryGroup, type StoryItem, type StoryLine } from '../story.ts'
import type { Times } from '../times.ts'
import type { ValueState } from '../types.ts'
import type { Fact } from '../words.ts'
import { sizeOf } from '../../ui/size.ts'
import { Written } from '../../ui/Written.tsx'
import { Link } from '../../ui/Link.tsx'
import { LongList } from './LongList.tsx'
import { Dot } from './StateMark.tsx'

/** Few runs have a program that an agent has written. */
const AGAIN = { path: 'runs/program-again', load: async () => (await withLateTexts(import('./ProgramAgain.tsx'), 'inbox.data', 'made', 'runs.code')).ProgramAgain }

/** Groups with so many entries stand open. */
const SMALL = 6

interface Shown {
  times: Times
  /** On paper nothing can be opened, so everything is. */
  isWhole: boolean
  /** The way to the page of an action, for whoever may open it. */
  actionPath?: (receipt: string) => string
  /** The way to the page with every event, for whoever may open the run. */
  eventsPath?: string
  /** The way to a file of the run, where files are shown. */
  filePath?: (file: string) => string
  /** Where a program of an agent can run once more. */
  runsAgain?: { area: string; run: string }
}

export function StoryView({ items, ...shown }: Shown & { items: readonly StoryItem[] }) {
  return (
    <LongList items={items} keyOf={keyOf} isWhole={shown.isWhole} className="max-w-3xl">
      {(item, before) => (
        <>
          {(!before || shown.times.day(before.at) !== shown.times.day(item.at)) && (
            <li className="mt-6 mb-2 list-none text-label font-semibold text-secondary first:mt-0">{shown.times.day(item.at)}</li>
          )}
          <Item item={item} {...shown} />
        </>
      )}
    </LongList>
  )
}

/** `isInside`: of a group. On a phone the time then stands above it: a column for it at each depth would leave no room for the words. */
function Item({ item, isInside = false, ...shown }: Shown & { item: StoryItem; isInside?: boolean }) {
  return (
    <li className={`grid list-none gap-x-3 py-1.5 break-inside-avoid ${isInside || item.kind === 'group' ? 'grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)]' : 'grid-cols-[auto_minmax(0,1fr)]'}`}>
      <time dateTime={item.at} className="text-label whitespace-nowrap text-secondary tabular-nums">
        {shown.times.time(item.at)}
      </time>
      {item.kind === 'line' ? <Line line={item} {...(!shown.isWhole && { actionPath: shown.actionPath, eventsPath: shown.eventsPath, filePath: shown.filePath, runsAgain: shown.runsAgain })} /> : <Group group={item} {...shown} />}
    </li>
  )
}

function Line({ line, actionPath, eventsPath, filePath, runsAgain }: { line: StoryLine } & Pick<Shown, 'actionPath' | 'eventsPath' | 'filePath' | 'runsAgain'>) {
  const { t } = useTexts()
  return (
    <div className="min-w-0">
      <p className="flex gap-2">
        <Dot tone={line.tone} className="mt-2" />
        <span className="min-w-0 break-words">{line.text}</span>
      </p>
      <Values facts={line.facts} state={line.values} bytes={line.bytes} />
      {line.values === 'too_large' && eventsPath !== undefined && (
        <p className="ml-4 text-label">
          <Link to={eventsPath} className="underline underline-offset-2">
            {t('runs.values.where', { number: line.number, page: t('runs.depth.events') })}
          </Link>
        </p>
      )}
      {line.receipt !== undefined && actionPath && (
        <p className="mt-1 ml-4 text-label">
          <Link to={actionPath(line.receipt)} className="underline underline-offset-2">
            {t('runs.undo')}
          </Link>
        </p>
      )}
      {line.file !== undefined && filePath && (
        <p className="mt-1 ml-4 text-label">
          <Link to={filePath(line.file)} className="underline underline-offset-2">
            {t('runs.file.look')}
          </Link>
        </p>
      )}
      {line.program !== undefined && runsAgain && <OpenPage page={AGAIN} {...runsAgain} number={line.program} />}
    </div>
  )
}

/** The values of a sentence, or why they are not there. */
export function Values({ facts, state, bytes = 0 }: { facts: readonly Fact[]; state: ValueState; bytes?: number }) {
  const { t, language } = useTexts()
  return (
    <>
      {facts.length > 0 && (
        <dl className="mt-1 ml-4 space-y-0.5 text-label">
          {facts.map(({ label, values, more, pages = [], outside = [], written }, index) => {
            if (written !== undefined)
              return (
                <div key={index}>
                  <dt className="text-secondary">{label}</dt>
                  <dd>
                    <Written title={label} text={written} role="group" />
                  </dd>
                </div>
              )
            const text = values.map(({ name, value }) => (name === '' ? value : `${name}: ${value}`)).join(' · ')
            return (
              <div key={index} className="flex flex-wrap gap-x-2">
                <dt className="text-secondary">{label}</dt>
                <dd className="min-w-0 break-words">
                  {byName(text, (id, at) => <Fragment key={`${id} ${at}`}>{nameOfFile(id)}</Fragment>)}
                  {more && ` · ${more}`}
                  <GivenFiles text={text} />
                  {pages.map(({ name, to, is }) => (
                    <Link key={to} to={to} className="ms-2 underline underline-offset-2">
                      {is !== undefined ? name : t('runs.fact.asRead', { title: name })}
                    </Link>
                  ))}
                  {outside.map(({ name, url }) => (
                    <a key={url.href} href={url.href} target="_blank" rel="noopener noreferrer" className="ms-2 underline underline-offset-2">
                      {t('runs.fact.outside', { title: name, host: url.host })}
                    </a>
                  ))}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
      {state !== 'shown' && <p className="ml-4 text-label text-secondary italic">{t(`runs.values.${state}`, { size: sizeOf(language, bytes) })}</p>}
    </>
  )
}

function Group({ group, ...shown }: Shown & { group: StoryGroup }) {
  const [isOpen, setOpen] = useState<boolean | null>(null)
  const open = shown.isWhole || (isOpen ?? group.items.length <= SMALL)
  const inside = (
    <LongList items={group.items} keyOf={keyOf} isWhole={shown.isWhole} className="mt-1 border-l border-subtle pl-3">
      {(item) => <Item item={item} isInside {...shown} />}
    </LongList>
  )
  const heading = (
    <>
      <Dot tone={group.tone} className="mt-2" />
      <span className="min-w-0 break-words">{group.text}</span>
    </>
  )
  // an item in which nothing was worth a sentence
  if (group.items.length === 0 || shown.isWhole)
    return (
      <div className="min-w-0">
        <p className="flex gap-2">{heading}</p>
        {group.items.length > 0 && inside}
      </div>
    )
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group min-w-0">
      <summary className="flex cursor-pointer gap-2 rounded-md hover:bg-fill-hover">
        <span aria-hidden className="w-3 shrink-0 self-start text-center text-secondary transition-transform group-open:rotate-90">
          ›
        </span>
        {heading}
      </summary>
      {open && inside}
    </details>
  )
}
