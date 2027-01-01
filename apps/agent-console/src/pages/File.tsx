/**
 * `areas/<area>/file/<file>/<page>`: one scan or photo on a page of its own, with everything that was found beside its picture (docs/agents/files.md). Whoever
 * may open the file sees it: an operator, an auditor, and whoever is asked about it. Of a scan in a knowledge base: whoever may read the document.
 */
import { type Answer } from '../api/client.ts'
import { askAgainIn } from '../files/found.ts'
import { LevelSwitch } from '../files/LevelSwitch.tsx'
import { PageViewer } from '../files/PageViewer.tsx'
import { WellCard } from '../files/reader/WellCard.tsx'
import { MOST_WAITED_MS } from '../files/waits.ts'
import { documentPath } from '../knowledge/address.ts'
import { nameOfRun } from '../runs/name.ts'
import { NoSuchPage } from '../shell/NoSuchPage.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'

export function OneFile({ area, rest: [id, page = '1', ...more] }: ConsolePageProps) {
  if (id === undefined || more.length > 0 || !/^[1-9]\d{0,5}$/.test(page)) return <NoSuchPage />
  return <FileAlone key={id} area={area.id} id={id} page={Number(page)} />
}

function FileAlone({ area, id, page }: { area: string; id: string; page: number }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const known = useAnswer('files.get', { params: { area, file: id } })
  const file = known.data
  const mayLook = file !== undefined && file.state === 'ready' && file.hasPictures && !file.isShut
  const pages = useAnswer('files.pages', { params: { area, file: id } }, { timeoutMs: MOST_WAITED_MS, waits: !mayLook, every: (last) => askAgainIn(stateNow(last)) })
  const goTo = (to: number): void => address.go(areaPath(area, 'file', id, String(to)))
  const refresh = async (): Promise<void> => void (await known.refresh())
  const reading = pages.data?.reading ?? null
  return (
    <Page title={file ? visible(file.name) : t('areaFiles.title')} known={known} above={file?.run ? <BackToRun area={area} run={file.run} file={id} page={page} /> : file?.base ? <BackToDocument area={area} base={file.base} /> : known.error === null && <NoWay />} actions={reading && <LevelSwitch area={area} file={id} known={pages} reading={reading} onDone={refresh} />}>
      {file && (mayLook ? <PageViewer isAlone area={area} file={file} values={[]} title="" page={page} goTo={goTo} onCorrected={refresh} beside={reading && <WellCard area={area} reading={reading} />} /> : <Notice>{t(file.isShut ? 'files.shut' : file.hasPassword ? 'files.password' : 'paper.case.noPages')}</Notice>)}
    </Page>
  )
}

/** While pages are on their way, the numbers at the head of the page change with them. */
const stateNow = (pages: Answer<'files.pages'> | undefined) => pages?.pages.find(({ found }) => found?.state === 'open' || found?.state === 'reading')?.found?.state

const WAY_BACK = 'inline-flex min-h-8 max-w-full items-center gap-1 underline underline-offset-2 pointer-coarse:min-h-11'
/** Its place, also for a file that belongs to nothing: so the heading and the ways to the other pages of the file do not move away when that is known. */
const NoWay = () => <p aria-hidden className="mb-3 text-label"><span className={WAY_BACK} /></p>

/** The document of a knowledge base that is made of this file. */
function BackToDocument({ area, base: { id, title, document } }: { area: string; base: NonNullable<Answer<'files.get'>['base']> }) {
  return (
    <p className="mb-3 text-label">
      <Link to={documentPath(area, id, { name: document.name, version: document.isNow ? null : document.version })} className={WAY_BACK}>
        <span aria-hidden>←</span>
        <span className="min-w-0 wrap-anywhere">
          {visible(document.title)} · {visible(title)}
        </span>
      </Link>
    </p>
  )
}

/** Whoever is only asked about the file does not see the run. */
function BackToRun({ area, run: id, file, page }: { area: string; run: string; file: string; page: number }) {
  const { t } = useTexts()
  const { data: run, error } = useAnswer('runs.get', { params: { area, run: id } })
  if (!run) return <NoWay />
  return (
    <p className="mb-3 text-label">
      <Link to={areaPath(area, 'runs', id, 'files', file, String(page))} className={WAY_BACK}>
        <span aria-hidden>←</span>
        {visible(nameOfRun(run))} · {t('areaFiles.title')}
      </Link>
    </p>
  )
}
