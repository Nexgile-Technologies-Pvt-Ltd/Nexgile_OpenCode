/**
 * One test out of a real case, from the draft to Studio: somebody looks through it, replaces what is still of a person, and says what would have been right. Then somebody
 * else agrees or sends it back. It stands beside the runs of an agent, and on a page of its own for whoever is asked to look (docs/agents/case-tests.md).
 */
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { hiddenText } from '../../quality/words.ts'
import { nameOfRun } from '../../runs/name.ts'
import { type Times, timesIn } from '../../runs/times.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { Said } from '../../ui/Voice.tsx'
import { formOf, movedTo, type RightForm, rightOf, type Wrong } from '../right.ts'
import { byName, type CaseTest, type OpenCase, testPath, waitsText } from '../words.ts'
import { Look } from './Look.tsx'
import { Failed, FailedStep } from './Refusal.tsx'
import { RightFields, RightSaid } from './Right.tsx'

/** The id of the heading beside a list. */
const HEADING = 'case-test'

/** While somebody else may work on it too. */
const EVERY_MS = 10_000

export interface CaseTestPartProps {
  area: AreaOfMe
  me: { id: string }
  test: string
  /** It has just been made, so the keyboard goes to it. */
  isNew: { current: boolean }
  /** Something became of it, so a list beside it is old. */
  onChanged(): void
  /** It is there no more. */
  onGone(): void
}

/** Beside the runs of an agent. */
export function CaseTestPart({ area, me, test, isNew, onChanged, onGone }: CaseTestPartProps) {
  const texts = useTexts()
  const { t } = texts
  const known = useCaseTest(area, test)
  const { data } = known
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (data === undefined || !isNew.current) return
    isNew.current = false
    heading.current?.focus()
    // with each answer: a press on the one that is shown already counts too
  })
  return (
    <section aria-labelledby={HEADING} className="min-w-0 xl:row-span-2 rounded-lg border bg-paper px-4 py-3.5">
      <div className="mb-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <h2 ref={heading} id={HEADING} tabIndex={-1} className="min-w-0 scroll-mt-4 text-label-lg font-semibold wrap-anywhere">
          {titleOf(texts, data)}
        </h2>
        {data && (
          <Link to={testPath(area.id, test)} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
            {t('caseTests.open')}
          </Link>
        )}
      </div>
      <KnownTest test={test} known={known} isSecond onGone={onGone}>
        {data && <Test key={data.id} area={area} me={me} known={known} test={data} isWhole={false} onChanged={onChanged} onGone={onGone} />}
      </KnownTest>
    </section>
  )
}

export const useCaseTest = (area: AreaOfMe, test: string): Shown<CaseTest> => useAnswer('case_tests.get', { params: { area: area.id, test } }, { every: EVERY_MS })

export const titleOf = ({ t }: Pick<ReturnType<typeof useTexts>, 't'>, test: CaseTest | undefined): string =>
  test === undefined ? t('caseTests.one') : t(test.state === 'draft' ? 'caseTests.make.from' : 'caseTests.one.from', { name: visible(nameOfRun(test)) })

/** Tests that this person is about to delete. When the answer gets lost, the page finds out that one is gone, and goes on as after an answer. */
const leaving = new Set<string>()

/** Somebody has deleted it, perhaps the person themselves in another window. */
export function KnownTest({ test, known, isSecond = false, onGone, children }: { test: string; known: Shown<CaseTest>; isSecond?: boolean; onGone(): void; children: ReactNode }) {
  const { t } = useTexts()
  const isGone = known.error?.status === 404
  useEffect(() => {
    if (isGone && leaving.delete(test)) onGone()
  }, [isGone])
  if (isGone) return <Notice>{t('caseTests.gone')}</Notice>
  return <KnownPart known={known} isSecond={isSecond}>{children}</KnownPart>
}

export interface TestProps extends Pick<CaseTestPartProps, 'area' | 'me' | 'onChanged' | 'onGone'> {
  known: Shown<CaseTest>
  test: CaseTest
  isWhole: boolean
}

