/**
 * DFT-3: the place of a side in the side sheet (`?sheet=difference-place:<number>/<position>`): the document to read, with the passage
 * marked and in view, or all of the extract of the code with the way to its lines on the Git host. Below stands what the other sides
 * say, because the sheet can cover them.
 */
import { useTranslation } from 'react-i18next'
import type { Difference, DifferencePlace } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { documentPath } from '../agent/chat/answer-changes'
import { PassageText, useDocumentToRead } from '../comments/PassageSheet'
import { SideSheet } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { SPECS_LINK } from '../components/specs-styles'
import { MarkButton } from '../do-not-touch/MarkButton'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { placeHref } from '../paths'
import { codeHost } from '../sources/model'
import { MarkedWords, SIDE_TITLES } from './SideCards'
import { placeWords, sidesOf, type SideView } from './model'
import { useDifference } from './useDifference'

/** `12/3`: the third place of difference 12. */
export function readPlace(id: string): { number: number; position: number } | null {
  const [, number, position] = /^([1-9][0-9]{0,8})\/([1-9])$/.exec(id) ?? []
  return number && position ? { number: Number(number), position: Number(position) } : null
}

interface PlaceSheetProps {
  sheet: SheetRef
  client?: SpecsClient
  org: { orgId: string; slug: string }
  projectKey: string
}

export function DifferencePlaceSheet({ sheet, difference: d, org, projectKey }: PlaceSheetProps & { difference: Difference }) {
  const { t } = useTranslation()
  const at = readPlace(sheet.id)
  const sides = sidesOf(d)
  const side = at?.number === d.number ? sides.find((s) => s.place.position === at.position) : undefined
  const place = side?.place.readable ? side.place : null
  const { is, document } = useDocumentToRead(org.orgId, place?.document?.id ?? null)
  if (!side || !place) return <SideSheet sheet={sheet} title="" is="missing" />
  const path = place.document && documentPath({ documentId: place.document.id, specSlug: place.document.specSlug, kind: place.document.kind as never, name: place.document.name ?? '' }, { orgSlug: org.slug, projectKey })
  const name = place.document ? placeWords(place) : t(place.code!.lineTo > place.code!.lineFrom ? 'specs.differences.sides.lines' : 'specs.differences.sides.line', { path: place.code!.path, from: place.code!.lineFrom, to: place.code!.lineTo })
  return (
    <SideSheet sheet={sheet} title={<span className="wrap-anywhere">{name}</span>} is={is} {...(path ? { openFull: place.anchor ? placeHref(path, place.anchor) : path } : {})}>
      <div className="flex flex-col gap-4 p-5" data-difference-place={place.kind}>
        <OtherSides sides={sides.filter((s) => s !== side && s.place.readable && s.place.says !== null)} />
        {place.code && <Code side={side} code={place.code} />}
        {document && <PassageText document={document} name={name} quote={place.says} anchor={place.anchor} mark="differs" orgId={org.orgId} />}
      </div>
    </SideSheet>
  )
}

/** The same beside a document, where the difference is not read yet. */
export function ReadPlaceSheet({ projectId, client = platform, ...props }: PlaceSheetProps & { projectId: string }) {
  const { sheet, org } = props
  const { difference, problem, isReading, reload } = useDifference(client, org.orgId, projectId, readPlace(sheet.id)?.number ?? null)
  if (difference) return <DifferencePlaceSheet {...props} difference={difference} />
  return <SideSheet sheet={sheet} title="" is={!readPlace(sheet.id) || problem?.gone || problem?.notAllowed ? 'missing' : problem ? { problem, onRetry: () => void reload(), isRetrying: isReading } : 'loading'} />
}

function OtherSides({ sides }: { sides: readonly SideView[] }) {
  const { t } = useTranslation()
  if (sides.length === 0) return null
  return (
    <section aria-label={t('specs.differences.place.others')} className="flex flex-col gap-2 rounded-lg border border-border bg-sunken p-3 text-label-sm" data-difference-others="">
      {sides.map(({ place, marks }) => (
        <div key={place.position} className="flex min-w-0 flex-col gap-0.5">
          <p className="font-medium">{t(SIDE_TITLES[place.kind])}</p>
          <blockquote dir={place.kind === 'code' ? 'ltr' : 'auto'} className={`border-s-2 border-border ps-2 wrap-anywhere text-foreground/80 ${place.kind === 'code' ? 'font-mono whitespace-pre-wrap' : 'whitespace-pre-line'}`}>
            <MarkedWords says={place.says!} marks={marks} />
          </blockquote>
        </div>
      ))}
    </section>
  )
}

function Code({ side: { place, marks }, code }: { side: SideView; code: NonNullable<DifferencePlace['code']> }) {
  const { t } = useTranslation()
  const host = code.url === null ? null : codeHost(code.url)
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm">
      <p className="wrap-anywhere text-foreground/80">{[code.repository, t('specs.sources.code.commit', { commit: code.commit.slice(0, 7) })].filter(Boolean).join(' · ')}</p>
      {place.gone && <p data-difference-gone="">{t('specs.differences.sides.gone')}</p>}
      {!place.gone && code.unread && <p data-difference-unread={code.unread.why}>{t('specs.differences.sides.unread')}</p>}
      {place.says !== null && (
        <pre dir="ltr" tabIndex={0} role="group" aria-label={t('specs.differences.place.code', { path: code.path })} className="max-w-full min-w-0 overflow-auto rounded-md border border-border bg-foreground/5 p-3 font-mono text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-difference-code="">
          <MarkedWords says={place.says} marks={marks} />
        </pre>
      )}
      {code.url && (
        <a href={code.url} target="_blank" rel="noopener noreferrer nofollow" className={`w-fit ${SPECS_LINK}`} data-difference-host="">
          {host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })}
          <span className="sr-only"> {t('specs.sources.newTab')}</span>
        </a>
      )}
      {!place.gone && <MarkButton place={{ ...(code.repository ? { repository: code.repository } : {}), path: code.path, lineFrom: code.lineFrom, lineTo: code.lineTo }} />}
    </div>
  )
}
