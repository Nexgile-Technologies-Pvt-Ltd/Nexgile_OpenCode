/**
 * EAS-1: what there is of one feature beside its row, in the side sheet (`?sheet=about:<id>`): how complete its own page is and how complete it is with
 * its sub-features, how far the work is, whether something tests it, where its code is, its file, and the changes of it; and what can be done with it
 * here: another name, another place, delete. Its text is on its page.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease, Pencil, Trash2 } from 'lucide-react'
import type { FeatureTreeNode, SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { nameProps } from '../../../shell/display'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { DepthPill } from '../../components/DepthPill'
import { ShellLink, SkeletonRows } from '../../components/parts'
import { SideSheet } from '../../components/SideSheet'
import type { SheetRef } from '../../components/sheet-address'
import { SPECS_LINK, SPECS_LINK_WRAP } from '../../components/specs-styles'
import { featurePath, reviewWalkHref, specPath } from '../../paths'
import { projectAllows } from '../../permissions'
import { RetireMark } from '../../retirement/RetiredFeatures'
import { useVersionTimes } from '../../versions/parts'
import { featureFile } from '../model'
import type { MoveArrow } from '../use-features-page'
import type { FeatureFacts } from './model'
import { countsWords, flagsWords, WORK_WORDS } from './words'

const MOVES = [
  { arrow: 'ArrowUp', icon: ArrowUp, key: 'specs.features.page.move.up', label: 'specs.features.page.move.upOf' },
  { arrow: 'ArrowDown', icon: ArrowDown, key: 'specs.features.page.move.down', label: 'specs.features.page.move.downOf' },
  { arrow: 'ArrowRight', icon: IndentIncrease, key: 'specs.features.page.move.in', label: 'specs.features.page.move.inOf' },
  { arrow: 'ArrowLeft', icon: IndentDecrease, key: 'specs.features.page.move.out', label: 'specs.features.page.move.outOf' },
] as const

export interface FeatureDetailsProps {
  sheet: SheetRef
  /** Null: the tree has no such feature. */
  feature: FeatureTreeNode | null
  facts: FeatureFacts | null
  /** How many features stand below it. */
  below: number
  isReading: boolean
  numbers: 'loading' | 'ready' | 'error'
  before: SheetRef | null
  after: SheetRef | null
  org: CurrentOrg
  project: SpecProjectDetail
  /** What the last move from here did. */
  said: { text: string; tone: 'moved' | 'refused' } | null
  /** PAS-2: how it came to be, from the history of the code. */
  cameToBe?: ReactNode
  onRename: ((feature: FeatureTreeNode) => void) | null
  onDelete: ((feature: FeatureTreeNode) => void) | null
  onMove: ((feature: FeatureTreeNode, arrow: MoveArrow) => void) | null
}