export function Test(props: TestProps) {
  const { test, me, known, isWhole, onChanged } = props
  const texts = useTexts()
  const { t, language } = texts
  const times = timesIn(language, test.timeZone, test.made.at, test.sentAt ?? test.agreed?.at ?? test.asked?.at ?? test.made.at)
  const { open, may, state } = test
  const isMine = test.asked?.by.id === me.id
  /** Somebody else has sent it while this person was at work on it. */
  const [isBehind, setBehind] = useState(false)
  const before = useRef(state)
  useEffect(() => {
    const was = before.current
    before.current = state
    if (was !== 'draft' || state === 'draft') return
    if (!isMine) return setBehind(true)
    // it was sent, whether the answer came or got lost
    written.delete(test.id)
    onChanged()
  }, [state])
  if (open === null) return <p className="text-label text-secondary">{hiddenText(texts, test.words) ?? t('caseTests.deleted')}</p>
  return (
    <div className="space-y-3">
      <div role="alert" className="empty:hidden">{isBehind && state !== 'draft' && <Notice kind="bad">{t('caseTests.behind')}</Notice>}</div>
      <Where test={test} open={open} times={times} isMine={isMine} />
      {state === 'draft' && may.includes('change') ? (
        <Draft {...props} open={open} />
      ) : (
        <>
          {open.asks.length > 0 && state === 'asked' && <Asks asks={open.asks} />}
          <Look open={open} isWhole={isWhole} />
          <RightSaid open={open} />
          {open.file !== null && (
            <details className="text-label">
              <summary className="inline-flex min-h-8 cursor-pointer items-center underline underline-offset-2 pointer-coarse:min-h-11">{t('caseTests.file')}</summary>
              <pre tabIndex={0} role="region" aria-label={t('caseTests.file')} className="mt-1 max-h-96 overflow-auto rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
                {visible(open.file)}
              </pre>
            </details>
          )}
        </>
      )}
      <Steps {...props} isMine={isMine} />
      {state === 'asked' && isMine && <WhoElse area={props.area} test={test.id} />}
    </div>
  )
}

