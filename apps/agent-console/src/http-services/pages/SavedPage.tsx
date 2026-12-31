/**
 * One connection that is saved, whatever its kind: what waits for a second administrator, the button that removes it, its test, who has changed what,
 * and who works with it. What stands between, each kind draws itself. The page of an agent of another platform (`../../other-agents`) uses it too.
 */
import { type ReactNode, useEffect, useId, useState } from 'react'
import { questionsPath } from '../../asking/address.ts'
import { ChangesStrip } from '../../connections/pages/ChangesStrip.tsx'
import { CopyTo } from '../../connections/pages/CopyTo.tsx'
import { useFrame } from '../../connections/pages/Frame.tsx'
import { SecretTimes } from '../../connections/pages/SecretTimes.tsx'
import { TakeOver } from '../../connections/pages/TakeOver.tsx'
import { TestCard } from '../../connections/pages/TestCard.tsx'
import type { TextKey } from '../../i18n/index.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type AreaOfMe, type ConsolePageProps, isHere, maySee } from '../../pages/index.ts'
import { SHARED_SECRET } from '../../secrets/shared.ts'
import { GoBack, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { type Shown as Asked, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { CARD } from '../../ui/card.ts'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { CertificateLine, Kept } from './Secret.tsx'
import type { EditProps, Held } from './use-edit.tsx'

/** It asks for its own answer, and stands below everything else. */
const LAST_PROOF = { path: 'connections/last-proof', load: async () => (await withLateTexts(import('../../proofs/LastProof.tsx'), 'connections.check', 'proofs', 'proofs.last')).LastProof }
const USED_BY = { path: 'connections/used-by', load: async () => (await import('../../systems/pages/UsedBy.tsx')).UsedBy }

interface ReadPageProps extends Pick<ConsolePageProps, 'area'> {
  name: string
  known: Asked<Held>
  /** The way back to the list, above the heading. */
  above: ReactNode
  /** What it is, such as "Oracle". */
  about: string
  /** The kind has its own card for the test, with what somebody has typed. */
  hasOwnTest?(data: Held): boolean
}
export interface SavedPageProps extends ReadPageProps, Pick<ConsolePageProps, 'me'> {
  /** The list in which it stood, for whoever has removed it. */
  list: string
  /** `now`: what the form needs to know about the settings of the area. */
  children(data: Held, now: Pick<EditProps, 'area' | 'me' | 'name' | 'settings' | 'proposals' | 'at' | 'refresh' | 'onSaved' | 'onChanged'>): ReactNode
}

/** For whoever may change it. */
export function SavedPage({ area, me, name, known, above, about, hasOwnTest, list, children }: SavedPageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const { known: all, settings, proposals, shared, mayChange } = useSettings(area, me, () => void known.refresh())
  const setting = settings.find((one) => one.name === `connections.${name}`)
  const waits = proposals.find((one) => one.name === `connections.${name}`)
  // somebody has made it anew under a name that led elsewhere before, so there is none until a second person agrees
  const isAwaited = known.error?.status === 404 && waits !== undefined
  const { data } = known
  const Frame = useFrame()
  // no answer came, or another one than expected: the dialog stays until it knows what holds, also when the connection is gone by then
  const [hasPressed, setPressed] = useState(false)
  const [isUnsaved, setUnsaved] = useState(false)
  // what the page knows about the setting comes a moment before or after the connection itself
  const change = setting?.change?.number ?? null
  useEffect(() => {
    if (data && data.from === 'page' && change !== null && change !== data.change) void known.refresh()
  }, [change])
  return (
    <Frame
      title={visible(name)}
      above={above}
      about={about}
      hasCard={!isAwaited}
      {...(!isAwaited && { known })}
      actions={
        setting && mayChange && ((data?.from === 'page' && setting.value !== null) || hasPressed) && (
          <GoBack
            {...shared}
            refresh={() => {
              setPressed(true)
              shared.refresh()
            }}
            setting={setting}
            to={0}
            words={
              // what the settings file says of it holds again, so nobody loses it
              data?.isInFile
                ? { label: t('connect.giveBack'), title: t('connect.giveBack.title', { name: visible(name) }), confirm: t('connect.giveBack.now'), more: <p className="text-label">{t('connect.giveBack.more')}</p>, said: t('connect.gaveBack', { name: visible(name) }) }
                : { label: t('connect.remove'), title: t('connect.remove.title', { name: visible(name) }), confirm: t('connect.remove.now'), more: <Losing area={area.id} name={name} kind={data?.kind} />, said: t('connect.removed', { name: visible(name) }) }
            }
            onDone={() => {
              void all.refresh()
              // the list beside it hears it too
              void known.refresh()
              if (!data?.isInFile) address.go(list)
            }}
          />
        )
      }
    >
      {waits && (
        <div id={waitsId(`connections.${name}`)} className="mb-4 max-w-4xl">
          <Notice title={t('changes.waits')}>
            {data?.parts.length !== 0 && <p>{t('connect.waits.secret')}</p>}
            <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
              {t('connect.waits.look')}
            </Link>
          </Notice>
        </div>
      )}
      {data && (
        <div className="space-y-4">
          {children(data, { area, me, name, settings, proposals, at: all.at, refresh: shared.refresh, onSaved: () => shared.refresh(), onChanged: setUnsaved })}
          <More {...{ area, name, about, data, isUnsaved }} hasTest={hasOwnTest?.(data) ?? false} refresh={known.refresh} />
          <AreaClock timeZone={data.timeZone} />
        </div>
      )}
    </Frame>
  )
}

/** For everybody else who may read it. */
export function ReadPage({ area, name, known, above, about, children }: ReadPageProps & { children(data: Held): ReactNode }) {
  const Frame = useFrame()
  return (
    <Frame title={visible(name)} above={above} about={about} known={known} hasCard>
      {known.data && (
        <div className="space-y-4">
          {children(known.data)}
          <More {...{ area, name, about }} data={known.data} isUnsaved={false} hasTest={false} refresh={known.refresh} />
          <AreaClock timeZone={known.data.timeZone} />
        </div>
      )}
    </Frame>
  )
}

interface ShownProps {
  area: AreaOfMe
  name: string
  data: Held
  /** Whoever may change something here: when the page heard last what holds, and how it asks again. */
  now: { at: number | null; refresh(): void } | null
  /** The page on which somebody changes the whole of it, where that is another one. */
  elsewhere?: { to: string; words: TextKey } | null
  /** The settings themselves, in cards. */
  children: ReactNode
}

/** What the settings say, without a field, and why nobody changes them here. */
export function Shown({ area, name, data, now, elsewhere = null, children }: ShownProps) {
  const { t } = useTexts()
  const id = useId()
  const isAdministrator = maySee({ needs: 'connections.save' }, area.roles)
  return (
    <div className="max-w-4xl space-y-4">
      {children}
      {data.secret !== 'none' && (
        <section className="space-y-3 rounded-lg border bg-paper p-4" aria-labelledby={`${id}-secret`}>
          <h2 id={`${id}-secret`} className="text-title">
            {t('connect.secret')}
          </h2>
          {data.named[''] !== undefined ? null : data.secret === 'kept' ? <Kept parts={data.parts} replace={null} /> : <p>{t(data.secret === 'missing' ? 'connect.secret.missing' : 'connect.secret.elsewhere')}</p>}
          {Object.entries(data.named).map(([part, named]) => (
            <OpenPage key={part} page={SHARED_SECRET} area={area} place={name} title={part || name} named={named} hasOwn={false} mayChange={false} at={null} refresh={() => undefined} />
          ))}
          <CertificateLine {...data} />
          {data.certificate === null && <SecretTimes area={area} name={name} times={data} part={null} timeZone={data.timeZone} mayChange={false} at={null} refresh={() => Promise.resolve()} />}
        </section>
      )}
      <Notice>
        {data.from !== 'file' && !(elsewhere && now) && isAdministrator ? <SettingsOff area={area} says="connect.closed.off" /> : <p>{t(data.from === 'file' ? 'connect.closed.file' : elsewhere && now ? elsewhere.words : 'connect.closed')}</p>}
        {elsewhere && (
          <Link to={elsewhere.to} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('connect.whole')}
          </Link>
        )}
        {data.from === 'file' && now && (
          <div className="mt-2">
            <TakeOver area={area} name={name} held={data} {...now} />
          </div>
        )}
      </Notice>
    </div>
  )
}

/** Its test, who has changed what, and who works with it. */
function More({ area, name, about, data, isUnsaved, hasTest, refresh }: { area: AreaOfMe; name: string; about: string; data: Held; isUnsaved: boolean; hasTest: boolean; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const proof = data.kind === 'sql' ? 'database' : data.kind === 'index' && isHere({ feature: 'outside_index' }, area) ? 'index' : null
  return (
    <div className="max-w-4xl space-y-4">
      {!hasTest && <TestCard area={area} name={name} system={about} held={data} isUnsaved={isUnsaved} refresh={refresh} />}
      {data.kind === 'sql' && isHere({ feature: 'questions' }, area) && <InPlainLanguage area={area.id} name={name} />}
      {proof !== null && maySee({ needs: 'proofs.look' }, area.roles) && <OpenPage page={LAST_PROOF} area={area.id} kind={proof} name={name} />}
      <ChangesStrip area={area} name={name} timeZone={data.timeZone} />
      <section className="space-y-2 pt-2">
        <h2 className="text-title">{t('connections.tab.uses')}</h2>
        <OpenPage page={USED_BY} area={area} connection={{ name }} timeZone={data.timeZone} />
      </section>
      {/* an index or a graph belongs to one knowledge base, which only this area has */}
      {data.kind !== 'index' && data.kind !== 'graph' && <CopyTo area={area} name={name} kind={data.kind} />}
    </div>
  )
}

/** The page on which somebody sees what the tables mean, and asks. */
function InPlainLanguage({ area, name }: { area: string; name: string }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
      <div className="min-w-0 flex-1 basis-64">
        <h2 id={id} className="text-title">{t('connect.asking')}</h2>
        <p className="text-label text-secondary">{t('connect.asking.what')}</p>
      </div>
      <LinkButton to={questionsPath(area, name)}>{t('connect.asking.open')}</LinkButton>
    </section>
  )
}

/** Which agents and workflows can no longer work, before somebody removes it. */
function Losing({ area, name, kind }: { area: string; name: string; kind: string | undefined }) {
  const { t, language } = useTexts()
  const known = useAnswer('connections.uses', { params: { area, connection: name } })
  const titles = (known.data?.packages ?? []).filter(({ isActive }) => isActive).map(({ title }) => visible(title))
  const bases = (known.data?.bases ?? []).map(({ title }) => visible(title))
  const schedules = (known.data?.schedules ?? []).map(({ title }) => visible(title))
  const index = known.data?.index
  return (
    <KnownPart known={known} isSecond>
      {index && <p className="mb-2 text-label font-medium wrap-anywhere">{t('connect.remove.index', { base: visible(index.title) })}</p>}
      <p className="text-label wrap-anywhere">
        {titles.length === 0 ? !index && t('connect.remove.unused') : t('connect.remove.used', { packages: new Intl.ListFormat(language).format(titles), count: titles.length })} {t('connect.remove.secret')}
      </p>
      {bases.length > 0 && <p className="mt-2 text-label wrap-anywhere">{t(kind === 'document_system' ? 'connect.remove.documents' : 'connect.remove.bases', { bases: new Intl.ListFormat(language).format(bases), count: bases.length })}</p>}
      {schedules.length > 0 && <p className="mt-2 text-label wrap-anywhere">{t('connect.remove.schedules', { schedules: new Intl.ListFormat(language).format(schedules), count: schedules.length })}</p>}
    </KnownPart>
  )
}