export function FeatureDetails({ sheet, feature, facts, below, isReading, numbers, before, after, org, project, said, cameToBe, onRename, onDelete, onMove }: FeatureDetailsProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { day } = useVersionTimes()
  const page = feature ? featurePath(org.slug, project.key, feature.name) : undefined
  const changed = feature && relativeTime(feature.updatedAt, serverNow(), locale)
  const title = feature?.title ?? ''
  const isBranch = below > 0
  return (
    <SideSheet sheet={sheet} title={<span {...nameProps(title, 160)} />} before={before} after={after} openFull={page} is={feature ? 'ready' : isReading ? 'loading' : 'missing'}>
      {feature && page && (
        <div className="flex min-w-0 flex-col gap-5 p-4 sm:p-5" data-feature-about={feature.name}>
          {facts?.sentence && <p dir="auto" className="wrap-anywhere">{facts.sentence}</p>}
          <p><ShellLink href={page} className={`font-medium text-accent ${SPECS_LINK}`} data-about-open="">{t('specs.features.depth.about.open')}</ShellLink></p>
          {numbers === 'loading' && !facts && <SkeletonRows rows={4} label={t('specs.features.depth.about.counting')} />}
          {numbers === 'error' && !facts && <p className="text-label-sm text-secondary">{t('specs.features.depth.about.noNumbers')}</p>}
          <dl className="in-depth-about">
            {facts && (
              <>
                <Fact id="depth" name={isBranch ? t('specs.features.depth.about.withBelow', { count: below, number: formatNumber(below) }) : t('specs.features.depth.about.complete')}>
                  <DepthPill depth={facts.depth} />
                  <span>{countsWords(facts.depth, t)}</span>
                </Fact>
                {isBranch && (
                  <Fact id="own" name={t('specs.features.depth.about.own')}>
                    <DepthPill depth={facts.own.depth} />
                    <span>{countsWords(facts.own.depth, t)}</span>
                  </Fact>
                )}
                <Fact id="flags" name={t('specs.features.depth.about.flags')}>
                  {facts.own.flags > 0 ? (
                    <ShellLink href={projectAllows(project, 'document.suggest') ? reviewWalkHref(page) : page} className={SPECS_LINK_WRAP} data-about-flags={facts.own.flags}>{flagsWords(facts.own.flags, t)}</ShellLink>
                  ) : <span>{t('specs.features.depth.about.noFlag')}</span>}
                  {facts.flags > facts.own.flags && <span>{t('specs.features.depth.about.flagsBelow', { count: facts.flags - facts.own.flags, number: formatNumber(facts.flags - facts.own.flags) })}</span>}
                </Fact>
                <Fact id="work" name={t('specs.features.depth.about.work')}>
                  <span>{t(WORK_WORDS[facts.work])}</span>
                  {facts.hasTests !== null && !facts.isFolder && <span>{t(facts.hasTests ? 'specs.features.depth.about.tested' : 'specs.features.depth.about.untested')}</span>}
                </Fact>
              </>
            )}
            {(feature.suggestions > 0 || feature.unreadThreads > 0) && (
              <Fact id="waiting" name={t('specs.features.depth.about.waiting')}>
                {feature.suggestions > 0 && <span>{t('specs.tree.suggestions', { count: feature.suggestions })}</span>}
                {feature.unreadThreads > 0 && <span>{t('specs.features.tree.unread', { count: feature.unreadThreads })}</span>}
              </Fact>
            )}
            {facts?.isMine && <Fact id="mine" name={t('specs.features.depth.about.owner')}><span>{t('specs.features.depth.about.mine')}</span></Fact>}
            {feature.retireOn && <Fact id="retire" name={t('specs.features.depth.about.end')}><RetireMark day={feature.retireOn} /><span className="sm:sr-only">{t('specs.retirement.tree.mark', { day: day(feature.retireOn) })}</span></Fact>}
            {changed && <Fact id="changed" name={t('specs.features.depth.show.changed')}><time dateTime={feature.updatedAt} title={formatDateTime(feature.updatedAt)}>{changed}</time></Fact>}
            {facts && (
              <Fact id="code" name={t('specs.features.depth.show.code')}>
                {facts.code.count === 0 ? <span>{t('specs.features.depth.about.noCode')}</span> : (
                  <ul className="flex min-w-0 flex-col gap-1">
                    {facts.code.paths.map((path) => <li key={path} className="font-mono wrap-anywhere" data-about-code="">{path}</li>)}
                    {facts.code.count > facts.code.paths.length && <li data-about-code-more={facts.code.count - facts.code.paths.length}>{t('specs.features.depth.about.moreCode', { count: facts.code.count - facts.code.paths.length, number: formatNumber(facts.code.count - facts.code.paths.length) })}</li>}
                  </ul>
                )}
              </Fact>
            )}
            <Fact id="file" name={t('specs.features.depth.show.file')}><span className="font-mono wrap-anywhere">{featureFile(feature.name)}</span></Fact>
            <Fact id="changes" name={t('specs.features.depth.about.changes')}>
              {feature.specCount === 0 ? <span>{t('specs.features.depth.about.noChange')}</span> : (
                <ul className="flex min-w-0 flex-col gap-1.5">
                  {feature.specs.map((spec) => (
                    <li key={spec.id} className="min-w-0">
                      <ShellLink href={specPath(org.slug, project.key, spec.slug)} className={SPECS_LINK_WRAP} data-about-change={spec.slug}><span {...nameProps(spec.title, 120)} /></ShellLink>{' '}
                      <span className="text-secondary">{t(spec.state === 'finished' ? 'specs.features.tree.finished' : 'specs.features.tree.open')}</span>
                    </li>
                  ))}
                  {feature.specCount > feature.specs.length && <li><ShellLink href={page} className={SPECS_LINK}>{t('specs.features.tree.more', { count: feature.specCount - feature.specs.length })}</ShellLink></li>}
                </ul>
              )}
            </Fact>
          </dl>
          {cameToBe}
          {(onRename || onMove || onDelete) && (
            <section className="flex min-w-0 flex-col gap-3" data-about-actions={feature.name}>
              <h3 className="text-label font-semibold">{t('specs.features.depth.about.edit')}</h3>
              <div className="flex min-w-0 flex-wrap gap-2">
                {onRename && <SecondaryButton className="gap-1.5" onClick={() => onRename(feature)} aria-label={t('specs.features.page.renameOf', { title })} data-feature-rename=""><Pencil aria-hidden="true" className="size-4" />{t('specs.features.page.rename')}</SecondaryButton>}
                {onDelete && <SecondaryButton className="gap-1.5" onClick={() => onDelete(feature)} aria-label={t('specs.features.page.deleteOf', { title })} data-feature-delete=""><Trash2 aria-hidden="true" className="size-4" />{t('specs.features.page.delete')}</SecondaryButton>}
              </div>
              {onMove && (
                <div role="group" aria-label={t('specs.features.depth.about.place')} className="flex min-w-0 flex-wrap items-center gap-2">
                  {MOVES.map((b) => <SecondaryButton key={b.arrow} className="gap-1.5" onClick={() => onMove(feature, b.arrow)} aria-label={t(b.label, { title })} data-feature-move={b.arrow}><b.icon aria-hidden="true" className="size-4 rtl:[&:is(.lucide-indent-increase,.lucide-indent-decrease)]:-scale-x-100" />{t(b.key)}</SecondaryButton>)}
                </div>
              )}
              {/* there before it says something: a screen reader reads what changes in it */}
              <p className={said ? `text-label-sm ${said.tone === 'refused' ? 'text-destructive' : 'text-secondary'}` : 'sr-only'} role="status" data-press-result="" data-about-said={said?.tone ?? ''}>{said?.text}</p>
            </section>
          )}
        </div>
      )}
    </SideSheet>
  )
}

function Fact({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  return (
    <div data-about={id}>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
