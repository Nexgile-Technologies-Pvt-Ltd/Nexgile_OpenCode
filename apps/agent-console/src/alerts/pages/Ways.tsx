/** Whom an alert tells: a switch for each way, and below it what that way needs. Several of one kind are possible, and one can wait until the one before it does not work. */
import { type ReactNode, useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CopyText } from '../../ui/CopyText.tsx'
import { visible } from '../../ui/outside.ts'
import { Choices, Field } from '../../ui/PageField.tsx'
import { Switch } from '../../ui/Switch.tsx'
import { dateIn } from '../../ui/time.ts'
import { type DraftWay, isKept, MOST_WAYS, newSecret, newWay } from '../form.ts'
import { type AlertsOfArea, type By, type Kind, roleTitle, RUNTIME_ROLES, whyWords } from '../words.ts'

/** What came of a test, by the key of the way. */
export type Tested = ReadonlyMap<number, { by: By; ok: boolean; status: number | null; code: string | null }>
export type Wrong = ReadonlyMap<string, ReactNode>

/** The kinds that are about an agent, whose owner can be told. */
const OWNED: ReadonlySet<Kind> = new Set(['runs_failed', 'run_slow', 'cost', 'score', 'ends_soon'])

interface WaysProps {
  kind: Kind
  ways: readonly DraftWay[]
  all: Pick<AlertsOfArea, 'roles' | 'sendsMail' | 'timeZone'>
  /** Who gave a way its secret, and when. */
  givenBy(way: DraftWay): string | null
  tested: Tested
  wrong: Wrong
  set(at: string, ways: readonly DraftWay[]): void
}

