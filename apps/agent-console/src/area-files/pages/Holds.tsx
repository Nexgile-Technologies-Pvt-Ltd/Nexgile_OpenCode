/** What has to stay for a legal case, the newest first: whose hold it is, why, and the way to end it. */
import { useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import type { Hold } from '../look.ts'
import { Refused } from './Refused.tsx'

/** Before somebody asks for the others. */
const FIRST = 10

export function Holds({ area, known, refresh }: { area: AreaOfMe; known: Shown<Answer<'holds.list'>>; refresh(): void }) {
  const { t } = useTexts()
  const id = useId()
  const [isAll, setAll] = useState(false)
  const holds = known.data?.holds ?? []
  const shown = isAll ? holds : holds.slice(0, FIRST)
  return (
    <section aria-labelledby={id} className="mt-8 max-w-4xl" data-tour-at="holds">
      <h2 id={id} tabIndex={-1} className="mb-2 text-title">
        {t('areaFiles.holds')}
      </h2>
      <KnownPart known={known} isSecond>
        {holds.length === 0 ? (
          <p className="text-label text-secondary">{t('areaFiles.holds.none')}</p>
        ) : (
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {shown.map((hold) => (
              <OneHold key={hold.id} area={area} hold={hold} timeZone={known.data?.timeZone} at={known.at} refresh={refresh} />
            ))}
          </ul>
        )}
        {holds.length > shown.length && (
          <Button className="mt-3" onClick={() => setAll(true)}>
            {t('areaFiles.holds.all', { count: holds.length })}
          </Button>
        )}
      </KnownPart>
    </section>
  )
}

function OneHold({ area, hold: { id, kind, target, case: key, run, files, reason, by, at: since }, timeZone, at, refresh }: { area: AreaOfMe; hold: Hold; timeZone: string | undefined; at: number | null; refresh(): void }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const label = useId()
  const name = kind === 'memory' ? t('areaFiles.holds.memory') : key === null ? t('areaFiles.case.forgotten') : visible(key)
  const to = kind === 'memory' ? areaPath(area.id, 'memory', target) : run === null ? null : areaPath(area.id, 'runs', run)
  return (
    <li aria-labelledby={label} className="flex flex-wrap items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 basis-64 text-label">
        <p id={label} className="font-semibold wrap-anywhere">
          {to === null ? (
            <bdi>{name}</bdi>
          ) : (
            <Link to={to} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
              <bdi>{name}</bdi>
            </Link>
          )}
        </p>
        <blockquote className="my-1 border-s-2 border-control ps-3 break-words whitespace-pre-line">
          <bdi>{visible(reason)}</bdi>
        </blockquote>
        <p className="text-secondary">
          {[kind === 'case' && t('areaFiles.holds.files', { count: files }), t('areaFiles.holds.by', { who: by.name === null ? t('shell.somebody') : visible(by.name), at: momentIn(language, Date.parse(since), timeZone) })].filter(Boolean).join(' · ')}
        </p>
      </div>
      {maySee({ needs: 'holds.end' }, area.roles) && (
        <ReasonDialog
          label={t('areaFiles.holds.end')}
          named={t('areaFiles.holds.end.of', { name })}
          title={t('areaFiles.holds.end.title', { name })}
          confirm={t('areaFiles.holds.end')}
          confirmLook="main"
          reasonLabel={t('areaFiles.holds.end.reason')}
          send={(why) => client('holds.end', { params: { area: area.id, hold: id }, body: { reason: why } })}
          failed={(failure) => <Refused failure={failure} gone="areaFiles.holds.end.gone" />}
          refresh={refresh}
          at={at}
          said={() => t('areaFiles.holds.end.said')}
          onDone={refresh}
          goesAway
        >
          <p className="text-label">{t(kind === 'memory' ? 'areaFiles.holds.end.memory' : 'areaFiles.holds.end.more')}</p>
        </ReasonDialog>
      )}
    </li>
  )
}
