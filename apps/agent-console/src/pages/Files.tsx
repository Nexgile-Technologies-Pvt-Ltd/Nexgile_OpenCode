/**
 * `areas/<area>/files`: every file that came into the area or was written in it, for how long it stays and how much room all of them take. An operator
 * deletes some with a reason, and keeps a case for a legal case (docs/agents/files.md#all-files-of-an-area).
 */
import type { ReactNode } from 'react'
import { addressOf } from '../api/client.ts'
import { FileList } from '../area-files/pages/FileList.tsx'
import { Holds } from '../area-files/pages/Holds.tsx'
import { HowLarge } from '../area-files/pages/HowLarge.tsx'
import { HowLong } from '../area-files/pages/HowLong.tsx'
import { KindsAndSizes } from '../area-files/pages/KindsAndSizes.tsx'
import { LinkPlaces } from '../area-files/pages/LinkPlaces.tsx'
import { Passwords } from '../area-files/pages/Passwords.tsx'
import { SpaceNotice } from '../area-files/pages/Room.tsx'
import { lookedIn, type Looked, queryOf, type Space } from '../area-files/look.ts'
import { NoSettingsHere } from '../new-parts/NoSettingsHere.tsx'
import { areaPath } from '../state/address.ts'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Button, ButtonLink } from '../ui/Button.tsx'
import { Icon } from '../ui/Icon.tsx'
import { Link } from '../ui/Link.tsx'
import { MayCome, Page } from '../ui/Page.tsx'
import { separatorFor } from '../ui/spreadsheet.ts'
import { type AreaOfMe, type ConsolePageProps, maySee } from './index.ts'

const ON_A_PAGE = 50

export function Files({ area, me }: ConsolePageProps) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const looked = lookedIn(address.query())
  // who sets for how long files stay need not see which ones there are
  const seesList = maySee({ needs: 'files.list' }, area.roles)
  const space = useAnswer('files.space', { params: { area: area.id }, query: seesList ? queryOf(looked) : {} })
  const count = space.data?.found?.files ?? space.data?.files ?? 0
  const settings = (refresh: () => void) => (
    <div className="flex h-full flex-col gap-4">
      <NoSettingsHere area={area} />
      <HowLarge area={area} me={me} known={space} refresh={refresh} />
      <LinkPlaces area={area} me={me} known={space} refresh={refresh} />
      <Passwords area={area} me={me} known={space} refresh={refresh} />
      <HowLong area={area} me={me} known={space} refresh={refresh} />
      <KindsAndSizes known={space} />
    </div>
  )
  return (
    <Page
      title={t('areaFiles.title')}
      actions={
        seesList ? (
          count > 0 ? (
            <ButtonLink href={address.base + addressOf('files.list', { area: area.id }, { ...queryOf(looked), format: 'csv', language, separator: separatorFor(language) })} download>
              <Icon name="download" />
              {t('areaFiles.csv')}
            </ButtonLink>
          ) : (
            <Button disabled>
              <Icon name="download" />
              {t('areaFiles.csv')}
            </Button>
          )
        ) : undefined
      }
    >
      <p className="-mt-2 mb-5 max-w-4xl text-secondary sm:-mt-5">{t('areaFiles.about')}</p>
      {address.leadsTo(areaPath(area.id, 'page-reading')) !== null && (
        <p className="-mt-3 mb-5 text-label">
          <Link to={areaPath(area.id, 'page-reading')} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('areaFiles.reading')}
          </Link>
        </p>
      )}
      {space.data ? <SpaceNotice space={space.data} /> : <MayCome known={space} />}
      {seesList ? (
        <FilesAndHolds area={area} looked={looked} space={space} beside={settings} />
      ) : (
        <div className="max-w-2xl space-y-4">
          <p className="text-label text-secondary">{t('areaFiles.listFor')}</p>
          {settings(() => void space.refresh())}
        </div>
      )}
    </Page>
  )
}

/** What changes a file changes the holds too, and the other way around. Another time changes until when each file stays. */
function FilesAndHolds({ area, looked, space, beside }: { area: AreaOfMe; looked: Looked; space: Shown<Space>; beside(refresh: () => void): ReactNode }) {
  const { address } = useConsole()
  const before = address.query().get('before') ?? ''
  const files = useAnswer('files.list', { params: { area: area.id }, query: { ...queryOf(looked), limit: ON_A_PAGE, ...(before !== '' && { before }) } })
  const holds = useAnswer('holds.list', { params: { area: area.id } })
  const refresh = (): void => void Promise.all([files.refresh(), space.refresh(), holds.refresh()])
  return (
    <>
      <FileList area={area} looked={looked} before={before} known={files} space={space} refresh={refresh} beside={beside(refresh)} />
      <Holds area={area} known={holds} refresh={refresh} />
      {/* the list of files says it itself */}
      {files.data?.files.length === 0 && (holds.data?.holds.length ?? 0) > 0 && <AreaClock timeZone={holds.data?.timeZone} />}
    </>
  )
}
