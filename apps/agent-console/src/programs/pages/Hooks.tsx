/** The addresses that the area calls, and how the last call to each went. */
import { lookedFor } from '@nexgile/agent-spec/signs'
import { useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ShownOnce } from '../../ui/ShownOnce.tsx'
import { Said } from '../../ui/Voice.tsx'
import { type Hook, type HooksPart, lastWords, outcomeWords, shortOf } from '../hooks.ts'
import { AddAddress, AllowHost, type Made, SendTest, type TestAnswer } from './Dialogs.tsx'

const COLUMNS = 'sm:grid sm:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)] sm:gap-x-4'
/** More than these do not stand on one screen, so there is a search for them. */
const FEW = 10

export function HookCard({ area, hooks, known, mayChange, mayTest }: HooksPart & { mayChange: boolean; mayTest: boolean }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const search = address.query().get('search')?.trim() ?? ''
  const all = hooks.webhooks
  const isLong = useIsLong(search !== '' || all.length > FEW)
  const found = all.filter((one) => [one.address, ...one.events, ...(one.workflows ?? [])].some((text) => lookedFor(text).includes(lookedFor(search))))
  const [made, setMade] = useState<Made | null>(null)
  const [tested, setTested] = useState<TestAnswer | null>(null)
  const part = { area, hooks, known }
  return (
    <section aria-labelledby="hooks" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="hooks" className="mb-2 text-label-lg font-semibold">
        {t('programs.hooks')}
      </h2>
      <SecretOnce made={made} close={() => setMade(null)} />
      {isLong && (
        <ListForm
          values={{ search }}
          from=""
          found={{ count: found.length, hasMore: false, nothing: t('programs.hooks.nothing') }}
          send={t('runs.list.find')}
          onSend={({ search: words = '' }) => address.go(areaPath(area, 'programs') + (words && `?${new URLSearchParams({ search: words })}`))}
        >
          <ListField label={t('programs.hooks.search')} className="min-w-0 flex-1 basis-48">
            <input name="search" type="search" maxLength={200} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      {found.length === 0 ? (
        <p className="text-label">{t(all.length > 0 ? 'programs.hooks.nothing' : mayChange ? 'programs.hooks.none' : 'programs.hooks.none.see')}</p>
      ) : (
        <>
          <div aria-hidden className={`hidden border-b border-subtle pb-2 text-label text-secondary ${COLUMNS}`}>
            <span>{t('programs.address')}</span>
            <span>{t('programs.events')}</span>
            <span>{t('programs.last')}</span>
          </div>
          <ul className="divide-y divide-subtle">
            {found.map((one) => (
              <Row key={one.id} area={area} hook={one} />
            ))}
          </ul>
        </>
      )}
      <TestSaid answer={tested} />
      <div className="mt-4 flex flex-wrap gap-3">
        {mayTest && <SendTest {...part} answered={setTested} />}
        <LinkButton to={areaPath(area, 'programs', 'calls')}>{t('programs.calls')}</LinkButton>
        {mayChange && <AddAddress {...part} made={setMade} />}
        {mayChange && <AllowHost {...part} made={setMade} />}
      </div>
    </section>
  )
}

function Row({ area, hook }: { area: string; hook: Hook }) {
  const { t } = useTexts()
  return (
    <li className={`py-3 text-label ${COLUMNS}`}>
      <h3 className="min-w-0 wrap-anywhere">
        <Link to={areaPath(area, 'programs', hook.id)} className="font-medium text-link underline underline-offset-2 hover:no-underline">
          {hook.kind === 'host' ? t('programs.host.any', { host: visible(hook.address) }) : visible(shortOf(hook.address))}
        </Link>
      </h3>
      <dl className="mt-1 space-y-1 sm:contents">
        <div className="min-w-0">
          <dt className="text-secondary sm:sr-only">{t('programs.events')}</dt>
          <dd className="min-w-0 wrap-anywhere">{hook.kind === 'host' ? t('programs.events.start') : hook.events.join(', ')}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-secondary sm:sr-only">{t('programs.last')}</dt>
          <dd>
            <Last hook={hook} />
          </dd>
        </div>
      </dl>
    </li>
  )
}

/** The colour repeats what the words say. */
export function Last({ hook }: { hook: Hook }) {
  const texts = useTexts()
  const said = lastWords(texts, hook, useNow())
  if (!said) return <span className="text-secondary">{texts.t('programs.last.none')}</span>
  return (
    <span className={`inline-flex min-w-0 items-baseline gap-2 ${said.isBad ? 'text-destructive' : ''}`}>
      {said.isBad && <Dot tone="bad" className="translate-y-[-1px]" />}
      <span className="min-w-0 break-words">{said.text}</span>
    </span>
  )
}

/** What a receiver has answered to a test. */
export function TestSaid({ answer }: { answer: TestAnswer | null }) {
  const texts = useTexts()
  return (
    <Said isResult when={answer} className="mt-3 empty:hidden">
      {answer && <Notice kind={answer.taken ? 'good' : 'bad'}>{texts.t(answer.taken ? 'programs.test.taken' : 'programs.test.not', { address: visible(shortOf(answer.address)), answer: outcomeWords(texts, answer) })}</Notice>}
    </Said>
  )
}

/** The secret of an address, the one time that it can be read. */
export function SecretOnce({ made, close }: { made: Made | null; close(): void }) {
  const { t } = useTexts()
  if (made === null) return null
  if ('isLost' in made) return (
    <div className="mb-4">
      <Notice kind="bad">{t('programs.secret.lost', { address: visible(made.address) })}</Notice>
    </div>
  )
  if (made.secret === null) return null
  return (
    <ShownOnce key={made.secret} title={t('programs.secret.made', { address: visible(made.address) })} once={t('programs.secret.once')} value={made.secret} copy={t('programs.secret.copy')} kept={t('programs.secret.kept')} close={close}>
      <p className="text-label">{t('programs.secret.how')}</p>
    </ShownOnce>
  )
}
