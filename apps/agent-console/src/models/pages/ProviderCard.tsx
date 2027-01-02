/**
 * One connection to models (docs/agents/models.md): where it leads, how the Runtime signs in, and which of its models have passed a test. Another way to sign
 * in is chosen in the card itself: below it stands what that way needs, and it holds after somebody has saved it with a reason.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { maySee } from '../../pages/index.ts'
import { SHARED_SECRET } from '../../secrets/shared.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import type { Connection, ModelsOfArea, Tested } from '../draft.ts'
import { keptEdit, type Open, saveEdit } from '../open-edit.ts'
import { isProvider, WAYS } from '../provider.ts'
import { partWords, wayWords } from '../provider-words.ts'
import { whereOf } from '../where.ts'
import { canText, namesIn, problemText } from '../words.ts'
import { useTests } from './use-tests.ts'

const EDIT = { path: 'models/edit-provider', load: async () => (await withLateTexts(import('./EditProvider.tsx'), 'changes', 'connect', 'connect.field', 'models')).EditProvider }

export interface ProviderCardProps {
  area: AreaOfMe
  me: { id: string }
  connection: Connection
  /** The models that the roles have on it, each with the values of its role. */
  tests: readonly Tested[]
  /** The roles that have a model of it. */
  roles: readonly string[]
  canAdd: boolean
  timeZone: string
  known: Shown<ModelsOfArea>
  /** Somebody has just added it, and wants to know whether this model answers. */
  first: string | null
  begun(): void
}
/** Of the roles in one sentence, and of the tests that failed. */
const FEW = 4
const FEW_PROBLEMS = 3
const plain = (connection: string, model: string): Tested => ({ connection, model, thinking: 'off' })

