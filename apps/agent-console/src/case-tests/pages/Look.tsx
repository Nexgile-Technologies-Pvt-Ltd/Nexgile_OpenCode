/** What goes into the test, for whoever looks through it: everything of the case in the order in which it happened, with each made-up value marked. */
import { Fragment, memo, type ReactNode, useEffect, useRef } from 'react'
import { replacedText } from '../../runs/replaced.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Marks, OpenCase, ShownCase, ShownField } from '../words.ts'

/** The words that a mark has for whoever hears the page. They are no part of the text, so they are in no text that somebody takes from it. */
const NOTE = 'data-note'

export function Marked({ text }: { text: Marks }) {
  const { t } = useTexts()
  return (
    <bdi className="whitespace-pre-wrap wrap-anywhere">
      {text.map(({ text: words, kind }, index) =>
        kind === undefined ? (
          <Fragment key={index}>{visible(words)}</Fragment>
        ) : (
          <mark key={index} className="rounded-full bg-info-tint box-decoration-clone px-1.5 py-0.5 text-info">
            {visible(words)}
            <span {...{ [NOTE]: '' }} className="sr-only">
              {` (${t('caseTests.madeUp')})`}
            </span>
          </mark>
        ),
      )}
    </bdi>
  )
}

export interface LookProps {
  open: Pick<OpenCase, 'shown' | 'notes'>
  /** On a page of its own. Beside a list it has its own height, so that what has to be said below it stays in view. */
  isWhole: boolean
  /** Somebody has marked these words with the mouse, the finger or the keyboard. Null: the browser has translated them, and the case has other ones. */
  onMark?(words: string | null): void
}

