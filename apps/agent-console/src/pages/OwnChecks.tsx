/**
 * The servers of the company that are asked before a text or an action goes on (SAF-7). Everybody with a role reads which ones there are. Administrators
 * switch them on here where the part `settings` is on: with a reason, and with a second administrator when less would be asked than before.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { Texts } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { visible } from '../ui/outside.ts'
import { Switch } from '../ui/Switch.tsx'
import type { AreaOfMe } from './index.ts'
import { type Away, AWAYS, changedIn, type Checks, checksIn, type CheckPlace, type CompanyCheck, isLooser, isLooserAway, type OneCheck, PLACES, switched, valueOf } from './own-checks.ts'
import { SaveDraft, useSettingDraft, WaitingChange } from './SettingDraft.tsx'

interface Props {
  area: AreaOfMe
  me: { id: string }
  /** Every server that the settings file names. */
  servers: readonly CompanyCheck[]
  /** Asks what holds now. */
  refresh(): void
}

export function OwnChecks(props: Props) {
  const { t } = useTexts()
  const { area, servers } = props
  const mayChange = area.roles.includes('administrator') && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby="own-checks" className="mt-4 rounded-lg border bg-paper px-4 pt-3 pb-4">
      <h3 id="own-checks" className="mb-2 font-medium">
        {t('content.checks')}
      </h3>
      {servers.length > 0 && mayChange ? <ChecksForm {...props} /> : <ChecksFacts servers={servers} />}
      <p className="mt-3 border-t border-subtle pt-3">
        <span className="font-medium">{t('content.checks.formats')}</span> <span className="text-label text-secondary">{t('content.checks.formats.on')}</span>
        <span className="block text-label text-secondary">{t('content.checks.formats.about')}</span>
      </p>
    </section>
  )
}

const listOf = ({ language }: Texts, words: readonly string[]): string => new Intl.ListFormat(language, { type: 'conjunction', style: 'long' }).format(words)
const placesOf = (texts: Texts, places: readonly CheckPlace[]): string => listOf(texts, places.map((place) => texts.t(`content.place.${place}`)))

function Kind({ kind }: Pick<CompanyCheck, 'kind'>) {
  const { t } = useTexts()
  return <span className="text-label text-secondary">{t(`content.checks.kind.${kind}`)}</span>
}