export function ProviderCard({ area, me, connection, tests, roles, canAdd, timeZone, known, first, begun }: ProviderCardProps) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const { name, kind, change, waits, tested } = connection
  const place = `${area.id}/${name}`
  const [open, setKept] = useState<Open | null>(() => keptEdit(place))
  const setOpen = (next: Open | null): void => {
    saveEdit(place, next)
    setKept(next)
  }
  const { run, running, problem } = useTests(area.id, known)
  const isAdministrator = maySee({ needs: 'models.save_connection' }, area.roles)
  const isOpen = isAdministrator && canAdd && connection.from === 'page' && waits === null && isProvider(kind)
  const mayGive = isAdministrator && connection.secrets.some(({ named }) => named === null)
  const mayTest = maySee({ needs: 'models.test' }, area.roles) && connection.key !== 'missing'
  /** Its maker can be asked for the list of its models (BLD-1). A cloud has deployments, and they have the names that somebody gave them. */
  const hasList = maySee({ needs: 'models.look_again' }, area.roles) && connection.key !== 'missing' && (kind === 'openai-compatible' || kind === 'google-gemini')
  const used = new Set(tests.map(({ model }) => model))
  // only an administrator asks a model that no role has
  const all = [...tests, ...(isAdministrator ? tested.filter(({ model }) => !used.has(model)).map(({ model }) => plain(name, model)) : [])]
  useEffect(() => {
    if (first === null) return
    begun()
    void run([plain(name, first)])
  }, [first])

  const begin = (what: Partial<Open>): void => setOpen({ way: null, fields: null, named: null, base: undefined, showsAll: false, isReplacing: false, ...open, ...what })
  const toHeading = (): void => document.getElementById(id)?.focus()
  const way = open?.way ?? connection.signIn
  const testsAll = t(all.length === 1 ? 'models.test' : 'models.test.all')
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <div>
        <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold wrap-anywhere">
          {visible(name)}
        </h2>
        <p className="text-label text-secondary wrap-anywhere">{[whereOf(texts, connection), ...connection.labels.map(visible)].join(' · ')}</p>
      </div>
      {isProvider(kind) &&
        (isOpen && WAYS[kind].length > 1 ? (
          <Segments label={t('models.provider.way')} field="way" options={WAYS[kind].map((one) => ({ id: one, name: t(wayWords(kind, one).label) }))} chosen={way} onChoose={(chosen) => begin({ way: chosen })} />
        ) : (
          <p className="text-label">
            <span className="text-secondary">{t('models.provider.way')}: </span>
            {t(wayWords(kind, connection.signIn).label)}
          </p>
        ))}
      {open ? (
        <OpenPage
          page={EDIT}
          area={area}
          me={me}
          connection={connection}
          open={open}
          setOpen={setOpen}
          known={known}
          timeZone={timeZone}
          onClosed={toHeading}
        />
      ) : (
        <>
          <State connection={connection} isTesting={running > 0} />
          <div role="alert" className="empty:hidden">
            {problem === 'long' ? <Notice>{t('models.test.long')}</Notice> : problem instanceof Lost ? <Notice kind="bad">{t('models.test.unsure')}</Notice> : problem && <ErrorWords error={problem} />}
          </div>
          {roles.length > 0 && <p className="text-label text-secondary wrap-anywhere">{usedBy(texts, roles)}</p>}
          {connection.secrets.map(({ part, named }) => {
            if (named === null && !isOpen) return null
            const called = partWords(part)
            const others = Object.fromEntries(connection.secrets.flatMap((one) => (one.named === null || one.part === part ? [] : [[one.part, one.named]])))
            return (
              <OpenPage
                key={part}
                page={SHARED_SECRET}
                area={area}
                place={`modelConnections.${name}#${part}`}
                title={connection.secrets.length > 1 && called ? `${name}: ${t(called.label)}` : name}
                named={named}
                hasOwn={connection.key === 'kept'}
                mayChange={isOpen}
                at={known.at}
                refresh={() => void known.refresh()}
                own={() => begin({ isReplacing: true, named: others })}
              />
            )
          })}
          {connection.from === 'file' ? (
            <p className="text-label text-secondary">{t('models.provider.fromFile')}</p>
          ) : (
            change && <p className="text-label text-secondary wrap-anywhere">{t('models.provider.changed', { who: visible(change.by.name ?? t('shell.somebody')), at: momentIn(language, Date.parse(change.at), timeZone), reason: visible(change.reason) })}</p>
          )}
          {waits && (
            <Notice title={t('models.closed.waits', { who: visible(waits.by.name ?? t('shell.somebody')) })}>
              <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(waits.reason) })}</p>
              {maySee({ needs: 'settings.proposals' }, area.roles) && (
                <Link to={areaPath(area.id, 'changes')} className="font-medium underline underline-offset-2">
                  {t('models.closed.changes')}
                </Link>
              )}
            </Notice>
          )}
          {(mayTest || mayGive || isOpen || hasList) && (
            <div className="flex flex-wrap gap-2">
              {mayTest && all.length > 0 && (
                <Button aria-label={`${testsAll}: ${visible(name)}`} disabled={running > 0} onClick={() => void run(all)}>
                  {testsAll}
                </Button>
              )}
              {hasList && (
                <LinkButton to={areaPath(area.id, 'models', 'of', name)} aria-label={t('models.provider.models.of', { name: visible(name) })}>
                  {t('models.provider.models')}
                </LinkButton>
              )}
              {isOpen && (
                <Button aria-label={t('models.provider.change.of', { name: visible(name) })} onClick={() => begin({ showsAll: true })}>
                  {t('models.provider.change')}
                </Button>
              )}
              {mayGive && (
                <Button look={connection.key === 'missing' ? 'main' : 'usual'} onClick={() => begin({ isReplacing: true })}>
                  {t(connection.key === 'missing' ? 'models.provider.key.give' : 'models.provider.key.new')}
                </Button>
              )}
              {isOpen && <TakeAway area={area.id} me={me.id} connection={connection} roles={roles} known={known} />}
            </div>
          )}
          {mayTest && (tested.length > 0 || isAdministrator) && (
            <Tests of={id} connection={connection} timeZone={timeZone} isFirst={all.length === 0 && connection.from === 'page'} isUsed={all.length > 0} ask={isAdministrator ? (model) => void run([plain(name, model)]) : null} isTesting={running > 0} />
          )}
        </>
      )}
    </section>
  )
}

function usedBy(texts: ReturnType<typeof useTexts>, roles: readonly string[]): string {
  if (roles.length <= FEW) return texts.t('models.provider.usedBy', { roles: namesIn(texts, roles) })
  return texts.t('models.provider.usedBy.more', { roles: roles.slice(0, FEW - 1).map(visible).join(', '), count: roles.length - FEW + 1 })
}

