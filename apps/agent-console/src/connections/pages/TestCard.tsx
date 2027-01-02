/** The test of a connection, question by question, in the words of the person: does it answer, is its certificate right, does it take the account, can the account read, and can it only read. */
import { type ReactNode, useId, useState } from 'react'
import type { Answer, ApiError } from '../../api/client.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { inWords } from '../../i18n/in-words.ts'
import type { Held } from '../../http-services/pages/use-edit.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { isAccountOpen, mayTest } from '../../systems/TestConnection.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'

export type Tested = Pick<Answer<'connections.test'>, 'ok' | 'version' | 'steps' | 'warnings' | 'code' | 'message' | 'old'>
type Step = Tested['steps'][number]
type Asked = Step['question']

/** The Runtime waits up to 40 seconds for a system, and for a database that sleeps up to a minute. */
export const TEST_TAKES = { timeoutMs: 45_000 }
export const TRY_TAKES = { timeoutMs: 90_000 }

const YES: Readonly<Record<Asked, TextKey>> = { reached: 'connect.check.reached', certificate: 'connect.check.certificate', sign_in: 'connect.check.signIn', can_read: 'connect.check.canRead', no_write: 'connect.check.noWrite' }
const NO: Readonly<Record<Asked, TextKey>> = { reached: 'connect.check.reached.no', certificate: 'connect.check.certificate.no', sign_in: 'connect.check.signIn.no', can_read: 'connect.check.canRead.no', no_write: 'connect.check.noWrite.no' }
const OPEN: Readonly<Record<Asked, TextKey>> = { reached: 'connect.check.reached.open', certificate: 'connect.check.certificate.open', sign_in: 'connect.check.signIn.open', can_read: 'connect.check.canRead.open', no_write: 'connect.check.noWrite.open' }
/** What somebody can do about a question that has no answer. */
const WHY: Readonly<Record<string, TextKey>> = { no_person_access: 'connect.check.why.noPersonAccess', not_proven: 'connect.check.why.notProven', no_test_path: 'connect.check.why.noTestPath', not_told: 'connect.check.why.notTold', in_message: 'connect.check.why.inMessage', no_message: 'connect.check.why.noMessage' }
/** What a system has to read, by the kind of the connection. */
const COUNTS: Readonly<Record<string, TextKey>> = { a2a: 'connect.check.count.skills', mcp: 'connect.check.count.tools', sftp: 'connect.check.count.files', sharepoint: 'connect.check.count.sites', document_system: 'connect.check.count.places', git: 'connect.check.count.repositories', web: 'connect.check.count.sites', sql: 'connect.check.count.tables', worker: 'connect.check.count.functions' }

function lineOf(t: Texts['t'], kind: string, { question, state, code, message, ms, count }: Step, { version, steps }: Tested): ReactNode {
  if (state === 'yes') {
    if (ms !== undefined) return t('connect.check.reached.ms', { count: ms })
    if (question === 'sign_in' && version !== null) return t('connect.check.signIn.version', { version: visible(version) })
    return count !== undefined && Object.hasOwn(COUNTS, kind) ? t('connect.check.canRead.count', { what: t(COUNTS[kind]!, { count }) }) : inWords(t, YES, question)
  }
  // what the system said itself is in its own words, and the sentence of the Runtime about it is in English
  if (state === 'no') {
    return (
      <>
        {inWords(t, NO, question)}: <span lang="en">{visible(message)}</span>
      </>
    )
  }
  if (code !== undefined && Object.hasOwn(WHY, code)) {
    // only a service over HTTP has a field for what its test reads, and the field stands in a part of the form that is closed at first
    const why = code === 'not_proven' && kind === 'http' ? 'connect.check.why.notProven.path' : WHY[code]!
    return `${inWords(t, OPEN, question)} ${t(why, { field: t('connect.field.test_path'), more: t('connect.more.place') })}`
  }
  // a no ends the test: what comes after it was not asked
  const isBehind = steps.slice(0, steps.findIndex((one) => one.question === question)).some((one) => one.state === 'no')
  if (!isBehind && question === 'certificate') return t(kind === 'worker' ? 'connect.check.certificate.none' : 'connect.check.certificate.plain')
  if (!isBehind && question === 'no_write') return t(kind === 'index' ? 'connect.check.noWrite.index' : kind === 'graph' ? 'connect.check.noWrite.graph' : kind === 'document_system' ? 'connect.check.noWrite.documents' : kind === 'sql' ? 'connect.check.noWrite.sql' : 'connect.check.noWrite.release')
  return `${inWords(t, OPEN, question)} ${t('connect.check.notYet')}`
}

const MARKS = { yes: { sign: '✓', look: 'text-success', words: 'connections.test.answer.yes' }, no: { sign: '✕', look: 'text-destructive', words: 'connections.test.answer.no' }, not_tested: { sign: '●', look: 'text-tertiary', words: 'connections.test.answer.notTested' } } as const satisfies Record<Step['state'], { sign: string; look: string; words: TextKey }>

interface TestLinesProps {
  kind: string
  tested: Tested
  timeZone: string | undefined
  /** Until when the secret of before goes on. Once it has ended, it helps nobody that it worked. */
  oldUntil?: string | null | undefined
}