export function Ways({ kind, ways, all, givenBy, tested, wrong, set }: WaysProps) {
  const { t } = useTexts()
  const id = useId()
  const change = (key: number, next: Partial<DraftWay>, field = ''): void => set(field && `way.${key}.${field}`, ways.map((one) => (one.key === key ? { ...one, ...next } : one)))
  /** What signs its calls is made here, because the program that is called needs it before the first test. */
  const turn = (way: DraftWay, isOn: boolean): void => {
    if (!isOn && ways.filter(({ kind }) => kind === way.kind).length > 1) return set(`way.${way.key}`, ways.filter((one) => one !== way))
    change(way.key, { isOn, ...(isOn && way.kind === 'webhook' && !isKept(way) && way.secret === '' && { secret: newSecret() }) }, 'all')
  }
  const on = ways.filter(({ isOn }) => isOn)
  const error = wrong.get('ways')
  return (
    <Choices field="ways" label={t('alerts.form.tell')} error={error ?? null}>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {ways.map((way) => {
          const before = on[on.indexOf(way) - 1]
          const isLastOfKind = ways.findLast(({ kind }) => kind === way.kind) === way
          const result = tested.get(way.key)
          return (
            <li key={way.key} className="space-y-3 px-3 py-2">
              <label className="flex min-h-8 items-center gap-3 text-label pointer-coarse:min-h-11">
                <Switch isOn={way.isOn} onTurn={(isOn) => turn(way, isOn)} disabled={way.kind === 'email' && !all.sendsMail && !way.isOn} />
                <span className="min-w-0 flex-1 font-medium">{t(`alerts.way.${way.kind}`)}</span>
                {way.kind === 'webhook' && <span className="text-secondary">{t('alerts.way.signed')}</span>}
              </label>
              {way.kind === 'email' && !all.sendsMail && <p className="text-label text-secondary">{t('alerts.form.noMail')}</p>}
              {way.isOn && (
                <div className="space-y-3 pb-2 sm:ps-12">
                  {way.kind === 'email' ? (
                    <EmailFields kind={kind} way={way} roles={all.roles} wrong={wrong} change={(next, field) => change(way.key, next, field)} />
                  ) : way.kind === 'chat' ? (
                    <ChatFields way={way} given={givenBy(way)} wrong={wrong} change={(next, field) => change(way.key, next, field)} />
                  ) : (
                    <WebhookFields way={way} given={givenBy(way)} wrong={wrong} change={(next, field) => change(way.key, next, field)} />
                  )}
                  {before && <Check label={t('alerts.form.onlyIfFailed', { way: wayName(t, before) })} isOn={way.onlyIfFailed} set={(onlyIfFailed) => change(way.key, { onlyIfFailed })} />}
                  {result && (
                    <p className={`text-label font-medium ${result.ok ? '' : 'text-destructive'}`}>
                      {result.ok ? t(result.by === 'email' ? 'alerts.tested.email' : 'alerts.tested.ok', { status: String(result.status ?? '') }) : t('alerts.tested.not', { why: whyWords({ t }, result) })}
                    </p>
                  )}
                  {way.kind !== 'email' && isLastOfKind && on.length < MOST_WAYS && (
                    <Button onClick={() => set('ways', ways.flatMap((one) => (one === way ? [one, newWay(way.kind, { isOn: true, ...(way.kind === 'webhook' && { secret: newSecret() }) })] : [one])))}>
                      <span aria-hidden>+</span> {t(`alerts.form.more.${way.kind}`)}
                    </Button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Choices>
  )
}

type T = ReturnType<typeof useTexts>['t']
export const wayName = (t: T, { kind, chat, name, address }: DraftWay): string =>
  kind === 'email' ? t('alerts.way.email') : kind === 'webhook' ? t('alerts.tells.webhook', { host: visible(URL.parse(address)?.host ?? '…') }) : t(`alerts.tells.${chat}`, { name: t('runs.quoted', { text: visible(name.trim() || '…') }) })

interface FieldsOfWay {
  way: DraftWay
  wrong: Wrong
  change(next: Partial<DraftWay>, field?: string): void
}

export const Check = ({ label, isOn, set }: { label: string; isOn: boolean; set(isOn: boolean): void }) => (
  <label className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
    <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} onChange={({ target }) => set(target.checked)} />
    <span className="min-w-0 wrap-anywhere">{label}</span>
  </label>
)

function EmailFields({ kind, way, roles, wrong, change }: FieldsOfWay & { kind: Kind; roles: AlertsOfArea['roles'] }) {
  const { t } = useTexts()
  const at = `way.${way.key}`
  return (
    <WhoFields field={at} roles={roles} chosen={way} wrong={{ who: wrong.get(`${at}.who`), people: wrong.get(`${at}.people`) }} change={change}>
      {OWNED.has(kind) || way.owner ? <Check label={t(kind === 'ends_soon' ? 'alerts.form.who.owner.ends' : 'alerts.form.who.owner')} isOn={way.owner} set={(owner) => change({ owner }, 'who')} /> : null}
      {kind === 'approval_waits' && <Check label={t('alerts.form.who.group')} isOn={way.group} set={(group) => change({ group }, 'who')} />}
    </WhoFields>
  )
}

interface WhoFieldsProps {
  /** What the names of its two fields begin with. */
  field: string
  /** Those of the area, and how many people have each. */
  roles: AlertsOfArea['roles']
  chosen: { roles: readonly string[]; people: string }
  wrong: { who?: ReactNode; people?: ReactNode }
  change(next: { roles: string[] } | { people: string }, field: 'who' | 'people'): void
  /** Above the roles. */
  children?: ReactNode
}

/** Whom an email goes to: everybody with one of these roles, and these addresses. */
export function WhoFields({ field, roles, chosen, wrong, change, children }: WhoFieldsProps) {
  const texts = useTexts()
  const { t } = texts
  const people = new Map(roles.map((one) => [one.role, one.people]))
  const names = [...new Set([...RUNTIME_ROLES, ...roles.map(({ role }) => role).toSorted(), ...chosen.roles])]
  const turn = (role: string, isOn: boolean): void => change({ roles: names.filter((one) => (one === role ? isOn : chosen.roles.includes(one))) }, 'who')
  return (
    <>
      <Choices field={`${field}.who`} label={t('alerts.form.who')} error={wrong.who ?? null}>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {children}
          {names.map((role) => (
            <Check key={role} label={t('alerts.form.who.role', { role: roleTitle(texts, role), count: people.get(role) ?? 0 })} isOn={chosen.roles.includes(role)} set={(isOn) => turn(role, isOn)} />
          ))}
        </div>
      </Choices>
      <Field field={`${field}.people`} label={t('alerts.form.people')} hint={t('alerts.form.people.hint')} error={wrong.people ?? null}>
        {(shared) => <textarea {...shared} rows={2} maxLength={13_000} spellCheck={false} autoCapitalize="none" value={chosen.people} onChange={(event) => change({ people: event.target.value }, 'people')} />}
      </Field>
    </>
  )
}

/** That a secret is kept, with the way to give another one. */
function Kept({ label, given, more, replace }: { label: string; given: string | null; more: string; replace(): void }) {
  const { t } = useTexts()
  return (
    <div>
      <h4 className="mb-1 text-label font-medium">{label}</h4>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg border bg-paper py-1 ps-3 pe-1">
        <p className="min-w-0 py-1 text-label break-words">
          <span aria-hidden="true">•••••••• </span>
          <span className="sr-only">{t('alerts.form.kept')} </span>
          {given}
        </p>
        <Button className="shrink-0" onClick={replace}>
          {more}
        </Button>
      </div>
    </div>
  )
}
export const givenWords = (texts: ReturnType<typeof useTexts>, { at, by, timeZone }: { at: string; by: string | null; timeZone: string }): string =>
  texts.t('alerts.form.given', { at: dateIn(texts.language, Date.parse(at), timeZone), who: by === null ? texts.t('shell.somebody') : visible(by) })

export function ChatFields({ way, given, wrong, change }: FieldsOfWay & { given: string | null }) {
  const { t } = useTexts()
  const at = (field: string): string => `way.${way.key}.${field}`
  // somebody wants to give another one: until then the field is not there
  const isOpen = !isKept(way) || way.secret !== '' || way.isReplacing
  const label = t('alerts.form.chat.address')
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <Field field={at('chat')} label={t('alerts.form.chat')} error={null}>
          {(shared) => (
            <select {...shared} value={way.chat} onChange={(event) => change({ chat: event.target.value as DraftWay['chat'] }, 'chat')}>
              <option value="teams">{t('alerts.way.teams')}</option>
              <option value="slack">{t('alerts.way.slack')}</option>
            </select>
          )}
        </Field>
        <Field field={at('name')} label={t('alerts.form.name')} error={wrong.get(at('name')) ?? null}>
          {(shared) => <input {...shared} autoComplete="off" maxLength={100} value={way.name} onChange={(event) => change({ name: event.target.value }, 'name')} />}
        </Field>
      </div>
      {isOpen ? (
        <Field field={at('secret')} label={label} hint={t(`alerts.form.chat.hint.${way.chat}`)} error={wrong.get(at('secret')) ?? null}>
          {(shared) => <input {...shared} type="password" autoComplete="new-password" spellCheck={false} maxLength={10_000} value={way.secret} onChange={(event) => change({ secret: event.target.value }, 'secret')} />}
        </Field>
      ) : (
        <Kept label={label} given={given} more={t('alerts.form.replace')} replace={() => change({ isReplacing: true }, 'secret')} />
      )}
    </>
  )
}

export function WebhookFields({ way, given, wrong, change }: FieldsOfWay & { given: string | null }) {
  const { t } = useTexts()
  const at = (field: string): string => `way.${way.key}.${field}`
  const label = t('alerts.form.secret')
  const setAddress = (address: string): void => {
    const next = { ...way, address }
    // another address is another receiver, and gets a secret of its own
    change({ address, secret: isKept(next) && !way.isReplacing ? '' : way.secret || newSecret() }, 'address')
  }
  return (
    <>
      <Field field={at('address')} label={t('alerts.form.address')} error={wrong.get(at('address')) ?? null}>
        {(shared) => <input {...shared} type="url" inputMode="url" autoComplete="off" spellCheck={false} maxLength={2000} value={way.address} onChange={(event) => setAddress(event.target.value)} />}
      </Field>
      {way.secret === '' && isKept(way) ? (
        <Kept label={label} given={given} more={t('alerts.form.newSecret')} replace={() => change({ secret: newSecret(), isReplacing: true }, 'secret')} />
      ) : (
        <div data-field={at('secret')}>
          <h4 className="mb-1 text-label font-medium">{label}</h4>
          {way.secret === '' ? (
            // the alert waited for a second administrator, who agreed: what was made for it before that is not kept
            <>
              <p className="mb-2 text-label text-secondary">{t('alerts.form.secret.none')}</p>
              <Button onClick={() => change({ secret: newSecret() }, 'secret')}>{t('alerts.form.secret.make')}</Button>
            </>
          ) : (
            <>
              <p className="mb-2 text-label text-secondary">{t(isKept(way) ? 'alerts.form.secret.another' : 'alerts.form.secret.once')}</p>
              <CopyText text={way.secret} name={label} label={t('alerts.form.secret.copy')} copied="alerts.copied" notCopied="alerts.copied.not" />
            </>
          )}
          {wrong.get(at('secret')) && <p className="mt-1 text-label font-medium text-destructive">{wrong.get(at('secret'))}</p>}
        </div>
      )}
    </>
  )
}
