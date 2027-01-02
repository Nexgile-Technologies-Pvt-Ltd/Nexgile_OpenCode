/**
 * The lists of controls a frozen release recorded (SCP-7): how many controls were in each state in that moment, and each
 * list as a Word document or as CSV for an auditor. The files name the release and the time it was frozen, and are the
 * same whenever they are made again.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONTROL_EXPORT_FORMATS, CONTROL_STATES, type Release, type ReleaseControlList } from '@nexgile/platform-client'
import { Download } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { SpecsProblemNotice } from '../components/parts'
import { CONTROL_STATE_KEYS, totalOf } from '../controls/model'
import { fileNameOf } from '../file-name'
import { useOneAction } from '../hooks/useOneAction'
import { spreadsheetQuery } from '../spreadsheet'
import { releaseProblem } from './model'
import { type ReleasesClient } from './parts'

type Format = (typeof CONTROL_EXPORT_FORMATS)[number]
const FORMAT_KEYS: Readonly<Record<Format, string>> = { docx: 'specs.releases.controls.word', csv: 'specs.releases.controls.csv' }

export function ReleaseControls({ orgId, release, lists, client, save = saveBlobAs }: { orgId: string; release: Pick<Release, 'id'>; lists: readonly ReleaseControlList[]; client: ReleasesClient; save?(blob: Blob, fileName: string): void }) {
  const { t } = useTranslation()
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label={t('specs.releases.view.controls')} data-release-controls={lists.length}>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.releases.controls.intro')}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-raised">
        {lists.map((list) => <OneList key={list.listId} orgId={orgId} releaseId={release.id} list={list} client={client} save={save} />)}
      </ul>
    </section>
  )
}

function OneList({ orgId, releaseId, list, client, save }: { orgId: string; releaseId: string; list: ReleaseControlList; client: ReleasesClient; save(blob: Blob, fileName: string): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(releaseProblem)
  const [making, setMaking] = useState<Format | null>(null)
  const [said, setSaid] = useState('')
  const download = (format: Format) => {
    setMaking(format)
    setSaid('')
    void run(async () => {
      const res = await client.download('specs.releases.exportControls', { params: { orgId, releaseId, listId: list.listId }, query: { format, ...spreadsheetQuery() } })
      const name = fileNameOf(res.headers.get('content-disposition'), `controls.${format}`)
      save(await res.blob(), name)
      setSaid(t('specs.demands.export.saved', { name }))
    })
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-4 text-label-sm sm:px-5" data-release-control-list={list.listId}>
      <h2 className="text-label font-semibold wrap-anywhere"><span dir="auto">{list.name}</span>{list.edition > 1 && <span className="font-normal text-foreground/70"> {t('specs.demands.list.edition', { edition: list.edition })}</span>}</h2>
      <p>{t('specs.controls.org.controls', { count: totalOf(list.counts) })}: {CONTROL_STATES.filter((s) => list.counts[s] > 0).map((s) => `${t(CONTROL_STATE_KEYS[s])} ${list.counts[s]}`).join(', ')}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        {CONTROL_EXPORT_FORMATS.map((format) => (
          <SecondaryButton key={format} className="gap-1.5" disabled={busy} aria-busy={busy && making === format} onClick={() => download(format)} aria-label={`${t(FORMAT_KEYS[format])}: ${list.name}`} data-release-controls-export={format}>
            <Download aria-hidden="true" className="size-4 shrink-0" />
            {t(busy && making === format ? 'specs.releases.download.busy' : FORMAT_KEYS[format])}
          </SecondaryButton>
        ))}
      </div>
      <p role="status" data-press-result="" className={said ? 'wrap-anywhere' : 'sr-only'} data-release-controls-said="">{said}</p>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}