export function TestLines({ kind, tested, timeZone, oldUntil }: TestLinesProps) {
  const { t, language } = useTexts()
  const { steps, warnings, message, old, ok } = tested
  const now = useNow(60_000)
  const isOver = old?.until != null && oldUntil !== undefined && (oldUntil === null || Date.parse(oldUntil) <= now)
  return (
    <div className="space-y-2 text-label">
      {steps.length > 0 && (
        <ul aria-label={t('connect.check.what')} className="space-y-1.5">
          {steps.map((step) => {
            const { sign, look, words } = MARKS[step.state] ?? MARKS.not_tested
            return (
              <li key={step.question} data-question={step.question} data-state={step.state} className={`flex items-baseline gap-2 ${step.state === 'no' ? 'text-destructive' : step.state === 'yes' ? '' : 'text-secondary'}`}>
                <span aria-hidden className={`w-4 shrink-0 text-center ${look}`}>
                  {sign}
                </span>
                <span className="min-w-0 wrap-anywhere">
                  <span className="sr-only">{t(words)}: </span>
                  {lineOf(t, kind, step, tested)}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {steps.length === 0 && !ok && (
        <p lang="en" className="wrap-anywhere text-destructive">
          {visible(message ?? '')}
        </p>
      )}
      {old && !(old.works && isOver) && <Notice kind={old.works ? 'info' : 'bad'}>{old.works ? (old.until === null ? t('connect.check.old.works') : t('connect.check.old.until', { at: momentIn(language, Date.parse(old.until), timeZone) })) : t('connect.check.old.refused')}</Notice>}
      {warnings.length > 0 && (
        <ul lang="en" className="list-disc space-y-1 ps-5 wrap-anywhere">
          {warnings.map((one) => (
            <li key={one}>{visible(one)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The card itself. `button`: beside its heading. */
export function TestFrame({ button, children }: { button: ReactNode; children: ReactNode }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-lg border bg-paper p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="text-title">
          {t('connect.check.go')}
        </h2>
        {button}
      </div>
      {children}
    </section>
  )
}

/** When it worked last, and who waits. */
export function LastGood({ lastTest, waiting, timeZone }: Pick<Held, 'lastTest' | 'waiting' | 'timeZone'>) {
  const { t, language } = useTexts()
  if (lastTest === null && waiting === 0) return null
  const at = (time: string): string => momentIn(language, Date.parse(time), timeZone)
  return (
    <p className="text-label text-secondary wrap-anywhere">
      {lastTest !== null &&
        (lastTest.ok
          ? lastTest.by?.name
            ? t('connect.check.last.by', { at: at(lastTest.at), name: visible(lastTest.by.name) })
            : t('connect.check.last', { at: at(lastTest.at) })
          : lastTest.goodAt === null
            ? t('connect.check.last.never', { at: at(lastTest.at) })
            : t('connect.check.last.good', { at: at(lastTest.goodAt) }))}{' '}
      {waiting > 0 && t('connect.check.waiting', { count: waiting })}
    </p>
  )
}

/** Asks for the test, and says how it went. `last`: what the page has heard in the meantime counts for more than the answer. */
export function useTest(ask: () => Promise<Tested | null>, last: { at: string } | null) {
  const [state, setState] = useState<'idle' | 'asks' | { tested: Tested; before: string | null } | Lost | ApiError>('idle')
  return {
    state,
    async test(): Promise<void> {
      const before = last?.at ?? null
      setState('asks')
      try {
        const tested = await ask()
        setState(tested ? { tested, before } : 'idle')
      } catch (error) {
        setState(failureOf(error))
      }
    },
    tested: typeof state === 'object' && 'tested' in state ? state.tested : null,
    /** The page has not heard of this test yet. */
    isNewer: typeof state === 'object' && 'tested' in state && state.before === (last?.at ?? null),
  }
}

interface TestCardProps {
  area: AreaOfMe
  name: string
  /** What people call the system. */
  system: string
  held: Held
  /** Somebody has changed it in the form beside this card, and the test asks with what is saved. */
  isUnsaved: boolean
  refresh(): Promise<void>
}

/** Of a connection that is saved. Whoever only reads sees what the last test found. */
export function TestCard({ area, name, system, held, isUnsaved, refresh }: TestCardProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { lastTest, kind, timeZone, oldUntil } = held
  const { state, test, tested, isNewer } = useTest(async () => {
    try {
      return await client('connections.test', { params: { area: area.id, connection: name } }, TEST_TAKES)
    } finally {
      void refresh()
    }
  }, lastTest)
  if (!(area.features?.includes('connections') ?? false)) return null
  const shown = isNewer ? tested : lastTest
  const may = mayTest(area.roles)
  return (
    <TestFrame
      button={
        may && (
          <Button look="main" disabled={state === 'asks'} onClick={() => void test()}>
            {t('connect.check.now')}
          </Button>
        )
      }
    >
      {shown === null ? (
        <p className="text-label text-secondary">
          {t(may ? 'connect.check.none' : 'connect.check.none.read')}
        </p>
      ) : (
        <TestLines kind={kind} tested={shown} timeZone={timeZone} oldUntil={oldUntil} />
      )}
      <LastGood {...held} />
      {may && isUnsaved && <p className="text-label font-medium">{t('connect.check.saved')}</p>}
      <Said isResult when={state} className="text-label font-medium empty:hidden">
        {state === 'asks' ? t('connect.check.asks', { system }) : tested?.ok ? t(isAccountOpen(tested) ? 'connect.check.answers' : 'connect.check.good', { name: visible(name) }) : null}
      </Said>
      <div role="alert" className="empty:hidden">
        {tested && !tested.ok && <p className="text-label font-medium text-destructive">{t('connect.check.bad', { name: visible(name) })}</p>}
        {state instanceof Lost && <Notice kind="bad">{t('connections.test.unsure')}</Notice>}
      </div>
      {typeof state === 'object' && !('tested' in state) && !(state instanceof Lost) && <ErrorNotice error={state} />}
    </TestFrame>
  )
}
