/**
 * The sources of a document by place (TRC-1.3), as the Sources tab lists them: what each one names, with its version,
 * the headings above the words and the words themselves, who named it and when. A source whose file or item the reader
 * may not open is "A source you cannot open" and nothing more: the server sends no more either. Lines of code (RUL-1)
 * come with their file, lines and commit, and open on the repository's host (`CodeLines.tsx`). A passage that a new
 * version of its file changed is shown as it was and as it is (TRC-2, `PassageChange.tsx`), and one in a file that was
 * withdrawn asks whether it still holds (TRC-3, `SourceWithdrawn.tsx`), a frame in Figma with its
 * pictures (DSI-5, `FrameView.tsx`), a cell of a configuration table with its value and its day (DBR-2,
 * `ConfigCellView.tsx`). A ticket in Jira, or a comment of it, opens there; whose words they are and whether it
 * still says them stands below (JSY-3).
 * **Ask the owner** sends a question about a file's passage to who keeps the file (TRC-5, `source-questions/`); a reply that
 * became a source says who wrote it and when.
 * What was measured of today's system (IMP-8, `MeasurementLines.tsx`) shows the limit it was set with, and the values since.
 * A requirement of another project (SGN-6, `shared-requirements/SharedLines.tsx`) says which one, and what is new there.
 * What was seen on a screen of a program whose source is lost (DBR-10) opens at that screen, with its pictures.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { OPEN_POINT_KEY_PATTERN, type KnowledgeValidityBody, type RequirementSource, type RequirementSourceCode, type RequirementSourceTicket } from '@nexgile/platform-client'
import { isNoSourceNamed } from '@nexgile/spec-model/rule-certainty'
import { formatDate } from '../../format'
import { StateBadge } from '../knowledge/FileState'
import { TrustBadge } from '../knowledge/FileTrust'
import { knowledgeDownloadPath } from '../knowledge/model'
import { fileAt, OpenAtSource } from '../knowledge/OpenAtSource'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { configTablesPath, differencePath, knowledgeFileHref, lostProgramPath, meetingQuestionHref, openPointPath, projectOfPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { PartOfSource } from '../taken/PartOfSource'
import { suggestionAuthorLabel } from '../suggestions/marks-view'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { CodeLines } from './CodeLines'
import { ConfigCellView } from './ConfigCellView'
import { mayBeWrong } from './difference-from-source'
import { FrameView } from './FrameView'
import { askedOf, ASSUMPTION_KEYS, assumptionOf, commentName, groupName, HIDDEN_KEYS, kindKeyOf, ticketName, ticketStateKey, toCheck, type SourceGroup } from './model'
import { MeasurementLines } from './MeasurementLines'
import type { SourceValueOfTwo } from './means'
import { PassageChange, StillRight } from './PassageChange'
import { SourceTwoWays } from './SourceTwoWays'
import { SourceEnds, SourceValidity } from './SourceValidity'
import { SourceWithdrawn } from './SourceWithdrawn'
import { workItemHref } from './work-item-href'

/** The page of an open point (REG-1) that stands as a source, or whose decision does; null for any other source. */
export function openPointHref(source: Pick<RequirementSource, 'kind' | 'name' | 'refId'>, pathname: string): string | null {
  if (!source.refId || (source.kind !== 'open_point' && source.kind !== 'statement')) return null
  const page = /^\/o\/([^/]+)\/specs\/([^/]+)\//.exec(pathname)
  const key = (source.name ?? '').split(' ')[0]!
  return page && OPEN_POINT_KEY_PATTERN.test(key) ? openPointPath(decodeURIComponent(page[1]!), decodeURIComponent(page[2]!), Number(key.slice(3))) : null
}

/** TRC-6: the passage in the version of the file it was read in; null for any other source, and for a file that is not there. */
export function passageHref(source: Pick<RequirementSource, 'id' | 'kind' | 'fileId' | 'fileState' | 'fileVersion'>, pathname: string): string | null {
  if (source.kind !== 'knowledge' || !source.fileId || source.fileState !== 'here') return null
  return knowledgeFileHref(pathname, source.fileId, { version: source.fileVersion, passage: source.id })
}

/** SOU-4: the question beside a meeting whose answer a statement rests on; null for any other source, and for who may not open the meeting. */
export const askedHref = (source: Pick<RequirementSource, 'asked' | 'refId'>, pathname: string): string | null => (source.asked?.fileId && source.refId ? meetingQuestionHref(pathname, source.asked.fileId, source.refId) : null)