/** In one sentence what it can do now, or what is in its way. */
function State({ connection, isTesting }: { connection: Connection; isTesting: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { key, good, tested } = connection
  if (isTesting) {
    return (
      <p className="flex items-baseline gap-2">
        <Dot tone="waiting" />
        {t('models.test.isTesting')}
      </p>
    )
  }
  if (key === 'missing') {
    return (
      <p className="flex items-start gap-2 font-medium text-destructive">
        <Icon name="warning" className="mt-0.5" />
        {t('models.provider.key.missing')}
      </p>
    )
  }
  const wrong = tested.flatMap(({ model, problem }) => (problem ? [{ model, problem }] : []))
  return (
    <div className="space-y-2">
      {(good > 0 || wrong.length === 0) && (
        <p className="flex items-start gap-2 wrap-anywhere">
          {good > 0 ? <Icon name="check" className="mt-0.5 text-success" /> : <Dot tone="plain" className="mt-2" />}
          <span className="min-w-0">
            {good > 0 ? canText(texts, connection) : t('models.provider.untested')} {key !== 'named' && t(`models.provider.key.${key}`)}
          </span>
        </p>
      )}
      {wrong.slice(0, FEW_PROBLEMS).map(({ model, problem }) => (
        <div key={model} className="flex items-start gap-2">
          <Icon name="warning" className="mt-0.5 text-destructive" />
          <div className="min-w-0 wrap-anywhere">
            <p className="font-medium text-destructive">{t('models.provider.tested.bad', { model: visible(model), problem: problemText(texts, problem, connection) })}</p>
            {/* the Runtime names the right or the setting that is missing, and it speaks English */}
            <p lang="en" className="text-label">
              {visible(problem.message)}
            </p>
          </div>
        </div>
      ))}
    </div>
  )
}

/** `of`: the id of the heading of the connection. */
function Tests({ of, connection, timeZone, isFirst, isUsed, ask, isTesting }: { of: string; connection: Connection; timeZone: string; isFirst: boolean; isUsed: boolean; ask: ((model: string) => void) | null; isTesting: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const { tested, kind } = connection
  const [model, setModel] = useState('')
  const [isMissing, setMissing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const form = ask && (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const name = model.trim()
        setMissing(name === '')
        if (name === '') return field.current?.focus()
        if (!isTesting) ask(name)
      }}
      className="flex flex-wrap items-end gap-2"
    >
      <div className="min-w-0 flex-1 basis-48">
        <Field field="test" label={t(kind === 'azure-openai' ? 'models.provider.test.deployment' : 'models.provider.test.model')} hint={t('models.provider.test.hint')} error={isMissing ? t('models.model.missing') : null}>
          {(shared) => <input {...shared} ref={field} value={model} maxLength={2048} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" onChange={(event) => setModel(event.target.value)} />}
        </Field>
      </div>
      <Button type="submit" aria-describedby={of} disabled={isTesting}>
        {t('models.test')}
      </Button>
    </form>
  )
  if (isFirst) return form
  return (
    <details>
      <summary aria-describedby={of} className="flex min-h-9 items-center text-label font-medium underline underline-offset-2 pointer-coarse:min-h-11">{t(tested.length > 0 ? 'models.provider.tested' : isUsed ? 'models.provider.test.other' : 'models.provider.test.one')}</summary>
      <div className="space-y-3 pt-1">
        {tested.length > 0 && (
          <ul className="space-y-1 text-label">
            {tested.map(({ model: one, problem, at }) => (
              <li key={one} className="flex items-baseline gap-2">
                <Dot tone={problem ? 'bad' : 'good'} />
                <span className="min-w-0 wrap-anywhere">
                  {visible(one)}: {problem ? problemText(texts, problem, connection) : t('models.provider.tested.good')} <span className="text-secondary">{momentIn(language, Date.parse(at), timeZone)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {form}
      </div>
    </details>
  )
}

/** Nobody takes one away while a role has a model of it. */
function TakeAway({ area, me, connection: { name, change, waits }, roles, known }: { area: string; me: string; connection: Connection; roles: readonly string[]; known: Shown<ModelsOfArea> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const { open, send } = useSaw(change?.number ?? null)
  return (
    <>
      <ReasonDialog
        label={t('models.provider.remove')}
        offBecause={roles.length > 0 ? id : null}
        confirmLook="danger"
        title={t('models.provider.remove.title', { name: visible(name) })}
        confirm={t('models.provider.remove')}
        reasonLabel={t('changes.reason')}
        onOpen={open}
        send={(reason) => send((replaces) => client('settings.back', { params: { area, name: `modelConnections.${name}` }, body: { to: 0, replaces, reason } }))}
        failed={(failure) => <Refused failure={failure} />}
        refresh={() => void known.refresh()}
        at={known.at}
        // the card goes away with it, and this dialog too
        hasArrived={({ reason }) => waits?.by.id === me && waits.reason === reason}
        said={() => t('models.provider.remove.said', { name: visible(name) })}
        onDone={() => void known.refresh()}
        goesAway
      >
        <p className="text-label">{t('models.provider.remove.more')}</p>
      </ReasonDialog>
      {roles.length > 0 && (
        <p id={id} className="basis-full text-label text-secondary">
          {t('models.provider.remove.used')}
        </p>
      )}
    </>
  )
}
