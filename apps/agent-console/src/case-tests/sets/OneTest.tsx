/** One test of a set, for whoever looks through it: what stands in it now, what is replaced once more in the whole set, and the way to the next one. That it was open is written down. */
import { startOf } from '@nexgile/agent-spec/cut'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { caseInWords } from '../../runs/name.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { useActWith } from '../../ui/act.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { hiddenText } from '../../quality/words.ts'
import { CARD } from '../../ui/card.ts'
import { Asks, Look } from '../pages/Look.tsx'
import { ACT_WORDS, Refused } from './parts.tsx'
import type { SetPageOf } from './words.ts'

/** While somebody else may work on it too. */
const EVERY_MS = 20_000
const LONGEST_MARK = 2_000
/** A set has up to 500 tests, and each of them is looked through again. */
const LONGEST_MS = 60_000

export interface OneTestProps {
  area: string
  page: SetPageOf
  known: Shown<SetPageOf>
  test: string
  pathOf(test: string | null): string
}

export function OneTest({ area, page: { set, look }, known, test, pathOf }: OneTestProps) {
  const texts = useTexts()
  const { t } = texts
  const { client, address } = useConsole()
  const leadOn = useWayOn()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [mark, setMark] = useState('')
  const params = { area, set: set.id }
  const opened = useAnswer('case_sets.open', { params: { ...params, test } }, { every: EVERY_MS })
  const { data, error } = opened
  const isThere = data !== undefined
  const toHeading = useFocusAfterDrawing()
  useEffect(() => {
    // after the heading of the page, which has the focus when the page has just come. After "back" the person is where they were
    if (address.cameBackFrom === null) toHeading(() => heading.current)
  }, [test])
  useEffect(() => {
    // now it is one that this person has looked at
    if (isThere) void known.refresh()
  }, [isThere, test])
  useEffect(() => {
    void opened.refresh()
  }, [set.revision])
  const both = { data: known.data, at: known.at, refresh: async (): Promise<void> => void (await Promise.all([known.refresh(), opened.refresh()])) }
  const act = useActWith<SetPageOf>(both, ACT_WORDS)
  const at = look.tests.indexOf(test)
  const next = [...look.tests.slice(at + 1), ...look.tests.slice(0, Math.max(at, 0))].find((one) => one !== test && !look.seen.includes(one)) ?? null
  const seen = useRef(set.revision)
  const replace = (event: FormEvent): void => {
    event.preventDefault()
    const text = mark.trim()
    if (text === '') return field.current?.focus()
    const { revision } = set
    void act.run(() => client('case_sets.replace', { params, body: { revision, text } }, { timeoutMs: LONGEST_MS }), { isDone: ({ set: now }) => now.revision > revision, said: t('caseSets.replaced.said'), onDone: () => setMark('') })
  }
  const mayChange = data?.may.includes('change') ?? false
  const row = data?.row
  const name = row && visible(caseInWords(t, row, false))
  return (
    <section aria-labelledby={id} data-one-test className={`${CARD} space-y-3`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} id={id} tabIndex={-1} className="min-w-0 scroll-mt-4 text-label-lg font-semibold wrap-anywhere">
          {at >= 0 ? t('caseSets.look.of', { at: at + 1, all: look.tests.length }) : t('caseTests.one')}{name !== undefined && <>: <bdi>{name}</bdi></>}
        </h2>
        <Link to={pathOf(null)} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">{t('caseSets.look.close')}</Link>
      </div>
      {error?.reason === 'not_there' ? <Notice>{t('caseSets.error.not_there')}</Notice> : (
        <KnownPart known={opened} isSecond>
          {data && row && (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label">
                <Link to={areaPath(area, 'runs', row.run)} className="underline underline-offset-2">{t('caseTests.toRun')}</Link>
                {row.says !== null && row.says !== 'open' && <Pill tone={row.says === 'wrong' || row.says === 'taken_back' ? 'bad' : 'good'}>{t(`caseSets.says.${row.says}`)}</Pill>}
                {row.sameAs !== null && <span className="text-secondary">{t('caseSets.otherwise')} <Link to={areaPath(area, 'runs', row.sameAs.run)} className="underline underline-offset-2"><bdi>{visible(caseInWords(t, row.sameAs, false))}</bdi></Link></span>}
              </div>
              {data.open === null ? <p className="text-label text-secondary">{hiddenText(texts, row) ?? t('caseTests.deleted')}</p> : (
                <>
                  {data.open.why !== null && data.open.why !== '' && <Notice title={t('caseSets.returned.here')}><bdi className="block whitespace-pre-wrap wrap-anywhere">{visible(data.open.why)}</bdi></Notice>}
                  {data.open.asks.length > 0 && <Asks asks={data.open.asks} />}
                  <Look open={{ shown: data.open.shown, notes: row.notes }} isWhole={false} {...(mayChange && { onMark: (words: string) => setMark(startOf(words, LONGEST_MARK)) })} />
                  {mayChange && (
                    <form onSubmit={replace}>
                      <Field field="mark" label={t('caseTests.replace')} hint={t('caseSets.replace.hint')} error={null}>
                        {(shared) => (
                          <div className="flex flex-wrap items-start gap-2">
                            <input {...shared} ref={field} className={`${shared.className} flex-1 basis-40`} autoComplete="off" maxLength={LONGEST_MARK} value={mark} onChange={(event) => setMark(event.target.value)} />
                            <Button type="submit" disabled={act.isBusy}>{t(act.isBusy ? 'caseSets.replace.sends' : 'caseSets.replace.now')}</Button>
                          </div>
                        )}
                      </Field>
                      <div className="mt-2 empty:hidden">{act.trouble}</div>
                    </form>
                  )}
                  {data.open.file !== null && (
                    <details className="text-label">
                      <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseTests.file')}</summary>
                      <pre tabIndex={0} role="region" aria-label={t('caseTests.file')} className="mt-1 max-h-96 overflow-auto rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">{visible(data.open.file)}</pre>
                    </details>
                  )}
                </>
              )}
            </>
          )}
        </KnownPart>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {next !== null && <LinkButton look="main" to={pathOf(next)}>{t('caseSets.look.next')}</LinkButton>}
        {mayChange && (
          <ReasonDialog
            label={t('caseSets.takeOut')} title={t('caseSets.takeOut.title')} confirm={t('caseSets.takeOut.now')} confirmLook="danger" reasonLabel={null} goesAway at={known.at} refresh={() => void both.refresh()} said={() => t('caseSets.takeOut.said')}
            onOpen={() => void (seen.current = set.revision)} send={() => client('case_sets.leave_out', { params, body: { revision: seen.current, tests: [test] } })} hasArrived={() => error?.reason === 'not_there'}
            failed={({ error: why, isHeard }) => (why === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'caseSets.unsure')}</Notice> : <Refused error={why} />)}
            onDone={() => {
              void known.refresh()
              leadOn(pathOf(next), { replace: true })
            }}
          >
            <p className="text-label">{t('caseSets.takeOut.what')}</p>
          </ReasonDialog>
        )}
      </div>
    </section>
  )
}