/** DBR-2: the page of the configuration table that a source names a cell of; null outside its project. */
export function configTableHref(source: Pick<RequirementSource, 'configRow'>, pathname: string): string | null {
  const page = projectOfPath(pathname)
  return page && source.configRow ? configTablesPath(page.orgSlug, page.key, source.configRow.tableId) : null
}

/** SGN-6: a source that is a requirement of another project. */
export type SharedSource = RequirementSource & { shared: NonNullable<RequirementSource['shared']> }
const isShared = (source: RequirementSource): source is SharedSource => source.shared !== undefined

/** DBR-10: the screen that a source was seen on; null once it is gone, and outside its project. */
export function observationHref(source: Pick<RequirementSource, 'observation'>, pathname: string): string | null {
  const page = projectOfPath(pathname)
  const seen = source.observation
  return page && seen?.program && seen.screen ? lostProgramPath(page.orgSlug, page.key, seen.program.id, seen.screen.id) : null
}

/** QAL-2: the page of a difference; null outside the document's project. */
export function differenceHref(number: number, pathname: string): string | null {
  const page = projectOfPath(pathname)
  return page && differencePath(page.orgSlug, page.key, number)
}

export interface SourceItemProps {
  orgId: string
  /** The project of the document, whose people see the pictures of frames; null on a document that is only shared. */
  projectId?: string | null
  source: RequirementSource
  /** The page's path, for the link to a work item. */
  pathname: string
  /** Takes the source away; null when this person may not. */
  onRemove: ((source: RequirementSource) => void) | null
  /** The thread of a comment in this document opens; null when it is not known here. */
  onOpenComment?: ((commentId: string) => void) | null
  /** RUL-1.2, TRC-2, DSI-5: what changed is still what the place rests on; null when this person may not say so. */
  onStillRight?: ((source: RequirementSource) => void) | null
  /** QAL-2: lines of code do not do what the place says; null when this person may not say so, and while differences are switched off. */
  onNoLonger?: ((source: RequirementSource) => void) | null
  /** TRC-3: another source is chosen for the place of one that was withdrawn; null when this person may not. */
  onReplace?: ((source: RequirementSource) => void) | null
  /** TRC-5: asks who keeps the source's file about it; null when this person may not. */
  onAsk?: ((source: RequirementSource) => void) | null
  /** TRC-4: the passage's own days, or with null its file's; answers why it failed, or null. Absent when this person may not say them. */
  onDays?: ((source: RequirementSource, body: KnowledgeValidityBody) => Promise<string | null>) | null
  /** #2547: which of two a day or an amount of the passage means; null when this person may not say so. */
  onMeans?: ((source: RequirementSource, value: SourceValueOfTwo, which: 0 | 1) => void) | null
  /** The source whose days are on their way. */
  dating?: string | null
  /** `specs.rule_evidence`: off, nothing is said of lines of code. */
  codeOn?: boolean
  /** `specs.figma_frames`: off, nothing is said of frames. */
  framesOn?: boolean
  /** `specs.config_tables`: off, nothing is said of configuration tables. */
  configTablesOn?: boolean
  /** The source whose "still right" is on its way. */
  confirming?: string | null
  /** Why the last "still right" was refused, and of which source. */
  confirmProblem?: { sourceId: string; problem: SpecsProblem } | null
  /** SGN-6: what is said, and can be answered, of a requirement of another project. */
  sharedLines?: ((source: SharedSource) => ReactNode) | null
  /** DBR-4: what else uses the code that a source names; null when this person may not ask. */
  usesOf?: ((code: RequirementSourceCode) => ReactNode) | null
}

