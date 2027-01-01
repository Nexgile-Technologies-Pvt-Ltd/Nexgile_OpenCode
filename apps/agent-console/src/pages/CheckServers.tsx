/**
 * The servers that are asked before a text or an action goes on, for the two cards that show them: those of the company (SAF-7) and the services of its
 * cloud (SAF-6). Everybody with a role reads which ones there are. Administrators switch them on here where the part `settings` is on: with a reason,
 * and with a second administrator when less would be asked than before.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { TextKey, Texts } from '../i18n/index.ts'
import { useTexts } from '../state/console.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { visible } from '../ui/outside.ts'
import { Failed } from '../ui/Page.tsx'
import { Switch } from '../ui/Switch.tsx'
import type { AreaOfMe } from './index.ts'
import { type FromOrganization, OfOrganization } from './organization.tsx'
import { type Away, AWAYS, changedIn, type Checks, checksIn, type CheckPlace, type CompanyCheck, findsPeopleOnly, isCloud, isLooser, isLooserAway, type OneCheck, partOf, PLACES, switched, valueOf } from './own-checks.ts'
import { SaveDraft, useSettingDraft, WaitingChange } from './SettingDraft.tsx'

export interface ChecksOfArea {
  area: AreaOfMe
  me: { id: string }
  /** Every server that the settings file names. */
  servers: readonly CompanyCheck[]
  /** Which of them the organisation wants to be asked, whatever the area says. */
  from: FromOrganization
  /** Asks what holds now. */
  refresh(): void
}
/** What somebody can choose for a server. `file`: what the settings file asks for, below which nothing goes. */
export interface OfServer {
  server: CompanyCheck
  /** Null: it is not asked. */
  check: OneCheck | null
  file: OneCheck | null
  /** Null: nothing can be changed here. */
  change: ((one: Partial<OneCheck>) => void) | null
}
interface CardProps extends ChecksOfArea {
  isHere(server: CompanyCheck): boolean
  words: Record<'none' | 'about' | 'more' | 'save', TextKey>
  /** At the right of its line. */
  beside(of: OfServer): ReactNode
  /** Behind `words.more`. Null: there is nothing about this one. */
  details(of: OfServer): ReactNode
  /** Below all details. */
  note?: string | undefined
  /** All kinds that there could be, in their order. One that nobody has set up has a line too. */
  kinds?: ReadonlyArray<CompanyCheck['kind']>
}

export const mayChangeChecks = ({ roles, features }: AreaOfMe): boolean => roles.includes('administrator') && (features?.includes('settings') ?? false)

export function CheckServers(props: CardProps) {
  return props.servers.some(props.isHere) && mayChangeChecks(props.area) ? <Form {...props} /> : <Facts {...props} />
}

/** What stands behind the name: how a server of the company is asked, or whose service it is where its name does not say so. */
function Kind({ server: { id, kind, name }, from }: Pick<OfServer, 'server'> & Pick<ChecksOfArea, 'from'>) {
  const { t } = useTexts()
  const words = t(`content.checks.kind.${kind}`)
  return (
    <>
      {words !== name && <span className="text-label text-secondary">{words}</span>} {from.has(`checks.${id}`) && <OfOrganization />}
    </>
  )
}

/** The lines of a card in their order: a server, or the name of a kind that nobody has set up. */
function linesOf({ t }: Texts, { servers, isHere, kinds }: CardProps): Array<CompanyCheck | string> {
  const here = servers.filter(isHere)
  if (!kinds) return here
  return kinds.flatMap<CompanyCheck | string>((kind) => {
    const ofKind = here.filter((server) => server.kind === kind)
    return ofKind.length > 0 ? ofKind : [t(`content.checks.kind.${kind}`)]
  })
}
const isServer = (line: CompanyCheck | string): line is CompanyCheck => typeof line !== 'string'

const listOf = ({ language }: Texts, words: readonly string[]): string => new Intl.ListFormat(language, { type: 'conjunction', style: 'long' }).format(words)

/** All that holds for a server, in one line. */
function checkText(texts: Texts, name: string, server: CompanyCheck | undefined, { places, away, found }: OneCheck): string {
  const { t } = texts
  const said = { name: visible(name), away: t(`content.checks.away.${away}`) }
  if (server?.kind === 'opa') return t('content.checks.change.on.opa', said)
  const where = listOf(texts, places.map((place) => t(`content.place.${place}`)))
  return server && findsPeopleOnly(server) ? t('content.clouds.change.on.people', { ...said, places: where }) : server && isCloud(server) ? t('content.clouds.change.on', { ...said, places: where, found: t(`content.harm.rule.${found}`) }) : t('content.checks.change.on', { ...said, places: where })
}
const checkOf = ({ isAsked, places, away, found }: CompanyCheck): OneCheck | null => (isAsked ? { places, away, found: found ?? 'ask' } : null)

