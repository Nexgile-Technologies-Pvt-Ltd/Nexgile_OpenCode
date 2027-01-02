/**
 * What Studio gets to know of the use of this area's agents (SEE-4, docs/agents/all-runtimes.md). Nothing beyond the few sums that every Runtime tells leaves the
 * network before an administrator has said so here, with a reason; more than before needs a second one.
 */
import { useId, useState } from 'react'
import { isWithoutSettings, NoSettingsHere } from '../../new-parts/NoSettingsHere.tsx'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { Rules, useSending, waitsId } from '../../settings/pages/SettingButtons.tsx'
import { useSettings } from '../../settings/pages/state.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'

/** From nothing to everything. */
const CHOICES = ['no', 'numbers', 'people'] as const
type Choice = (typeof CHOICES)[number]
const NAME = 'tellsUse'
/** The second administrator agrees on another page, and this one hears of it by itself, like the rest of the page. */
const EVERY_MS = 10_000
const choiceOf = (value: unknown): Choice => CHOICES.find((one) => one === value) ?? 'no'

export interface TellsUseProps {
  area: AreaOfMe
  me: { id: string }
}

export function TellsUse({ area, me }: TellsUseProps) {
  // an area without the reports has nothing to tell
  if (!area.features?.includes('usage')) return null
  // and one without the settings pages changes it in the file
  if (isWithoutSettings(area)) return <WithoutSettings area={area} />
  return area.features.includes('settings') && maySee({ needs: 'settings.list' }, area.roles) ? <WithSettings area={area} me={me} /> : null
}

function WithoutSettings({ area }: Pick<TellsUseProps, 'area'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('studio.use')}
      </h2>
      <NoSettingsHere area={area} />
    </section>
  )
}

function WithSettings({ area, me }: TellsUseProps) {
  const { t } = useTexts()
  const id = useId()
  const { known, settings, proposals, mayChange, shared } = useSettings(area, me, () => {}, { every: EVERY_MS })
  const setting = settings.find(({ name }) => name === NAME)
  const waits = proposals.some(({ name }) => name === NAME)
  // an older Runtime does not know it
  if (known.data && !setting) return null
  const now = choiceOf(setting?.value ?? setting?.file)
  return (
    <section aria-labelledby={id} data-tells-use={setting && now}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('studio.use')}
      </h2>
      <div className="space-y-3 rounded-lg border bg-paper px-4 py-4">
        <KnownPart known={known} isSecond>
          {setting && (
            <>
              <p className="font-medium">{t(`studio.use.${now}`)}</p>
              <p className="max-w-prose text-label text-secondary">{t(`studio.use.${now}.more`)}</p>
              <p className="text-label">{t('studio.use.here', { area: visible(area.name) })}</p>
              {waits && (
                <p id={waitsId(NAME)} className="text-label">
                  {t('changes.waits')}{' '}
                  <Link to={areaPath(area.id, 'changes')} className="underline underline-offset-2">
                    {t('studio.use.toChanges')}
                  </Link>
                </p>
              )}
              {setting.file !== null && setting.may === 'stricter' && <p className="text-label text-secondary">{t('studio.use.file', { most: t(`studio.use.${choiceOf(setting.file)}`) })}</p>}
              {mayChange && (setting.may === 'free' || setting.may === 'stricter') && <Change {...shared} setting={setting} now={now} />}
            </>
          )}
        </KnownPart>
      </div>
    </section>
  )
}

function Change({ now, ...props }: Parameters<typeof useSending>[0] & { now: Choice }) {
  const { area, setting, at, refresh } = props
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const sending = useSending(props)
  const [chosen, setChosen] = useState<Choice>(now)
  const [isMissing, setMissing] = useState(false)
  // the settings file says the most that a page can allow
  const most = setting.may === 'stricter' && setting.file !== null ? CHOICES.indexOf(choiceOf(setting.file)) : CHOICES.length - 1
  return (
    <ReasonDialog
      label={t('changes.change')}
      named={t('studio.use.change')}
      title={t('studio.use.title')}
      confirm={t('changes.change.now')}
      offBecause={sending.offBecause}
      confirmLook="main"
      reasonLabel={t('changes.reason')}
      isForm
      onOpen={() => {
        setChosen(now)
        setMissing(false)
        sending.open()
      }}
      isReady={() => {
        setMissing(chosen === now)
        return chosen !== now
      }}
      send={(reason) => sending.send((replaces) => client('settings.set', { params: { area, name: NAME }, body: { value: chosen, replaces, reason, ...sending.knows() } }))}
      failed={sending.failed}
      refresh={refresh}
      at={at}
      hasArrived={sending.hasArrived}
      said={sending.said}
      onDone={refresh}
    >
      <fieldset aria-describedby={isMissing ? `${id}-same` : undefined}>
        <legend className="sr-only">{t('studio.use')}</legend>
        {CHOICES.slice(0, most + 1).map((one) => (
          <label key={one} className="flex items-start gap-2.5 py-1.5 pointer-coarse:min-h-11 pointer-coarse:py-2.5">
            <input type="radio" name={`${id}-tells`} className="mt-0.5 size-4 shrink-0" checked={chosen === one} onChange={() => (setChosen(one), setMissing(false))} />
            <span className="min-w-0">
              {t(`studio.use.${one}`)}
              <span className="block text-label text-secondary">{t(`studio.use.${one}.more`)}</span>
            </span>
          </label>
        ))}
        {isMissing && (
          <p id={`${id}-same`} role="alert" className="text-label font-medium text-destructive">
            {t('studio.use.same')}
          </p>
        )}
      </fieldset>
      <Rules setting={setting} />
    </ReasonDialog>
  )
}
