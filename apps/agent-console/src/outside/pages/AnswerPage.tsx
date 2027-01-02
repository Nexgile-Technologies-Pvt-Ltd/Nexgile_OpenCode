/**
 * `answer/<area>#<link>`: the page of somebody outside the company who is asked for one answer (docs/agents/outside-answers.md). They have no
 * account. The link alone shows nothing of the case: they ask for a code, which comes by email, and it opens the page in this browser.
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { fieldsOf, type FormField, type Written } from '@nexgile/agent-spec/answers'
import { addressOf, ApiError } from '../../api/client.ts'
import { QuestionForm } from '../../inbox/pages/AnswerForm.tsx'
import { FileName } from '../../inbox/pages/GivenFiles.tsx'
import { LongText } from '../../inbox/pages/Values.tsx'
import { LanguageChoice } from '../../shell/Frame.tsx'
import { timesIn, type Times } from '../../runs/times.ts'
import { InLanguage, useAnswer, useConnection, useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { PagesForTests, useInTests } from '../../ui/ForTests.tsx'
import { sizeOf } from '../../ui/size.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page, Waiting } from '../../ui/Page.tsx'
import { clockIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { linkIn, type AnswerLink, type AskedPage, type Door, type Standing } from '../link.ts'
import { AskForCode } from './AskForCode.tsx'
import { Decline } from './Decline.tsx'
import { Foot, Head, inColours, LookOfPage, useLook } from './Look.tsx'
import { TakeBack, type TakeBackProps } from './TakeBack.tsx'
import { YesOrNo } from './YesOrNo.tsx'

/** Somebody else can answer meanwhile, and the time can end. */
const EVERY_MS = 60_000

/** `link`: what stands behind the "#". */
export function AnswerPage({ area, link: text }: { area: string; link: string }) {
  const link = linkIn(text)
  const [isUnknown, setUnknown] = useState(link === null)
  return isUnknown || link === null ? <Ending standing="unknown" /> : <Behind area={area} link={link} onNone={() => setUnknown(true)} />
}

/** Of the files that they may open. Of another one the text keeps the number. */
function nameAmong(files: AskedPage['files'], id: string): ReactNode {
  const file = files.find((one) => one.id === id)
  return file ? <FileName name={file.name} /> : id
}

function Behind({ area, link, onNone }: { area: string; link: AnswerLink; onNone(): void }) {
  const { invitation, wants, ...body } = link
  const params = { place: area, invitation }
  const door = useAnswer('outside_page.look', { params, body }, { every: EVERY_MS })
  // a link that is none stays one, so nobody asks a second time
  const isNone = door.error !== null && ['not_found', 'bad_request'].includes(door.error.code)
  useEffect(() => {
    if (isNone) onNone()
  }, [isNone])
  // what comes after a code or an answer takes the focus, as a page to which somebody goes
  const { address } = useConsole()
  const goOn = async (): Promise<void> => {
    address.hasMoved = true
    await door.refresh()
  }
  if (!door.data) return door.error && !isNone ? <Alone><ErrorNotice error={door.error} /></Alone> : <Alone><Starting /></Alone>
  return (
    <InLanguage language={door.data.language}>
      <LookOfPage.Provider value={door.data.design}>
        <PagesForTests value={door.data.area.isForTests === true}>
          {door.data.isOpen || door.data.standing === 'open' ? <Asked params={params} link={body} wants={wants} door={door.data} at={door.at} look={goOn} /> : <Ending standing={door.data.standing} area={door.data.area.name} />}
        </PagesForTests>
      </LookOfPage.Provider>
    </InLanguage>
  )
}

interface PartProps {
  params: { place: string; invitation: string }
  link: { number: number; secret: string }
  /** Which link of the email they pressed. */
  wants: AnswerLink['wants']
  door: Door
  /** When `door` came. */
  at: number | null
  /** Asks what holds now: whether the page is open in this browser, and whether an answer is still wanted. */
  look(): Promise<void>
}

/** The code first, and then the page. It stays open for an hour: whoever needs longer types another code, and finds what they wrote. */
function Asked(props: PartProps) {
  const { door } = props
  const [hasOpened, setOpened] = useState(door.isOpen)
  if (door.isOpen && !hasOpened) setOpened(true)
  return hasOpened ? <Opened {...props} /> : <Closed {...props} />
}

function Closed({ params, link, door, at, look }: Omit<PartProps, 'wants'>) {
  const { t } = useTexts()
  return (
    <Alone of={door.area.name}>
      <Page title={t('answer.door', { area: visible(door.area.name) })} of={door.area.name}>
        <div className="space-y-5">
          <AskForCode params={params} link={link} address={door.address ?? ''} at={at} opened={look} />
          <Until until={door.until} zone={door.area.timeZone} />
        </div>
      </Page>
    </Alone>
  )
}

function Until({ until, zone }: { until: string | null; zone: string }) {
  const { t } = useTexts()
  const times = useTimesOf(zone)
  return until && <p className="text-label text-secondary">{t('answer.until', { at: times.moment(until) })} {t('runs.head.zone', { zone: times.timeZone })}</p>
}