/** Whether the details are open, where it has to stay as it is while the facts make place for the form. */
interface Fold {
  isOpen?: boolean
  onOpen?(isOpen: boolean): void
}

/** For whoever reads it. */
function Facts({ children, isOpen, onOpen, ...props }: CardProps & Fold & { children?: ReactNode }) {
  const { words, beside, details, note, from } = props
  const texts = useTexts()
  const { t } = texts
  const lines = linesOf(texts, props)
  const here = lines.filter(isServer)
  if (here.length === 0) return <p className="text-secondary">{t(words.none)}</p>
  return (
    <>
      <dl className="divide-y divide-subtle">
        {lines.map((server) => {
          if (!isServer(server)) {
            return (
              <div key={server} className="py-2 first:pt-0">
                <dt className="font-medium">{server}</dt>
                <dd className="text-label text-secondary">{t('content.clouds.notSetUp')}</dd>
              </div>
            )
          }
          const check = checkOf(server)
          const of: OfServer = { server, check, file: null, change: null }
          return (
            <div key={server.id} className="py-2 first:pt-0">
              <dt className="flex flex-wrap justify-between gap-x-4 font-medium">
                <span className="min-w-0 break-words">
                  {visible(server.name)} <Kind server={server} from={from} />
                </span>
                {beside(of)}
              </dt>
              <dd className="text-label break-words text-secondary">{server.isForbidden ? t('content.clouds.forbidden') : check ? checkText(texts, server.name, server, check) : t('content.checks.off')}</dd>
            </div>
          )
        })}
      </dl>
      <p className="mt-2 text-label text-secondary">{t(words.about)}</p>
      {children}
      <More words={words} note={note} {...(isOpen !== undefined && { isOpen })} {...(onOpen && { onOpen })}>
        {here.map((server) => details({ server, check: checkOf(server), file: null, change: null }))}
      </More>
    </>
  )
}

function More({ words, note, children, isOpen, onOpen }: Pick<CardProps, 'words' | 'note'> & Fold & { children: ReactNode[] }) {
  const { t } = useTexts()
  if (children.every((child) => child === null)) return null
  return (
    <details className="mt-2" {...(isOpen !== undefined && { open: isOpen })} onToggle={(event) => onOpen?.(event.currentTarget.open)}>
      <summary className="min-h-8 cursor-pointer py-1 text-label font-medium pointer-coarse:min-h-11 pointer-coarse:py-2.5">{t(words.more)}</summary>
      <div className="mt-2 space-y-4 text-label">
        {children}
        {note && <p className="text-secondary">{note}</p>}
      </div>
    </details>
  )
}