/** How far it is, and who did what. */
function Where({ test, open, times, isMine }: { test: CaseTest; open: OpenCase; times: Times; isMine: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { state, asked, agreed, returned, sentAt, waits, may } = test
  const isOff = may.length > 0 && ((state === 'draft' && !may.includes('change')) || (state === 'asked' && !isMine && !may.includes('agree')))
  return (
    <>
      {state === 'draft' && returned !== null && open.why !== null && open.why !== '' && (
        <Notice title={t('caseTests.returned', { who: byName(texts, returned), at: times.moment(returned.at) })}>
          <bdi className="block whitespace-pre-wrap wrap-anywhere">{visible(open.why)}</bdi>
        </Notice>
      )}
      <Said when={state} className="text-label text-secondary">
        {state === 'draft' && t('caseTests.what')}
        {state === 'asked' && asked && t(isMine ? 'caseTests.asked.you' : 'caseTests.asked', { who: byName(texts, asked), at: times.moment(asked.at) })}
        {state === 'agreed' && agreed && asked && t('caseTests.agreed', { who: byName(texts, agreed), asked: byName(texts, asked), at: times.moment(agreed.at) })}
        {state === 'sent' && agreed && asked && t('caseTests.sent', { who: byName(texts, agreed), asked: byName(texts, asked), at: times.moment(sentAt ?? agreed.at) })}
      </Said>
      {state === 'agreed' && waits !== null && <Notice>{waitsText(texts, waits)}</Notice>}
      {isOff && <Notice>{t('caseTests.off')}</Notice>}
    </>
  )
}

/** A server of the company or a rule of the area lets it go only when a person has looked at it with care. */
function Asks({ asks }: { asks: OpenCase['asks'] }) {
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

/** The Runtime writes to nobody about it, so whoever asked gives the address to somebody. */
function WhoElse({ area, test }: { area: AreaOfMe; test: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  return (
    <div className="space-y-1">
      <p className="text-label">{t('caseTests.link')}</p>
      <CopyText text={new URL(address.base + testPath(area.id, test), globalThis.location.origin).href} name={t('caseTests.link.name')} label={t('caseTests.link.copy')} copied="caseTests.link.copied" notCopied="caseTests.link.copied.not" />
    </div>
  )
}

// --- The draft -------------------------------------------------------------------------------------------------------------------------------------

/**
 * What somebody has typed and not sent, by the test. It outlives the page, because whoever writes goes to the run in between and comes back. It is in no storage of the
 * browser: it can have the name of a person in it.
 */
const written = new Map<string, { basis: OpenCase; form: RightForm; mark: string }>()

function useWritten({ id }: CaseTest, open: OpenCase) {
  const [, draw] = useState(0)
  const kept = written.get(id)
  // a value was replaced meanwhile, or somebody else has sent it back: what was typed stays, and what was not is what the test has now
  const now = kept === undefined ? { basis: open, form: formOf(open), mark: '' } : kept.basis === open ? kept : { ...kept, basis: open, form: movedTo(kept.form, kept.basis, open) }
  written.set(id, now)
  return {
    ...now,
    write(part: Partial<Pick<typeof now, 'form' | 'mark'>>): void {
      written.set(id, { ...(written.get(id) ?? now), ...part })
      draw((count) => count + 1)
    },
  }
}

/** What was sent, until it is known what became of it. */
interface Pending {
  what: 'ask' | 'replace'
  revision: number
  failure: ApiError | Lost | null
}

function Draft({ area, known, test, open, isWhole }: TestProps & { open: OpenCase }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const { form, mark, write } = useWritten(test, open)
  const [wrong, setWrong] = useState<Wrong | null>(null)
  const [left, setLeft] = useState<readonly string[]>([])
  const [pending, setPending] = useState<Pending | null>(null)
  const toField = useFocusAfterDrawing()
  const part = useRef<HTMLFormElement>(null)
  const params = { area: area.id, test: test.id }
  const isBusy = pending !== null && pending.failure === null
  const findField = (field: string) => () => part.current?.parentElement?.querySelector<HTMLElement>(`[data-field="${CSS.escape(field)}"] :is(input, textarea, select)`)

  const isReplaced = (): void => {
    write({ mark: '' })
    setPending(null)
    voice.say(t('caseTests.replaced.said'))
  }
  // the answer got lost, and what the page knows now says that it was done after all
  const { at } = known
  const isLost = pending?.failure instanceof Lost && isHeard(at, pending.failure.since) && test.revision > pending.revision
  useEffect(() => {
    if (isLost && pending?.what === 'replace') isReplaced()
  }, [isLost])

  const failed = async (what: Pending['what'], error: unknown): Promise<void> => {
    setPending({ what, revision: test.revision, failure: failureOf(error) })
    await known.refresh()
  }
  const replace = async (texts: readonly string[]): Promise<void> => {
    if (isBusy || texts.length === 0) return
    setPending({ what: 'replace', revision: test.revision, failure: null })
    try {
      let { revision } = test
      for (const text of texts) {
        try {
          revision = (await client('case_tests.replace', { params, body: { revision, text } })).revision
        } catch (error) {
          // it went with one before it
          if (texts.length === 1 || !(error instanceof ApiError && error.reason === 'nothing_there')) throw error
        }
      }
      setLeft((before) => before.filter((one) => !texts.includes(one)))
      await known.refresh()
      isReplaced()
    } catch (error) {
      await failed('replace', error)
    }
  }
  const send = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (isBusy) return
    const said = rightOf(form, open)
    if ('wrong' in said) {
      setWrong(said.wrong)
      return toField(findField([...said.wrong.keys()][0]!))
    }
    setWrong(null)
    setLeft([])
    setPending({ what: 'ask', revision: test.revision, failure: null })
    try {
      const { left } = await client('case_tests.ask', { params, body: { revision: test.revision, right: said.right } })
      setLeft(left)
      await known.refresh()
      setPending(null)
    } catch (error) {
      await failed('ask', error)
    }
  }
  const failure = isLost ? null : pending?.failure ?? null
  return (
    <>
      <Look open={open} isWhole={isWhole} onMark={(words) => write({ mark: words.slice(0, LONGEST_MARK) })} />
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (mark.trim() === '') return toField(findField('mark'))
          void replace([mark.trim()])
        }}
      >
        <Field field="mark" label={t('caseTests.replace')} hint={t('caseTests.replace.hint')} error={null}>
          {(shared) => (
            <div className="flex flex-wrap items-start gap-2">
              <input {...shared} className={`${shared.className} flex-1 basis-40`} autoComplete="off" maxLength={LONGEST_MARK} value={mark} onChange={(event) => write({ mark: event.target.value })} />
              <Button type="submit" disabled={isBusy}>
                {t('caseTests.replace.now')}
              </Button>
            </div>
          )}
        </Field>
        <div role="alert" className="empty:hidden">
          {pending?.what === 'replace' && failure !== null && <Failed failure={failure} at={at} />}
        </div>
      </form>
      <form ref={part} onSubmit={(event) => void send(event)} className="space-y-3">
        <RightFields open={open} form={form} wrong={wrong} onChange={(next) => write({ form: next })} />
        <div role="alert" className="space-y-2 empty:hidden">
          {left.length > 0 && <StillThere left={left} form={form} isBusy={isBusy} onReplace={(texts) => void replace(texts)} />}
          {pending?.what === 'ask' && failure !== null && <Failed failure={failure} at={at} />}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="submit" look="main" disabled={isBusy}>
            {t('caseTests.send')}
          </Button>
          <span className="text-label text-secondary">{isBusy && pending?.what === 'ask' ? t('reason.sends') : t('caseTests.send.who')}</span>
        </div>
      </form>
    </>
  )
}
const LONGEST_MARK = 2_000

