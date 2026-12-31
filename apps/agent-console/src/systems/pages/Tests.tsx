/** What the system said about each connection of the area the last time, question by question, and the button that asks it now. */
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { momentIn } from '../../ui/time.ts'
import { checkPath } from '../address.ts'
import { Checked, StatePill } from '../parts.tsx'
import { type Connected, stateOf } from '../state.ts'
import { mayTest, problemWords, TestConnection } from '../TestConnection.tsx'
import { NoConnection } from './NoConnection.tsx'
import type { OfSystemProps } from './SystemPage.tsx'

export function Tests({ area, app, connections, known, timeZone }: OfSystemProps) {
  const { t } = useTexts()
  if (connections.length === 0) return <NoConnection area={area.id} app={app} />
  return (
    <div className="max-w-3xl space-y-3">
      <p>{t('connections.test.what', { system: app.name })}</p>
      <ul className="space-y-3">
        {connections.map((one) => (
          <li key={one.name}>
            <One connection={one} area={area.id} app={app} isAdministrator={area.roles.includes('administrator')} isTester={mayTest(area.roles)} refresh={known.refresh} timeZone={timeZone} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function One({ connection, area, app: { id: app, name: system }, isAdministrator, isTester, refresh, timeZone }: { connection: Connected; area: string; app: Pick<OfSystemProps['app'], 'id' | 'name'>; isAdministrator: boolean; isTester: boolean; refresh(): Promise<void>; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  const { name, ready: { way, look } } = connection
  return (
    <section aria-labelledby={`test-${name}`} className="space-y-3 rounded-lg border bg-paper px-4 py-4 text-label">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`test-${name}`} className="min-w-0 text-label-lg font-semibold break-words">
          {name}
        </h2>
        <StatePill state={stateOf(connection)} isFree={way === 'none'} />
        <Checked at={connection.checkedAt} timeZone={timeZone} isFree={way === 'none'} />
      </div>
      {way === 'person' ? (
        <p>{t('connections.test.people')}</p>
      ) : (
        <>
          <p className="text-secondary">{look ? t('connections.test.last', { at: momentIn(language, Date.parse(look.at), timeZone) }) : t('connections.test.never')}</p>
          {look && (
            <dl className="divide-y divide-subtle">
              {questionsOf(connection.ready).map(({ question, answer, more }) => (
                <div key={question} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                  <dt className="min-w-0 flex-1 basis-56 break-words">{t(question, { system })}</dt>
                  <dd className="min-w-0 break-words">
                    <Pill tone={ANSWERS[answer]}>{t(`connections.test.answer.${answer}`, answer === 'notTold' ? { system } : {})}</Pill> {more !== null && visible(more)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {look?.problem && <p className="break-words">{problemWords(t, system, look.problem.code, look.problem.message)}</p>}
          {isTester && <TestConnection area={area} connection={connection} refresh={refresh} />}
        </>
      )}
      {isAdministrator && (
        <p>
          <Link to={checkPath(area, app, name)} aria-label={t('connections.checkWith', { connection: name })} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('connections.check')}
          </Link>
        </p>
      )}
    </section>
  )
}

const ANSWERS = { yes: 'good', no: 'bad', notTold: 'none', notTested: 'none' } as const satisfies Record<string, PillTone>
interface Answered {
  question: TextKey
  answer: keyof typeof ANSWERS
  /** What there is to say beside it, such as the name of the account. */
  more: string | null
}
/** Codes that say that the sign-in is refused. After any other one, nobody knows whether it would be taken. */
const REFUSED = ['sign_in_needed', 'no_secret', 'not_allowed']

export function questionsOf({ look, lacks }: Pick<Connected['ready'], 'look' | 'lacks'>): Answered[] {
  const problem = look?.problem ?? null
  const isIn = problem === null
  return [
    { question: 'connections.test.question.signIn', answer: isIn ? 'yes' : REFUSED.includes(problem.code) ? 'no' : 'notTested', more: null },
    { question: 'connections.test.question.account', answer: !isIn ? 'notTested' : look?.account ? 'yes' : 'notTold', more: look?.account?.name ?? null },
    { question: 'connections.test.question.rights', answer: !isIn ? 'notTested' : lacks === null ? 'yes' : 'no', more: lacks?.rights.map(({ right }) => right).join(', ') ?? null },
  ]
}