function Opened({ params, link, wants, door, at, look }: PartProps) {
  const { client, address, voice } = useConsole()
  const isClosed = !door.isOpen
  const known = useAnswer('outside_page.get', { params }, { every: isClosed ? 60 * EVERY_MS : EVERY_MS / 4 })
  const times = useTimesOf(door.area.timeZone)
  const { t } = useTexts()
  /** They have taken their answer back, and stand before the same question again. */
  const [isBack, setBack] = useState(false)
  const standing = known.data?.standing
  const before = useRef(standing)
  // also when the answer to that got lost, and the page finds it so
  useLayoutEffect(() => {
    if (standing !== undefined && standing !== before.current) {
      const isSo = before.current === 'answered' && standing === 'open'
      if (isSo) {
        address.hasMoved = true
        voice.say(t('answer.back.done'))
      }
      setBack(isSo)
      before.current = standing
    }
  }, [standing])
  const isOver = known.error?.code === 'not_signed_in'
  useEffect(() => {
    if (isOver && !isClosed) void look()
  }, [isOver, isClosed])
  // the page goes away behind the question for a code, and comes back after it: the focus goes with it
  const whole = useRef<HTMLElement>(null)
  const wasClosed = useRef(isClosed)
  useEffect(() => {
    if (wasClosed.current === isClosed) return
    wasClosed.current = isClosed
    whole.current?.querySelector('h1')?.focus()
  }, [isClosed])
  const refresh = useCallback(async () => await known.refresh(), [known.refresh])
  const opened = async (): Promise<void> => {
    await Promise.all([known.refresh(), look()])
  }
  const page = known.data
  if (!page) return isClosed ? <Closed params={params} link={link} door={door} at={at} look={opened} /> : <Alone of={door.area.name}>{known.error && !isOver ? <ErrorNotice error={known.error} /> : <Starting />}</Alone>
  if (page.standing === 'answered' && page.answered)
    return <Answered page={page} times={times} at={known.at} refresh={refresh} takeBack={() => whileOpen(client('outside_page.take_back', { params }))} />
  if (page.standing !== 'open') return <Ending standing={page.standing} area={page.area.name} />
  return (
    <Alone of={page.area.name} main={whole}>
      <Page title={isClosed ? t('answer.door', { area: visible(page.area.name) }) : page.name ? t('answer.title.name', { name: visible(page.name) }) : t('answer.title')} of={page.area.name}>
        {isClosed && (
          <div className="space-y-5">
            <Notice>{t('answer.closed')}</Notice>
            <AskForCode params={params} link={link} address={door.address ?? ''} at={at} opened={opened} />
          </div>
        )}
        <div hidden={isClosed} className={isClosed ? '' : 'space-y-6'}>
          <div className="space-y-3">
            <LongText text={page.text} nameFile={(id) => nameAmong(page.files, id)} />
            {page.facts.length > 0 && (
              <dl className="divide-y divide-subtle border-y border-subtle">
                {page.facts.map(({ label, value }, index) => (
                  <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 py-2">
                    <dt className="break-words text-secondary">{visible(label)}</dt>
                    <dd className="break-words">{visible(value)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {page.files.length > 0 && <Files params={params} files={page.files} />}
          </div>
          {page.form ? (
            <>
              <QuestionForm
                title={t('inbox.question.form')}
                fields={inTheirWords(fieldsOf(page.form.form, page.form.details), page.form.words)}
                begins={answerWanted(page, wants)}
                given={page.given}
                is="open"
                mayAnswer
                forGood={t('answer.forGood')}
                at={known.at}
                refresh={refresh}
                answer={(form) => whileOpen(client('outside_page.answer', { params, body: { form } }))}
                give={(file, field, timeoutMs) => whileOpen(client('outside_page.add_file', { params, query: { field, name: file.name, type: file.type }, body: file }, { timeoutMs }))}
                onTaken={() => void (address.hasMoved = true)}
              />
              {page.mayDecline && <Decline words={page.words.no} isOpen={wants === 'no'} onTaken={() => void (address.hasMoved = true)} at={known.at} refresh={refresh} send={(reason) => whileOpen(client('outside_page.answer', { params, body: { answer: 'no', reason } }))} />}
            </>
          ) : (
            <>
            {page.cameAgain && (
              <Notice title={t('answer.came')}>
                <p className="break-words">{t('answer.came.more', { at: times.moment(page.cameAgain.at), from: visible(page.from) })}</p>
              </Notice>
            )}
            {isBack && <Notice kind="good">{t('answer.back.done')}</Notice>}
            <YesOrNo begins={wants} words={page.words} takeBackSeconds={page.takeBackSeconds} onTaken={() => void (address.hasMoved = true)} at={known.at} refresh={refresh} send={(answer, reason) => whileOpen(client('outside_page.answer', { params, body: { answer, reason, ...(answer === 'yes' && page.cameAgain && { cameAgain: page.cameAgain.came }) } }))} />
            </>
          )}
          <div className="border-t border-subtle pt-3 text-label text-secondary">
            <p className="break-words">{`${visible(page.from)} · ${visible(page.area.name)}`}</p>
            <Until until={page.until} zone={page.area.timeZone} />
          </div>
        </div>
      </Page>
    </Alone>
  )
}

/** Nobody signs in here: after the hour of the page it asks for a code, and what was sent in between did not arrive. */
const whileOpen = <T,>(sent: Promise<T>): Promise<T> =>
  sent.catch((error: unknown) => {
    throw error instanceof ApiError && error.code === 'not_signed_in' ? new ApiError(401, 'page_closed', error.message, [], null) : error
  })

/** The answer of the link that they pressed, chosen in the form: the yes that the package names, or the other one when there are two. */
function answerWanted({ yes, form }: AskedPage, wants: AnswerLink['wants']): Written {
  if (yes === null || form === null || wants === null) return {}
  const others = fieldsOf(form.form, form.details).find(({ name }) => name === yes.field)?.options.filter((one) => one !== yes.is) ?? []
  const value = wants === 'yes' ? yes.is : others.length === 1 ? others[0]! : null
  return value === null ? {} : { [yes.field]: value }
}

/** The words of the package in the language of the person, where it has some. */
const inTheirWords = (fields: FormField[], words: NonNullable<AskedPage['form']>['words']): FormField[] =>
  fields.map((field) => {
    const own = Object.hasOwn(words, field.name) ? words[field.name]! : {}
    const options = own.options ?? {}
    return { ...field, title: own.label ?? field.title, description: own.help ?? field.description, words: new Map([...field.options.map((one) => [one, field.words.get(one) ?? one] as const), ...Object.entries(options)]) }
  })

function Files({ params, files }: Pick<PartProps, 'params'> & Pick<AskedPage, 'files'>) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  return (
    <section aria-label={t('answer.files')}>
      <ul className="space-y-1">
        {files.map(({ id, name, size }) => (
          <li key={id} className="break-words">
            <a href={address.base + addressOf('outside_page.file', { ...params, file: id })} target="_blank" rel="noopener" className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
              <bdi>{visible(name)}</bdi>
            </a>{' '}
            <span className="text-label text-secondary">{sizeOf(language, size)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Answered({ page: { answered, area, takeBack: may }, times, ...more }: { page: AskedPage; times: Times } & Omit<TakeBackProps, 'may'>) {
  const { t } = useTexts()
  const { at, answer, reason } = answered!
  return (
    <Alone of={area.name}>
      <Page title={t('answer.thanks')} of={area.name}>
        <Said isAnswer className="space-y-3">
          <Notice kind="good" title={t(answer === null ? 'answer.thanks.form' : answer === 'yes' ? 'answer.thanks.yes' : 'answer.thanks.no')}>
            {reason && <p className="break-words whitespace-pre-wrap">{visible(reason)}</p>}
            <p className="text-secondary">
              {times.moment(at)} · {t('runs.head.zone', { zone: times.timeZone })}
            </p>
          </Notice>
          <p>{t('answer.thanks.more')}</p>
        </Said>
        <TakeBack may={may} {...more} />
      </Page>
    </Alone>
  )
}

/** Nothing can be answered here. Each reason says what the person can do now. */
function Ending({ standing, area }: { standing: Exclude<Standing, 'open'> | 'unknown'; area?: string }) {
  const { t } = useTexts()
  return (
    <Alone of={area}>
      <Page title={t(`answer.end.${standing}`)} of={area}>
        <p>{t(`answer.end.${standing}.more`)}</p>
      </Page>
    </Alone>
  )
}

function Starting() {
  const { t } = useTexts()
  const { saidSince } = useConnection()
  return <Page title={t('answer.title')}>{saidSince === null && <Waiting />}</Page>
}

/** A page without a frame, and without the way into the Console: whoever stands here has no account. */
function Alone({ of, main, children }: { of?: string | undefined; main?: RefObject<HTMLElement>; children: ReactNode }) {
  const { t, language } = useTexts()
  const { saidSince } = useConnection()
  const design = useLook()
  const isForTests = useInTests()
  return (
    <div className="min-h-dvh" style={inColours(design)}>
      {design && <Head design={design} />}
      <Said when="away" isAside className="empty:hidden px-4 pt-3">
        {saidSince !== null && <Notice kind="bad" title={t('answer.away', { time: clockIn(language, saidSince) })}>{t('answer.away.more')}</Notice>}
      </Said>
      <div className="mx-auto max-w-2xl px-4 py-8 sm:py-14">
        {of && <p className="mb-6 border-b border-subtle pb-3 font-semibold break-words">{visible(of)}</p>}
        <main ref={main}>
          {isForTests && <div className="mb-6"><Notice>{t('answer.test')}</Notice></div>}
          {children}
        </main>
        <footer className="mt-10">
          {design && <Foot design={design} />}
          <LanguageChoice />
        </footer>
      </div>
    </div>
  )
}

/** The times of the area, as they stand in the email. */
function useTimesOf(timeZone: string): Times {
  const { language } = useTexts()
  const now = new Date(serverNow()).toISOString()
  return timesIn(language, timeZone, now, now)
}