export function Look({ open: { shown, notes }, isWhole, onMark }: LookProps) {
  const texts = useTexts()
  const { t, language } = texts
  const box = useRef<HTMLDivElement>(null)
  const mark = useRef(onMark)
  mark.current = onMark
  useEffect(() => {
    const heard = (): void => {
      const words = box.current && wordsMarkedIn(box.current)
      if (words) mark.current?.(isTranslated(box.current!) ? null : words)
    }
    document.addEventListener('selectionchange', heard)
    return () => document.removeEventListener('selectionchange', heard)
  }, [])
  const list = (all: string[]): string => new Intl.ListFormat(language, { type: 'conjunction' }).format(all)
  return (
    <div className="space-y-2">
      <div ref={box} role="region" aria-label={t('caseTests.look')} tabIndex={0} className={`space-y-4 rounded-lg border border-control bg-paper px-3 py-2.5 text-label ${isWhole ? '' : 'max-h-96 overflow-y-auto overscroll-contain'}`}>
        <Parts shown={shown} level={isWhole ? 'h2' : 'h3'} />
      </div>
      <p className="text-label text-secondary">{shown.replaced.length === 0 ? t('caseTests.replaced.none') : t('caseTests.replaced', { what: replacedText(shown.replaced, { t, list }) })}</p>
      {notes.length > 0 && (
        <ul className="list-disc space-y-0.5 ps-5 text-label">
          {notes.map((note) => (
            <li key={note}>{t(`caseTests.note.${note}`)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A server of the company or a rule of the area lets it go only when a person has looked at it with care. */
export function Asks({ asks }: { asks: OpenCase['asks'] }) {
  const { t } = useTexts()
  return (
    <Notice title={t('caseTests.asks')}>
      <ul className="list-disc ps-5">
        {asks.map(({ check, reason }, index) => {
          const harm = /^harm:(\w+)$/.exec(check)?.[1]
          const name = harm === undefined ? visible(check) : t(`content.harm.${harm}` as 'content.harm.hate')
          return <li key={index} className="wrap-anywhere">{reason === null ? name : `${name}: ${visible(reason)}`}</li>
        })}
      </ul>
    </Notice>
  )
}

/** What is marked inside this box, without what stands there only for a screen reader. Null: nothing is. */
export function wordsMarkedIn(box: Element): string | null {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!box.contains(range.commonAncestorContainer)) return null
  const part = range.cloneContents()
  for (const note of part.querySelectorAll(`[${NOTE}]`)) note.remove()
  return part.textContent.trim() || null
}

/** The browser's translator puts its words into elements that no page of the Console has (`@nexgile/ui/translated-page`). */
const isTranslated = (box: Element): boolean => box.querySelector('font') !== null

/** Drawn anew only when it changes: whoever writes below a long case does not wait for it. */
const Parts = memo(function Parts({ shown, level }: { shown: ShownCase; level: Level }) {
  const { t } = useTexts()
  const { input, files, recorded, others, documents, memory, kept, answers, events, end, said } = shown
  const before = kept.filter(({ when }) => when === 'before')
  const after = kept.filter(({ when }) => when === 'after')
  return (
    <>
      <Part level={level} title={t('caseTests.part.input')} isEmpty={input.length === 0}>
        <Fields fields={input} />
      </Part>
      <Part level={level} title={t('caseTests.part.files')} isEmpty={files.length === 0}>
        {files.map(({ name, text }, index) => (
          <Entry key={index} title={<Marked text={name} />}>
            {text === null ? <Quiet>{t('caseTests.file.unread')}</Quiet> : <Marked text={text} />}
          </Entry>
        ))}
      </Part>
      <Part level={level} title={t('caseTests.part.documents')} isEmpty={documents.length === 0}>
        {documents.map(({ title, text }, index) => (
          <Entry key={index} title={<Marked text={title} />}>
            <Marked text={text} />
          </Entry>
        ))}
      </Part>
      <Part level={level} title={t('caseTests.part.memory')} isEmpty={memory.length + before.length === 0}>
        {memory.map(({ title, about, text }, index) => (
          <Entry key={index} title={visible(title)} more={about && <Marked text={about} />}>
            <Marked text={text} />
          </Entry>
        ))}
        <Kept kept={before} />
      </Part>
      <Part level={level} title={t('caseTests.part.recorded')} isEmpty={recorded.length === 0}>
        {recorded.map(({ title, ...answer }, index) => <Answered key={index} title={title} {...answer} />)}
      </Part>
      <Part level={level} title={t('caseTests.part.others')} isEmpty={others.length === 0}>
        {others.map(({ package: name, id, ...answer }, index) => <Answered key={index} title={`${name}/${id}`} {...answer} />)}
      </Part>
      <Part level={level} title={t('caseTests.part.answers')} isEmpty={answers.length === 0}>
        {answers.map(({ title, answer, value, reason }, index) => (
          <Entry key={index} title={visible(title)} more={answer !== null && t(`caseTests.answer.${answer}`)}>
            {value !== null && <Marked text={value} />}
            {reason !== null && <Answer><Marked text={reason} /></Answer>}
          </Entry>
        ))}
      </Part>
      <Part level={level} title={t('caseTests.part.events')} isEmpty={events.length === 0}>
        {events.map(({ title, isLate, brings }, index) => (
          <Entry key={index} title={visible(title)} more={isLate && t('caseTests.event.late')}>
            <Fields fields={brings} />
          </Entry>
        ))}
      </Part>
      <Part level={level} title={t('caseTests.part.end')} isEmpty={false}>
        <p>{end.result === null ? t('caseTests.end.none') : t('caseTests.end', { result: visible(end.result) })}</p>
        {end.actions.map(({ title, times, fields }, index) => (
          <Entry key={index} title={visible(title)} more={times > 1 && t('caseTests.times', { count: times })}>
            <Fields fields={fields} />
          </Entry>
        ))}
        <Kept kept={after} />
      </Part>
      <Part level={level} title={t('caseTests.part.said')} isEmpty={said.length === 0}>
        {said.map((text, index) => (
          <p key={index}>
            <Marked text={text} />
          </p>
        ))}
      </Part>
    </>
  )
})

/** What a system, or a flow or an agent of another package, was asked, and its answer. */
function Answered({ title, asked, gave, refused }: { title: string } & Pick<ShownCase['recorded'][number], 'asked' | 'gave' | 'refused'>) {
  const { t } = useTexts()
  return (
    <Entry title={visible(title)}>
      <Fields fields={asked} />
      {gave !== null && (
        <Answer>
          <Quiet>{t('caseTests.recorded.gave')} </Quiet>
          <Marked text={gave} />
        </Answer>
      )}
      {refused !== null && <Answer>{t('caseTests.recorded.refused', { why: visible(refused) })}</Answer>}
    </Entry>
  )
}

/** On the page of the test its parts come below the title of the page, and elsewhere below that of the test. */
export type Level = 'h2' | 'h3'
const Part = ({ title, level: Title, isEmpty, children }: { title: string; level: Level; isEmpty: boolean; children: ReactNode }) =>
  isEmpty ? null : (
    <section>
      <Title className="mb-1 font-semibold">{title}</Title>
      <div className="space-y-2">{children}</div>
    </section>
  )

/** One thing that happened: its name, and what stood in it. */
const Entry = ({ title, more, children }: { title: ReactNode; more?: ReactNode; children: ReactNode }) => (
  <div className="min-w-0">
    <p className="wrap-anywhere">
      <span className="font-medium">{title}</span>
      {more && <span className="text-secondary"> · {more}</span>}
    </p>
    <div className="border-s-2 border-subtle ps-2.5">{children}</div>
  </div>
)
const Answer = ({ children }: { children: ReactNode }) => <p className="mt-0.5">{children}</p>
const Quiet = ({ children }: { children: ReactNode }) => <span className="text-secondary">{children}</span>

function Kept({ kept }: { kept: ShownCase['kept'] }) {
  return kept.map(({ name, value }, index) => (
    <Entry key={index} title={visible(name)}>
      <Marked text={value} />
    </Entry>
  ))
}

/** Each with its name. The only one that somebody has written needs none. */
function Fields({ fields }: { fields: readonly ShownField[] }) {
  if (fields.length === 0) return null
  return (
    <dl className="space-y-0.5">
      {fields.map(({ name, value }, index) => (
        <div key={index} className="flex flex-wrap gap-x-1.5">
          <dt className="max-w-full text-secondary">
            <Marked text={name} />
            {':'}
          </dt>
          <dd className="min-w-0 max-w-full">
            <Marked text={value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}