/** The Runtime looked once more, and nothing goes out with something in it that has the form of data of a person. */
function StillThere({ left, form, isBusy, onReplace }: { left: readonly string[]; form: RightForm; isBusy: boolean; onReplace(texts: readonly string[]): void }) {
  const { t } = useTexts()
  // what the person has just written is no part of the case yet, so only they can change it
  const isOwn = (text: string): boolean => form.text.includes(text)
  const ofCase = left.filter((text) => !isOwn(text))
  return (
    <Notice kind="bad" title={t('caseTests.left')}>
      <ul className="mt-1 space-y-1">
        {left.map((text) => (
          <li key={text} className="flex flex-wrap items-center gap-2">
            <bdi className="min-w-0 font-medium wrap-anywhere">{visible(text)}</bdi>
            {isOwn(text) ? (
              <span>{t('caseTests.left.own')}</span>
            ) : (
              <Button disabled={isBusy} aria-label={t('caseTests.left.replace.one', { text: visible(text) })} onClick={() => onReplace([text])}>
                {t('caseTests.left.replace')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {ofCase.length > 1 && (
        <Button className="mt-2" disabled={isBusy} onClick={() => onReplace(ofCase)}>
          {t('caseTests.left.replace.all')}
        </Button>
      )}
    </Notice>
  )
}

// --- What somebody else does with it ---------------------------------------------------------------------------------------------------------------

function Steps({ area, known, test, isWhole, isMine, onChanged, onGone }: TestProps & { isMine: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { may, state } = test
  /** What the person had before them when they opened a dialog. Nobody agrees to something that came later, without a look at it. */
  const seen = useRef(test.revision)
  if (may.length === 0) return null
  const params = { area: area.id, test: test.id }
  const refresh = (): void => void known.refresh()
  const shared = {
    at: known.at, refresh, onOpen: () => void (seen.current = test.revision), failed: (failure: Failure) => <FailedStep failure={failure} />, look: 'usual' as const,
    goesAway: isWhole || (() => document.getElementById(HEADING)),
    // the sentence that says how far it is changes, and is read out
    said: () => null,
    onDone() {
      refresh()
      onChanged()
    },
  }
  return (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {may.includes('agree') && (
        <ReasonDialog
          {...shared} look="main" label={t('caseTests.agree')} title={t('caseTests.agree.title')} confirm={t('caseTests.agree.now')} reasonLabel={null}
          send={() => client('case_tests.agree', { params, body: { revision: seen.current } })} hasArrived={() => test.state !== 'asked'}
        >
          <p className="text-label">{t('caseTests.agree.what')}</p>
        </ReasonDialog>
      )}
      {may.includes('return') && !isMine && (
        <ReasonDialog
          {...shared} label={t('caseTests.return')} title={t('caseTests.return.title')} confirm={t('caseTests.return')} confirmLook="main" reasonLabel={t('caseTests.return.why')}
          send={(why) => client('case_tests.return', { params, body: { revision: seen.current, why } })} hasArrived={() => test.state === 'draft'}
        />
      )}
      {may.includes('return') && isMine && (
        <ReasonDialog
          {...shared} label={t('caseTests.back')} title={t('caseTests.back.title')} confirm={t('caseTests.back')} confirmLook="main" reasonLabel={null}
          send={() => client('case_tests.return', { params, body: { revision: seen.current, why: '' } })} hasArrived={() => test.state === 'draft'}
        >
          <p className="text-label">{t('caseTests.back.what')}</p>
        </ReasonDialog>
      )}
      {may.includes('withdraw') && (
        <ReasonDialog
          {...shared} label={t('caseTests.delete')} title={t('caseTests.delete.title')} confirm={t('caseTests.delete.now')} confirmLook="danger" reasonLabel={null}
          said={() => t('caseTests.delete.said')}
          send={() => {
            leaving.add(test.id)
            return client('case_tests.withdraw', { params, query: { revision: seen.current } })
          }}
          onDone={() => {
            leaving.delete(test.id)
            written.delete(test.id)
            onGone()
          }}
        >
          <p className="text-label">{t(state === 'agreed' ? 'caseTests.delete.agreed' : 'caseTests.delete.what')}</p>
        </ReasonDialog>
      )}
    </div>
  )
}
