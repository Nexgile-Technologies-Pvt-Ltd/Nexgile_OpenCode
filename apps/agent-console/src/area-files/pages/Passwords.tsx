/**
 * What happens with a file that opens only with a password: how many passwords are written down in the area, and who is asked when none of them fits. An administrator changes it where the
 * part `settings` is on (docs/agents/locked-files.md).
 */
import { useId } from 'react'
import { roleTitle } from '../../alerts/shared.ts'
import type { Answer } from '../../api/client.ts'
import type { Texts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { SaveDraft, useSettingDraft, WaitingChange, WhyNoForm } from '../../pages/SettingDraft.tsx'
import { secretsPath } from '../../secrets/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import type { Space } from '../look.ts'

type Asked = Answer<'files.space'>['passwords']['ask']

const USUAL_HOURS = 24
const HOURS = [1, 2, 4, 8, 24, 48, 72, 168, 336, 720] as const
/** What every area has, when nobody can say which others there are. */
const ROLES = ['approver', 'operator', 'administrator'] as const

export const askedOf = (value: unknown): Asked => {
  const { ask, hours } = (value ?? {}) as { ask?: string; hours?: number }
  return ask === undefined ? null : { role: ask, hours: hours ?? USUAL_HOURS }
}
export const isSameAsked = (a: Asked, b: Asked): boolean => a?.role === b?.role && a?.hours === b?.hours
export const hoursToChoose = (now: number): number[] => [...new Set<number>([...HOURS, now])].sort((a, b) => a - b)
export const rolesToAsk = (known: readonly string[] | undefined, now: Asked): string[] => [...new Set([...(known ?? ROLES), ...(now ? [now.role] : [])])]

/** `3 days`: nobody reads 72 hours. Up to one day it is said in hours. */
const timeText = (t: Texts['t'], hours: number): string => (hours > 24 && hours % 24 === 0 ? t('areaFiles.passwords.days', { count: hours / 24 }) : t('areaFiles.passwords.hours', { count: hours }))
const askedText = (texts: Texts, asked: Asked): string => (asked === null ? texts.t('areaFiles.passwords.nobody') : texts.t('areaFiles.passwords.asks', { role: roleTitle(texts, asked.role), time: timeText(texts.t, asked.hours) }))

interface PasswordsProps {
  area: AreaOfMe
  me: { id: string }
  known: Shown<Space>
  /** Reads again what depends on it. */
  refresh(): void
}

export function Passwords({ area, me, known, refresh }: PasswordsProps) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const id = useId()
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  const passwords = known.data?.passwords
  const secrets = secretsPath(area.id)
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('areaFiles.passwords.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {passwords && (
          <>
            <p className="mb-3 text-label">
              {passwords.written === 0 ? t('areaFiles.passwords.none') : t('areaFiles.passwords.written', { count: passwords.written })}{' '}
              {address.leadsTo(secrets) !== null && (
                <Link to={secrets} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                  {t('areaFiles.passwords.secrets')}
                </Link>
              )}
            </p>
            {mayChange ? <Choice area={area} me={me} now={passwords.ask} refresh={refresh} /> : <p className="text-label font-medium">{askedText(texts, passwords.ask)}</p>}
            <p className="mt-2 text-label text-secondary">{t('areaFiles.passwords.page')}</p>
          </>
        )}
      </KnownPart>
    </section>
  )
}

function Choice({ area, me, now, refresh }: Pick<PasswordsProps, 'area' | 'me' | 'refresh'> & { now: Asked }) {
  const texts = useTexts()
  const { t } = texts
  const { form, isLocked, error } = useSettingDraft<Asked>({ area: area.id, me: me.id, name: 'filePasswords', read: askedOf, isSame: isSameAsked, refresh })
  const choices = useAnswer('secrets.choices', { params: { area: area.id } }, { waits: !(area.features?.includes('connections') ?? false) })
  if (!form) {
    return (
      <>
        <p className="text-label font-medium">{askedText(texts, now)}</p>
        <WhyNoForm isLocked={isLocked} error={error} />
      </>
    )
  }
  const chosen = form.draft ?? form.now
  const isStill = form.waiting !== null
  const change = (to: Asked) => <p className="text-label">{t('areaFiles.days.change', { from: askedText(texts, form.now), to: askedText(texts, to) })}</p>
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <label className="block min-w-0 flex-1 basis-44">
          <span className="mb-1 block text-label font-medium">{t('areaFiles.passwords.who')}</span>
          <select value={chosen?.role ?? ''} disabled={isStill} onChange={({ target }) => form.change(target.value === '' ? null : { role: target.value, hours: chosen?.hours ?? USUAL_HOURS })} className={FIELD}>
            <option value="">{t('areaFiles.passwords.nobody')}</option>
            {rolesToAsk(choices.data?.roles, chosen ?? form.now).map((role) => (
              <option key={role} value={role}>
                {roleTitle(texts, role)}
              </option>
            ))}
          </select>
        </label>
        {chosen && (
          <label className="block min-w-0 flex-1 basis-28">
            <span className="mb-1 block text-label font-medium">{t('areaFiles.passwords.time')}</span>
            <select value={chosen.hours} disabled={isStill} onChange={({ target }) => form.change({ ...chosen, hours: Number(target.value) })} className={FIELD}>
              {hoursToChoose(form.now?.hours ?? USUAL_HOURS).map((hours) => (
                <option key={hours} value={hours}>
                  {timeText(t, hours)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {chosen && <p className="mt-2 text-label text-secondary">{t(chosen.role === 'administrator' ? 'areaFiles.passwords.then' : 'areaFiles.passwords.half')}</p>}
      <WaitingChange form={form} isHere={() => true} changes={change} />
      {form.waiting === null && (
        <SaveDraft
          form={form}
          title={t('areaFiles.passwords.change')}
          valueWith={(asked) => (asked === null ? {} : { ask: asked.role, hours: asked.hours })}
          needsSecond={false}
          words={{ then: t('areaFiles.passwords.holds'), saved: t('areaFiles.passwords.saved') }}
        >
          {change(chosen)}
        </SaveDraft>
      )}
    </>
  )
}