const LINK = 'min-w-0 break-words rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function SourceItem({ orgId, projectId = null, source, pathname, onRemove, onOpenComment = null, onStillRight = null, onNoLonger = null, onReplace = null, onAsk = null, onDays = null, onMeans = null, dating = null, codeOn = true, framesOn = true, configTablesOn = true, confirming = null, confirmProblem = null, sharedLines = null, usesOf = null }: SourceItemProps) {
  const { t } = useTranslation()
  const name = nameOf(source, t)
  // a point is taken off its place on its own page
  const remove = onRemove && source.kind !== 'open_point' && (
    <button type="button" className="w-fit rounded-sm text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.sources.removeOf', { name })} onClick={() => onRemove(source)} data-source-remove="">
      {t('specs.sources.remove')}
    </button>
  )
  if (!source.readable)
    return (
      <li className="flex flex-col gap-1 px-2 py-2 text-label-sm" data-source={source.id} data-source-readable="false">
        <p>{source.notShared ? name : source.change ? t('specs.sourcesToCheck.hidden') : source.withdrawn || source.validity ? t(HIDDEN_KEYS[askedOf(source)]) : name}</p>
        {remove}
      </li>
    )
  const version = source.fileVersion
  const assumption = assumptionOf(source)
  const newer = version !== null && source.fileCurrentVersion !== null && source.fileCurrentVersion > version
  const page = source.kind === 'work_item' ? workItemHref(source.name, pathname) : (passageHref(source, pathname) ?? askedHref(source, pathname) ?? openPointHref(source, pathname) ?? observationHref(source, pathname))
  return (
    <li className="flex flex-col gap-1 px-2 py-2 text-label-sm" data-source={source.id} data-source-kind={source.kind} data-source-to-check={toCheck(source) ? '' : undefined}>
      <p className="text-foreground/70">{t(source.point?.kind === 'assumption' ? 'specs.sources.kind.assumption' : kindKeyOf(source))}</p>
      {(source.kind === 'web' || source.kind === 'change' || source.kind === 'ticket') && source.url ? (
        <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className={`${LINK} font-medium`} data-source-name="">
          {name}
          <span className="sr-only"> {t('specs.sources.newTab')}</span>
        </a>
      ) : page ? (
        <ShellLink href={page} className={`${LINK} font-medium`} data-source-name="">
          {name}
        </ShellLink>
      ) : source.kind !== 'conclusion' && (source.kind !== 'statement' || source.asked || source.name) ? (
        <p className={`min-w-0 font-medium ${source.code ? 'break-all font-mono' : 'break-words'}`} dir="auto" data-source-name="">
          {name}
        </p>
      ) : null}
      {source.part && <PartOfSource orgId={orgId} projectId={projectId} source={source} name={name} />}
      {version !== null && (
        <p data-source-version={version}>
          {t('specs.sources.version', { version })}
          {newer && (
            <span className="text-foreground/70" data-source-newer={source.fileCurrentVersion}>
              {' '}
              {t('specs.sources.newer', { version: source.fileCurrentVersion })}
            </span>
          )}
        </p>
      )}
      {assumption && (
        <p>
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 ${assumption === 'wrong' ? 'border-destructive/40 bg-destructive/10' : 'border-info/40 bg-info/10'}`} data-source-assumption={assumption}>
            {t(ASSUMPTION_KEYS[assumption])}
          </span>
        </p>
      )}
      {source.documentState && (
        <p>
          <StateBadge mark={source.documentState} />
        </p>
      )}
      {source.trust && (
        <p>
          <TrustBadge level={source.trust} />
        </p>
      )}
      {source.kind === 'knowledge' && <SourceValidity name={name} validity={source.validity} busy={dating !== null} {...(onDays && source.fileState === 'here' ? { onSet: (body: KnowledgeValidityBody) => onDays(source, body) } : {})} />}
      {source.fileState === 'deleted' && <p className="text-foreground/70" data-source-file="deleted">{t('specs.sources.fileDeleted')}</p>}
      {source.passageRemovedAt && <p className="text-foreground/70" data-source-file="removed">{t('specs.sources.passageRemoved', { date: formatDate(source.passageRemovedAt) })}</p>}
      {source.observation && !source.observation.screen && <p className="text-foreground/70" data-source-screen="deleted">{t('specs.sources.screenGone')}</p>}
      {source.fileState === 'not_in_project' && source.name !== null && <p className="text-foreground/70" data-source-file="not_in_project">{t('specs.sources.fileNotHere')}</p>}
      {source.headingPath && source.headingPath.length > 0 && (
        <p className="min-w-0 break-words text-foreground/70" dir="auto" data-source-headings="">
          {saidWords(source, t) ?? source.headingPath.join(' › ')}
        </p>
      )}
      {source.ticket && <TicketFacts ticket={source.ticket} />}
      {source.code && (
        <CodeLines
          code={source.code}
          words={source.anchorText}
          difference={source.difference}
          differenceHref={(number) => differenceHref(number, pathname)}
          onStillRight={onStillRight && codeOn ? () => onStillRight(source) : null}
          onNoLonger={onNoLonger && codeOn && mayBeWrong(source) ? () => onNoLonger(source) : null}
          busy={confirming === source.id}
        />
      )}
      {source.code && usesOf?.(source.code)}
      {source.frame && <FrameView orgId={orgId} projectId={projectId} source={source} name={name} frame={source.frame} onStillRight={onStillRight && framesOn ? () => onStillRight(source) : null} busy={confirming === source.id} />}
      {source.configRow && <ConfigCellView name={name} cell={source.configRow} href={configTablesOn ? configTableHref(source, pathname) : null} onStillRight={onStillRight && configTablesOn ? () => onStillRight(source) : null} busy={confirming === source.id} />}
      {source.measurement && <MeasurementLines measurement={source.measurement} name={name} pathname={pathname} onStillRight={onStillRight ? () => onStillRight(source) : null} busy={confirming === source.id} />}
      {isShared(source) && sharedLines?.(source)}
      {/* what was read of the frame is no longer kept: its address is */}
      {source.kind === 'frame' && !source.frame && source.url && (
        <a href={source.url} target="_blank" rel="noopener noreferrer nofollow" className={`${LINK} w-fit`} data-frame-open="">
          {t('specs.sources.frame.open')}
          <span className="sr-only"> {name} {t('specs.sources.newTab')}</span>
        </a>
      )}
      {confirmProblem?.sourceId === source.id && (
        <div data-source-confirm-problem={confirmProblem.problem.key}>
          <SpecsProblemNotice problem={confirmProblem.problem} />
        </div>
      )}
      {source.withdrawn && (
        <>
          <SourceWithdrawn withdrawn={source.withdrawn} />
          {onStillRight && source.withdrawn.toCheck && !source.change && <StillRight name={name} busy={confirming === source.id} onStillRight={() => onStillRight(source)} hintKey="specs.sources.withdrawn.stillRightHint" />}
        </>
      )}
      {source.validity?.asks && (
        <>
          <SourceEnds validity={source.validity} />
          {onStillRight && askedOf(source) === 'validity' && <StillRight name={name} busy={confirming === source.id} onStillRight={() => onStillRight(source)} hintKey="specs.sources.validity.stillRightHint" />}
        </>
      )}
      {source.change && (
        <>
          <PassageChange change={source.change} version={version} />
          {onStillRight && source.change.now && <StillRight name={name} busy={confirming === source.id} onStillRight={() => onStillRight(source)} />}
        </>
      )}
      {source.quote && !source.change?.was && !source.configRow && (
        <blockquote className="min-w-0 whitespace-pre-wrap break-words border-l-2 border-border pl-2" dir="auto" data-source-quote="">
          {isNoSourceNamed(source.quote) ? t('specs.rules.certainty.noSourceNamed') : source.quote}
        </blockquote>
      )}
      {source.twoWays && <SourceTwoWays twoWays={source.twoWays} busy={confirming === source.id} onMeans={onMeans ? (value, which) => onMeans(source, value, which) : null} />}
      {source.said && (
        <p className="min-w-0 text-foreground/70 wrap-anywhere" data-source-said="">
          {t(source.asked ? 'specs.sources.asked.by' : 'specs.sourceQuestions.said', { name: source.said.byName ?? t('specs.comments.deletedUser'), date: formatDate(source.said.at) })}
        </p>
      )}
      {/* TRC-2: it was looked at after a change */}
      {source.confirmed && (
        <p className="min-w-0 text-foreground/70 wrap-anywhere" data-source-confirmed="">
          {t('specs.sources.confirmedBy', { name: source.confirmed.byName ?? t('specs.members.unnamed'), date: formatDate(source.confirmed.at) })}
          {source.confirmed.note && <> <span dir="auto">{t('specs.sources.confirmedNote', { note: source.confirmed.note })}</span></>}
        </p>
      )}
      {source.origin === 'note' && <p className="text-foreground/70" data-source-origin="note">{t('specs.sources.foundInNote')}</p>}
      {source.origin === 'imported' && <p className="text-foreground/70" data-source-origin="imported">{t('specs.sources.imported')}</p>}
      {source.changedAfterNamed && <p className="text-foreground/70" data-source-changed="">{t('specs.sources.changedAfterNamed')}</p>}
      <p className="text-foreground/70">{t('specs.sources.namedBy', { name: suggestionAuthorLabel({ source: source.source ?? 'person', sourceRef: source.sourceRef ?? {}, authorName: source.createdByName }, t), date: formatDate(source.createdAt) })}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-2">
        {source.atSource && <OpenAtSource file={fileAt(name, source.atSource)} className={`${LINK} inline-flex items-center gap-1`} />}
        {source.kind === 'knowledge' && source.fileId && version !== null && source.fileState === 'here' && !source.atSource && (
          <a href={knowledgeDownloadPath(orgId, source.fileId, version)} className={LINK} aria-label={t('specs.sources.downloadOf', { name, version })} data-source-download={version}>
            {t('specs.knowledge.versions.download')}
          </a>
        )}
        {(source.kind === 'comment' || (source.said && !source.asked)) && source.refId && onOpenComment && (
          <button type="button" className={LINK} aria-label={t('specs.sources.showCommentOf', { name })} onClick={() => onOpenComment(source.refId!)} data-source-comment="">
            {t('specs.sources.showComment')}
          </button>
        )}
        {source.kind === 'knowledge' && source.fileState === 'here' && onAsk && (
          <button type="button" className={LINK} aria-label={t('specs.sourceQuestions.ask.actionOf', { name })} onClick={() => onAsk(source)} data-source-ask="">
            {t('specs.sourceQuestions.ask.action')}
          </button>
        )}
        {(source.withdrawn || source.validity?.asks) && onReplace && (
          <button type="button" className={LINK} aria-label={t('specs.sources.replace.actionOf', { name })} onClick={() => onReplace(source)} data-source-replace="">
            {t('specs.sources.replace.action')}
          </button>
        )}
        {remove}
      </div>
    </li>
  )
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Who wrote the comment and when, and whether the copy of the tickets still says these words. */
function TicketFacts({ ticket }: { ticket: RequirementSourceTicket }) {
  const { t } = useTranslation()
  const state = ticketStateKey(ticket)
  return (
    <>
      {ticket.at && (
        <p className="min-w-0 text-foreground/70 wrap-anywhere" data-source-ticket-by="">
          {ticket.author ? t('specs.sources.ticket.by', { name: ticket.author, date: formatDate(ticket.at) }) : t('specs.sources.ticket.on', { date: formatDate(ticket.at) })}
        </p>
      )}
      {state && <p data-source-ticket={ticket.state}>{t(state)}</p>}
    </>
  )
}

/** KNW-4: who said it in a meeting, and when; null for words that nobody said there. */
export const saidWords = (source: RequirementSource, t: Translate): string | null =>
  source.spoken ? t('specs.knowledge.meeting.saidBy', { name: source.spoken.speaker ?? t('specs.knowledge.meeting.participant'), time: clockOf(source.spoken.second) }) : null

/** What a source is called: a name, a page's address, the start of what a person said. */
export function nameOf(source: RequirementSource, t: Translate): string {
  if (!source.readable) return t(source.notShared ? 'specs.knowledge.notShared.title' : 'specs.sources.notOpen')
  if (source.name) return source.kind === 'comment' ? commentName(source.name, source.comment, t) : source.kind === 'ticket' ? ticketName(source.name, t) : source.name
  if (source.url) return source.url
  if (source.asked) return t('specs.sources.asked.name')
  if (source.fileState === 'not_in_project') return t('specs.sources.fileNotHere')
  return t(kindKeyOf(source))
}

export interface SourceGroupsProps extends Omit<SourceItemProps, 'source'> {
  groups: readonly SourceGroup[]
  /** The list's name for a screen reader. */
  label: string
  /** Shows the place in the text; null where there is no text to go to. */
  onPlace: ((anchor: string) => void) | null
}

export function SourceGroups({ groups, label, onPlace, ...item }: SourceGroupsProps) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-3" aria-label={label} data-source-groups={groups.length}>
      {groups.map((group) => {
        const name = groupName(group, t)
        const words = group.place && group.place.kind !== 'heading' ? group.place.text : ''
        return (
          <li key={group.anchor} className="flex min-w-0 flex-col gap-1">
            {/* focused when a mark in the text is pressed: the tab opens at its place */}
            <h3 tabIndex={-1} className="min-w-0 break-words rounded-sm text-label-sm font-semibold outline-none focus:ring-2 focus:ring-accent" data-source-group={group.anchor}>
              {onPlace && group.place ? (
                <button type="button" className={`${LINK} text-left no-underline hover:underline`} title={t('specs.sources.goTo')} onClick={() => onPlace(group.anchor)} data-source-go={group.anchor}>
                  {name}
                  <span className="sr-only">. {t('specs.sources.goTo')}</span>
                </button>
              ) : (
                name
              )}
            </h3>
            {words && (
              <p className="line-clamp-2 min-w-0 break-words text-label-sm text-foreground/70" dir="auto" data-source-place-text="">
                {words}
              </p>
            )}
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border" aria-label={t('specs.sources.sourcesOf', { place: name })}>
              {group.sources.map((source) => (
                <SourceItem key={source.id} source={source} {...item} />
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
