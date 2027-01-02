/**
 * What stands behind a part or a feature on the map (DGN-4), each kind as a list whose rows open what they name: the features, the open flags, the open
 * work, the tests with what they said last, the lines of code and the designs. The page of a box and that of a feature show the same lists.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Boxes, FileText, FlaskConical, SquareDashed } from 'lucide-react'
import type { MapAbout, MapCode, MapFeature, MapTest } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SkeletonRows, ShellLink, SpecsProblemNotice } from '../components/parts'
import { KIND_ICONS as CONNECTION_ICONS } from '../connections/kind-icons'
import { KindChip } from '../components/KindChip'
import { designDocPath, featurePath, testCasePath, threadHref, workItemPath } from '../paths'
import type { MapFeatureIndex } from './map-features'
import { openWords } from './map-feature-words'
import { workWords } from './map-states'
import { documentHref } from './MapTree'
import type { ReadAbout } from './useMapFeatures'

export interface At {
  orgSlug: string
  projectKey: string
}
const Nothing = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground" data-box-nothing="">{children}</p>
const RESULTS: Readonly<Record<NonNullable<MapTest['result']>, string>> = { pass: 'specs.tests.result.pass', fail: 'specs.tests.result.fail', blocked: 'specs.tests.result.blocked' }

/** Waits for the answer, or says why there is none. */
export function WithAbout({ read, children }: { read: ReadAbout; children(about: MapAbout): ReactNode }) {
  const { t } = useTranslation()
  if (read.about) return children(read.about)
  if (read.problem?.gone) return <Nothing>{t('specs.designMap.box.gone')}</Nothing>
  return read.problem ? <SpecsProblemNotice problem={read.problem} onRetry={() => void read.reload()} retrying={read.isReading} /> : <SkeletonRows rows={4} label={t('specs.project.loading')} />
}

function Row({ href, isOutside = false, icon, over, children, data }: { href: string | null; isOutside?: boolean; icon: ReactNode; over?: ReactNode; children: ReactNode; data: Record<string, string | undefined> }) {
  const inside = (
    <>
      {icon}
      <span className="flex min-w-0 flex-col">
        {over && <span className="connections-row-line">{over}</span>}
        <span className="wrap-anywhere" dir="auto">{children}</span>
      </span>
    </>
  )
  if (href === null) return <li><span className="connections-row" {...data}>{inside}</span></li>
  return <li>{isOutside ? <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="connections-row" {...data}>{inside}</a> : <ShellLink href={href} className="connections-row" {...data}>{inside}</ShellLink>}</li>
}

function Rows({ count, shown, nothing, id, children }: { count: number; shown: number; nothing: string; id: string; children: ReactNode }) {
  const { t } = useTranslation()
  if (count === 0) return <Nothing>{t(nothing)}</Nothing>
  return (
    <ul className="flex flex-col gap-1.5" data-about-list={id} data-about-count={count}>
      {children}
      {count > shown && <li className="text-muted-foreground" data-about-more="">{t('specs.designMap.work.more', { count: count - shown, number: formatNumber(count - shown) })}</li>}
    </ul>
  )
}
const icon = 'mt-0.5 size-4 shrink-0'
const titleOf = (index: MapFeatureIndex, id: string): string | null => index.byId.get(id)?.title ?? null

/** Those that live on a part, with what is open of each. A press looks at the feature on the map. */
export function AboutFeatures({ features, onLook }: { features: readonly MapFeature[]; onLook(feature: string): void }) {
  const { t } = useTranslation()
  return (
    <Rows count={features.length} shown={features.length} nothing="specs.designMap.features.noneHere" id="features">
      {features.map((f) => (
        <li key={f.id}>
          <button type="button" className="connections-row" onClick={() => onLook(f.id)} data-about-feature={f.id}>
            <Boxes aria-hidden="true" className={icon} />
            <span className="flex min-w-0 flex-col">
              <span className="connections-row-line">{openWords(t, f)}</span>
              <span className="wrap-anywhere" dir="auto">{f.title}</span>
            </span>
          </button>
        </li>
      ))}
    </Rows>
  )
}

/** The open comments that say what is wrong, each opened in the text that it is about. */
export function AboutFlags({ about, index, at }: { about: MapAbout; index: MapFeatureIndex; at: At }) {
  const { flags } = about
  return (
    <Rows count={flags.count} shown={flags.items.length} nothing="specs.designMap.features.noFlags" id="flags">
      {flags.items.map((flag) => {
        const feature = index.byId.get(flag.documentId)
        return (
          <Row key={flag.threadId} href={feature ? threadHref(featurePath(at.orgSlug, at.projectKey, feature.name), flag.threadId) : null} icon={<KindChip kind={flag.kind} />} over={feature && <bdi>{feature.title}</bdi>} data={{ 'data-about-flag': flag.threadId }}>
            {flag.words}
          </Row>
        )
      })}
    </Rows>
  )
}