function Form(props: CardProps) {
  const texts = useTexts()
  const { t } = texts
  const { area, me, servers, isHere, words, beside, details, note, from, refresh } = props
  const lines = linesOf(texts, props)
  const here = lines.filter(isServer)
  /** One that the settings file does not name any more stays with those of the company. */
  const isOfCard = (id: string): boolean => {
    const server = servers.find((one) => one.id === id)
    return server ? isHere(server) : !here.some(isCloud)
  }
  const { form, isLocked, error } = useSettingDraft<Checks>({ area: area.id, me: me.id, name: 'checks', read: (value) => partOf(checksIn(value), isOfCard), isSame: (a, b) => changedIn(a, b).length === 0, refresh })
  const [isOpen, setOpen] = useState(false)
  /** How often somebody wanted to save what cannot be saved. */
  const [tries, setTries] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (tries > 0) box.current?.querySelector<HTMLElement>('fieldset[aria-invalid=true] input:enabled')?.focus()
  }, [tries])
  const fold = { isOpen, onOpen: setOpen }
  if (form === null) return <Facts {...props} {...fold}>{isLocked ? <p className="mt-1 text-label text-secondary">{t('content.change.locked')}</p> : <Failed error={error} />}</Facts>

  const { now, file, draft, change, setting } = form
  const shown = draft ?? now
  const isWrong = here.some(({ id, kind }) => kind !== 'opa' && shown[id]?.places.length === 0)
  const changes = (is: Checks) => <Changes was={now} is={is} servers={servers} />
  // nothing can be saved until somebody has said yes or no to it, so nothing can be chosen either
  if (form.waiting) {
    return (
      <Facts {...props} {...fold}>
        <WaitingChange form={form} isHere={([id]) => isOfCard(id!)} changes={changes} />
      </Facts>
    )
  }
  const of = (server: CompanyCheck): OfServer => ({
    server, check: shown[server.id] ?? null, file: file[server.id] ?? null,
    change: (one) => change({ ...shown, [server.id]: { ...shown[server.id]!, ...one } }),
  })
  return (
    <div ref={box}>
      <ul>
        {lines.map((line) =>
          isServer(line) ? (
            <li key={line.id} className="flex flex-wrap items-center justify-between gap-x-4 py-1">
              <label className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2.5 has-disabled:cursor-default pointer-coarse:min-h-11">
                {/* what the settings file asks for cannot be switched off, and what the organisation forbids cannot be switched on */}
                <Switch isOn={shown[line.id] !== undefined} disabled={file[line.id] !== undefined || (line.isForbidden && shown[line.id] === undefined)} onTurn={(isOn) => change(switched(shown, line, isOn, file))} />
                <span className="min-w-0 break-words">
                  {visible(line.name)} <Kind server={line} from={from} />
                </span>
              </label>
              {beside(of(line))}
              {/* the switch is the area's own: the organisation asks for it also when it is off */}
              {line.isForbidden && <p className="w-full text-label break-words text-secondary">{t('content.clouds.forbidden')}</p>}
              {from.has(`checks.${line.id}`) && <p className="w-full text-label break-words text-secondary">{t('content.organization.check', { what: checkText(texts, line.name, line, checkOf(line)!) })}</p>}
            </li>
          ) : (
            <li key={line} className="py-1">
              <label className="flex min-h-9 items-center gap-2.5 pointer-coarse:min-h-11">
                <Switch isOn={false} disabled onTurn={() => {}} />
                <span className="min-w-0 break-words">
                  {line} <span className="text-label text-secondary">{t('content.clouds.notSetUp')}</span>
                </span>
              </label>
            </li>
          ),
        )}
      </ul>
      <p className="mt-2 text-label text-secondary">{t(words.about)}</p>
      {Object.keys(file).length > 0 && <p className="mt-1 text-label text-secondary">{t('content.checks.file')}</p>}
      <More words={words} note={note} {...fold}>
        {here.map((server) => details(of(server)))}
      </More>
      <SaveDraft
        form={form}
        title={t(words.save)}
        valueWith={(checks, held) => valueOf({ ...partOf(checksIn(held), (id) => !isOfCard(id)), ...checks }, servers)}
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
        {draft && changes(draft)}
      </SaveDraft>
    </div>
  )
}

/** `id`: a label beside it says what it is. */
export function AwayField({ server, check, file, change, id }: OfServer & { id?: string }) {
  const { t } = useTexts()
  if (check === null || change === null) return null
  return (
    <select id={id} aria-label={id === undefined ? t('content.checks.away.of', { name: visible(server.name) }) : undefined} value={check.away} onChange={(event) => change({ away: event.target.value as Away })} className={FIELD}>
      {AWAYS.map((away) => (
        <option key={away} value={away} disabled={file !== null && isLooserAway(file.away, away)}>
          {t(`content.checks.away.${away}`)}
        </option>
      ))}
    </select>
  )
}

export function Places({ server: { name }, check, file, change }: OfServer) {
  const { t } = useTexts()
  const id = useId()
  if (check === null || change === null) return null
  const { places } = check
  const isWrong = places.length === 0
  return (
    <fieldset className="min-w-0" aria-invalid={isWrong} aria-describedby={isWrong ? `${id}-problem` : undefined}>
      <legend className="font-medium wrap-anywhere">{t('content.checks.where', { name: visible(name) })}</legend>
      <div className="flex flex-wrap gap-x-5">
        {PLACES.map((place: CheckPlace) => (
          <label key={place} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="size-4 shrink-0"
              checked={places.includes(place)}
              disabled={file?.places.includes(place) ?? false}
              onChange={(event) => change({ places: PLACES.filter((one) => (one === place ? event.target.checked : places.includes(one))) })}
            />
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
  return (
    <ul className="ms-4 list-disc space-y-1 text-label">
      {changedIn(was, is).map((id) => {
        const server = servers.find((one) => one.id === id)
        const name = server?.name ?? id
        const check = is[id]
        return (
          <li key={id} className="break-words">
            {check === undefined ? texts.t('content.checks.change.off', { name: visible(name) }) : checkText(texts, name, server, check)}
          </li>
        )
      })}
    </ul>
  )
}
