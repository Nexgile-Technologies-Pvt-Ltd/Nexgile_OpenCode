/**
 * The home folder of a person whose workspace runs in the cloud (CLI-9). In the desktop app one button looks on this computer; in the web app they pick or drop
 * the folders of their tools, or a file of the terminal program. `picked-files.ts` reads them in the page and takes the keys out.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { SetupHome } from '@nexgile/shared/setup-import/types'
import { SettingsCard } from '@/components/settings'
import { Button } from '@/components/ui/button'
import { useHostCapabilities } from '@/host'
import { cn } from '@/lib/utils'
import { errorText } from './use-bring-setup'

const W = 'settings.bringSetup.home'

export function HomeFolderCard({ repository, home, isBusy, onHome }: { repository: string | undefined; home: SetupHome | null; isBusy: boolean; onHome: (home: SetupHome | null) => Promise<void> }) {
  const { t } = useTranslation()
  const hasComputer = useHostCapabilities().isMethodAvailable('collectHomeSetup')
  const [isReading, setReading] = React.useState(false)
  const [problem, setProblem] = React.useState<string | null>(null)
  const [isOver, setOver] = React.useState(false)
  const folder = React.useRef<HTMLInputElement>(null)
  const file = React.useRef<HTMLInputElement>(null)

  const read = async (work: () => Promise<SetupHome | null>) => {
    setReading(true)
    setProblem(null)
    try {
      const found = await work()
      if (found && !found.files.length) setProblem(t(`${W}.none`))
      else if (found) await onHome(found)
    } catch (failure) {
      setProblem(failure instanceof Error && failure.name === 'TooManyFilesError' ? t(`${W}.tooMany`) : t(`${W}.failed`, { reason: errorText(failure) }))
    } finally {
      setReading(false)
    }
  }
  const there = repository ? { name: repository } : {}
  /** Folders of several tools can be picked one after the other */
  const joined = (next: SetupHome): SetupHome => ({ ...next, files: [...new Map([...(home?.files ?? []), ...next.files].map(entry => [entry.path, entry])).values()] })
  const readField = (field: HTMLInputElement) => {
    const list = Array.from(field.files ?? [])
    // The same folder can be picked again after a mistake
    field.value = ''
    if (list.length) void read(async () => { const { filesOfField, homeOfFiles } = await import('./picked-files'); const next = await homeOfFiles(filesOfField(list), there); return next.files.length ? joined(next) : next })
  }
  const readDrop = (event: React.DragEvent) => {
    event.preventDefault()
    setOver(false)
    // The browser forgets the list when this event is over
    const entries = Array.from(event.dataTransfer.items).filter(item => item.kind === 'file').map(item => item.webkitGetAsEntry())
    if (entries.length) void read(async () => { const { filesOfDrop, homeOfFiles } = await import('./picked-files'); const next = await homeOfFiles(await filesOfDrop(entries), there); return next.files.length ? joined(next) : next })
  }
  const readSent = (field: HTMLInputElement) => {
    const [sent] = Array.from(field.files ?? [])
    field.value = ''
    if (!sent) return
    void read(async () => {
      const { homeOfSentFile } = await import('./picked-files')
      const found = await homeOfSentFile(sent)
      if (!found) setProblem(t(`${W}.noSetup`))
      return found
    })
  }

  return (
    <SettingsCard>
      <div
        className={cn('space-y-3 px-4 py-3.5', isOver && 'bg-accent-tint')}
        data-testid="setup-home"
        {...(hasComputer ? {} : { onDragOver: (event: React.DragEvent) => { event.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false), onDrop: readDrop })}
      >
        <div>
          <h3 className="text-label font-semibold">{t(`${W}.title`)}</h3>
          <p className="mt-1 text-label leading-5 text-secondary">{t(hasComputer ? `${W}.desktop` : `${W}.text`)}</p>
        </div>
        {home && (
          <p className="flex flex-wrap items-center gap-2 text-label" role="status">
            {t(`${W}.sent`, { count: home.files.length })}
            <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => void onHome(null)}>{t(`${W}.remove`)}</Button>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {hasComputer
            ? <Button size="sm" variant="secondary" disabled={isBusy || isReading} onClick={() => void read(() => window.electronAPI.collectHomeSetup(repository))}>{isReading ? t(`${W}.reading`) : t(`${W}.lookHere`)}</Button>
            : <>
              <input ref={folder} type="file" className="hidden" multiple tabIndex={-1} aria-hidden data-testid="setup-home-folder" {...{ webkitdirectory: '' }} onChange={event => readField(event.target)} />
              <input ref={file} type="file" className="hidden" accept=".json,application/json" tabIndex={-1} aria-hidden data-testid="setup-home-file" onChange={event => readSent(event.target)} />
              <Button size="sm" variant="secondary" disabled={isBusy || isReading} onClick={() => folder.current?.click()}>{isReading ? t(`${W}.reading`) : t(`${W}.choose`)}</Button>
              <Button size="sm" variant="secondary" disabled={isBusy || isReading} onClick={() => file.current?.click()}>{t(`${W}.file`)}</Button>
            </>}
        </div>
        {!hasComputer && <p className="text-label-sm text-secondary">{t(`${W}.fileHint`)}</p>}
        {problem && <p role="alert" className="text-label text-destructive [overflow-wrap:anywhere]">{problem}</p>}
      </div>
    </SettingsCard>
  )
}