export function AboutWork({ about, at }: { about: MapAbout; at: At }) {
  const { t } = useTranslation()
  const { work } = about
  return (
    <Rows count={work.count} shown={work.items.length} nothing="specs.designMap.features.noWork" id="work">
      {work.items.map((w) => <Row key={w.id} href={workItemPath(at.orgSlug, at.projectKey, w.key)} icon={<CONNECTION_ICONS.work_item aria-hidden="true" className={icon} />} over={`${w.key}, ${workWords(t, w)}`} data={{ 'data-about-work': w.key }}>{w.title}</Row>)}
    </Rows>
  )
}

export function AboutTests({ about, at }: { about: MapAbout; at: At }) {
  const { t } = useTranslation()
  const { tests } = about
  if (!tests) return <Nothing>{t('specs.designMap.features.testsNotForYou')}</Nothing>
  return (
    <Rows count={tests.count} shown={tests.items.length} nothing="specs.designMap.features.noTests" id="tests">
      {tests.items.map((test) => (
        <Row key={test.id} href={testCasePath(at.orgSlug, at.projectKey, test.number)} icon={<FlaskConical aria-hidden="true" className={icon} />} data={{ 'data-about-test': `TC-${test.number}` }}
          over={<>{`TC-${test.number}, `}<span className="map-row-state" data-state={test.result === 'pass' ? 'matches' : test.result === null ? undefined : 'differs'}>{t(test.result === null ? 'specs.tests.result.untested' : RESULTS[test.result])}</span>{test.at && `, ${formatDate(test.at)}`}</>}>
          {test.title}
        </Row>
      ))}
    </Rows>
  )
}

const linesOf = (t: (key: string, values: Record<string, unknown>) => string, { lineFrom, lineTo }: MapCode): string | null =>
  lineFrom === null ? null : lineTo === null || lineTo === lineFrom ? t('specs.designMap.features.line', { line: lineFrom }) : t('specs.designMap.features.lines', { from: lineFrom, to: lineTo })

/** The lines that the features name, by file, where they are now. */
export function AboutCode({ about, index, isOfOne = false }: { about: MapAbout; index: MapFeatureIndex; /** Of one feature: its name would stand at every line. */ isOfOne?: boolean }) {
  const { t } = useTranslation()
  const { code } = about
  if (code.count === 0) return <Nothing>{t('specs.designMap.features.noCode')}</Nothing>
  const files = [...Map.groupBy(code.items, (c) => `${c.repository ?? ''}\n${c.path}`).values()]
  return (
    <ul className="flex flex-col gap-3" data-about-list="code" data-about-count={code.count}>
      {files.map((places) => {
        const [{ repository, path }] = places as [MapCode, ...MapCode[]]
        return (
          <li key={`${repository} ${path}`} className="flex min-w-0 flex-col gap-1" data-about-file={path}>
            <code dir="ltr" className="font-mono wrap-anywhere">{path}</code>
            {repository && <span className="text-muted-foreground wrap-anywhere">{repository}</span>}
            <ul className="flex min-w-0 flex-col gap-1.5">
              {places.map((place) => {
                const lines = linesOf(t, place) ?? t('specs.designMap.features.wholeFile')
                const names = isOfOne ? [] : place.features.flatMap((id) => titleOf(index, id) ?? [])
                return (
                  <li key={`${place.lineFrom} ${place.lineTo}`} className="wrap-anywhere">
                    {place.url ? <a href={place.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 pointer-coarse:inline-block pointer-coarse:py-3" data-about-lines={place.lineFrom ?? ''}>{lines}</a> : <span data-about-lines={place.lineFrom ?? ''}>{lines}</span>}
                    {names.length > 0 && <span className="text-muted-foreground"> <bdi>{names.slice(0, 3).join(', ')}</bdi>{names.length > 3 && ` ${t('specs.designMap.work.more', { count: names.length - 3 })}`}</span>}
                  </li>
                )
              })}
            </ul>
          </li>
        )
      })}
      {code.count > code.items.length && <li className="text-muted-foreground" data-about-more="">{t('specs.designMap.work.more', { count: code.count - code.items.length })}</li>}
    </ul>
  )
}

export function AboutDesigns({ about, at, place = null }: { about: MapAbout; at: At; /** DGN-5: where the design of the feature will be, while nobody wrote it. */ place?: { name: string; title: string } | null }) {
  const { t } = useTranslation()
  const count = about.designs.length + (place ? 1 : 0)
  return (
    <Rows count={count} shown={count} nothing="specs.designMap.features.noDesign" id="design">
      {place && <Row href={designDocPath(at.orgSlug, at.projectKey, place.name)} icon={<SquareDashed aria-hidden="true" className={icon} />} over={t('specs.frame.state.notWritten')} data={{ 'data-about-design-place': place.name }}>{place.title}</Row>}
      {about.designs.map((doc) => <Row key={doc.id} href={documentHref(at, doc)} icon={<FileText aria-hidden="true" className={icon} />} data={{ 'data-about-design': doc.id }}>{doc.title}</Row>)}
    </Rows>
  )
}