/** For whoever reads it. */
function ChecksFacts({ servers, children }: { servers: readonly CompanyCheck[]; children?: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  if (servers.length === 0) return <p className="text-secondary">{t('content.checks.none')}</p>
  return (
    <>
      <dl className="divide-y divide-subtle">
        {servers.map(({ id, name, kind, isAsked, places, away }) => (
          <div key={id} className="py-2 first:pt-0">
            <dt className="font-medium break-words">
              {visible(name)} <Kind kind={kind} />
            </dt>
            <dd className="text-label text-secondary">{isAsked ? t(kind === 'opa' ? 'content.checks.change.on.opa' : 'content.checks.change.on', { name: visible(name), places: placesOf(texts, places), away: t(`content.checks.away.${away}`) }) : t('content.checks.off')}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-label text-secondary">{t('content.checks.about')}</p>
      {children}
    </>
  )
}

function ChecksForm({ area, me, servers, refresh }: Props) {
  const texts = useTexts()
  const { t } = texts
  const { form, isLocked, error } = useSettingDraft<Checks>({ area: area.id, me: me.id, name: 'checks', read: checksIn, isSame: (a, b) => changedIn(a, b).length === 0, refresh })
  const [isOpen, setOpen] = useState(false)
  /** How often somebody wanted to save what cannot be saved. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('fieldset[aria-invalid=true] input:enabled')?.focus()
  }, [tries])
  if (form === null) return <ChecksFacts servers={servers}>{isLocked ? <p className="mt-1 text-label text-secondary">{t('content.change.locked')}</p> : error && <ErrorNotice error={error} />}</ChecksFacts>

  const { now, file, draft, change } = form
  const shown = draft ?? now
  const set = (id: string, one: Partial<OneCheck>): void => change({ ...shown, [id]: { ...shown[id]!, ...one } })
  const asked = servers.filter(({ id }) => id in shown)
  const isWrong = asked.some(({ id, kind }) => kind === 'http' && shown[id]!.places.length === 0)
  const words = (is: Checks) => <Changes was={now} is={is} servers={servers} />
  // nothing can be saved until somebody has said yes or no to it, so nothing can be chosen either
  if (form.waiting) {
    return (
      <ChecksFacts servers={servers}>
        <WaitingChange form={form} isHere={() => true} changes={words} />
      </ChecksFacts>
    )
  }
  return (
    <div ref={box}>
      <ul>
        {servers.map((server) => (
          <OneServer key={server.id} server={server} check={shown[server.id]} file={file[server.id]} onSwitch={(isOn) => change(switched(shown, server.id, isOn, file))} onAway={(away) => set(server.id, { away })} />
        ))}
      </ul>
      <p className="mt-2 text-label text-secondary">{t('content.checks.about')}</p>
      {Object.keys(file).length > 0 && <p className="mt-1 text-label text-secondary">{t('content.checks.file')}</p>}
      {asked.length > 0 && (
        <details className="mt-2" open={isOpen} onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary className="min-h-8 cursor-pointer py-1 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:py-2.5">{t('content.checks.more')}</summary>
          <div className="mt-2 space-y-4 text-label">
            {asked.map((server) =>
              server.kind === 'opa' ? (
                <p key={server.id} className="break-words">
                  {t('content.checks.where.opa', { name: visible(server.name) })}
                </p>
              ) : (
                <Places key={server.id} name={server.name} places={shown[server.id]!.places} fixed={file[server.id]?.places ?? []} onChange={(places) => set(server.id, { places })} />
              ),
            )}
          </div>
        </details>
      )}
      <SaveDraft
        form={form}
        title={t('content.checks.save.title')}
        valueWith={(checks) => valueOf(checks, servers)}
        needsSecond={draft !== null && isLooser(now, draft)}
        onWrong={
          isWrong
            ? () => {
                setOpen(true)
                setTries(tries + 1)
              }
            : undefined
        }
        onDone={() => setTries(0)}
      >
        {draft && words(draft)}
      </SaveDraft>
    </div>
  )
}

/** One line, as the picture of the plan has it. What the settings file asks for cannot be switched off. */
function OneServer({ server: { name, kind }, check, file, onSwitch, onAway }: { server: CompanyCheck; check: OneCheck | undefined; file: OneCheck | undefined; onSwitch(isOn: boolean): void; onAway(away: Away): void }) {
  const { t } = useTexts()
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 py-1">
      <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 has-disabled:cursor-default pointer-coarse:min-h-11">
        <Switch isOn={check !== undefined} disabled={file !== undefined} onTurn={onSwitch} />
        <span className="min-w-0 break-words">
          {visible(name)} <Kind kind={kind} />
        </span>
      </label>
      {check && (
        <span className="w-52 max-w-full">
          <select aria-label={t('content.checks.away.of', { name: visible(name) })} value={check.away} onChange={(event) => onAway(event.target.value as Away)} className={FIELD}>
            {AWAYS.map((away) => (
              <option key={away} value={away} disabled={file !== undefined && isLooserAway(file.away, away)}>
                {t(`content.checks.away.${away}`)}
              </option>
            ))}
          </select>
        </span>
      )}
    </li>
  )
}

function Places({ name, places, fixed, onChange }: { name: string; places: readonly CheckPlace[]; fixed: readonly CheckPlace[]; onChange(places: CheckPlace[]): void }) {
  const { t } = useTexts()
  const id = useId()
  const isWrong = places.length === 0
  return (
    <fieldset className="min-w-0" aria-invalid={isWrong} aria-describedby={isWrong ? `${id}-problem` : undefined}>
      <legend className="font-medium break-words">{t('content.checks.where', { name: visible(name) })}</legend>
      <div className="flex flex-wrap gap-x-5">
        {PLACES.map((place) => (
          <label key={place} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
            <input type="checkbox" className="size-4 shrink-0" checked={places.includes(place)} disabled={fixed.includes(place)} onChange={(event) => onChange(PLACES.filter((one) => (one === place ? event.target.checked : places.includes(one))))} />
            <span>{t(`content.at.${place}`)}</span>
          </label>
        ))}
      </div>
      {places.includes('to_model') && <p className="text-secondary">{t('content.checks.where.model')}</p>}
      {isWrong && (
        <p id={`${id}-problem`} className="font-medium text-destructive">
          {t('content.checks.where.nowhere')}
        </p>
      )}
    </fieldset>
  )
}

/** What will be different, in words. */
function Changes({ was, is, servers }: { was: Checks; is: Checks; servers: readonly CompanyCheck[] }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {changedIn(was, is).map((id) => {
        const server = servers.find((one) => one.id === id)
        const name = visible(server?.name ?? id)
        const check = is[id]
        return (
          <li key={id} className="break-words">
            {check === undefined ? t('content.checks.change.off', { name }) : t(server?.kind === 'opa' ? 'content.checks.change.on.opa' : 'content.checks.change.on', { name, places: placesOf(texts, check.places), away: t(`content.checks.away.${check.away}`) })}
          </li>
        )
      })}
    </ul>
  )
}
