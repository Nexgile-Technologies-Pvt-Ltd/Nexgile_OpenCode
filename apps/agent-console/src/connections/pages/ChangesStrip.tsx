/** The newest change of a connection in one line, and all of them for whoever wants to see them: who added it, changed it, gave it a secret or took it over. */
import { useId } from 'react'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { changeWords, History } from '../../systems/pages/History.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'

const newestOf = (area: string, name: string) => ({ params: { area, connection: name }, query: {} })

/** What the page knows of a connection. When it asks again, because somebody has done something, it hears who changed what, too. */
export function useWithChanges<Known extends { refresh(): Promise<void> }>(area: string, name: string, known: Known): Known {
  const { answers } = useConsole()
  return { ...known, refresh: async () => void (await Promise.all([known.refresh(), answers.ask('connections.changes', newestOf(area, name))])) }
}

export function ChangesStrip({ area, name, timeZone }: { area: AreaOfMe; name: string; timeZone: string }) {
  const { t, language } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useOpened('all changes', false)
  const known = useAnswer('connections.changes', newestOf(area.id, name))
  const newest = known.data?.changes[0]
  // the values of before and after stand on the page with all changes of the area
  const maySeeValues = maySee({ needs: 'settings.changes' }, area.roles) && (area.features?.includes('settings') ?? false)
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-lg border bg-sunken p-4 text-label">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
          <h2 id={id} className="inline font-semibold">
            {t('connect.changes')}
          </h2>{' '}
          <KnownPart known={known} isSecond>
            <span className="text-secondary">{newest ? `${momentIn(language, Date.parse(newest.at), timeZone)}: ${changeWords(t, newest)}` : t('connections.history.none')}</span>
          </KnownPart>
        </div>
        {newest && (
          <Button aria-expanded={isOpen} aria-controls={`${id}-all`} onClick={() => setOpen(!isOpen)}>
            {t('connect.changes.all')}
          </Button>
        )}
      </div>
      <div id={`${id}-all`} hidden={!isOpen} className="space-y-3">
        {isOpen && <History area={area.id} connection={name} timeZone={timeZone} />}
        {isOpen && maySeeValues && (
          <Link to={`${areaPath(area.id, 'changes')}?${new URLSearchParams({ name: `connections.${name}` })}`} className="inline-flex min-h-8 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('connect.changes.values')}
          </Link>
        )}
      </div>
    </section>
  )
}
