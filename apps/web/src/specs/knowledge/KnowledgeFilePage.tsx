/**
 * TRC-6: the text of a knowledge file, `/o/:orgSlug/specs/:projectKey/knowledge/:fileId?version=&passage=`, where the
 * citations of chats, the sources of requirements and the search hits lead. (`/o/:orgSlug/specs/knowledge/file/:fileId` is
 * the same outside a project.)
 *
 * It shows what agents read: the converted text in the version asked for, its headings as the table of contents, with the
 * passage marked. A PDF is shown as it looks, at the passage's page and with the sentence marked in it; where the page does
 * not have the words (a scan, a hidden value), it says so and shows the text beside it. A version that is not the newest
 * says so, a passage that the version does not have or that is kept no more says so, and the file opens all the same.
 *
 * A file the person cannot read is the not-found page, as the server answers 404. While the kill switch is off, the address
 * leads to the list of files.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeFileDetail, KnowledgeText } from '@nexgile/platform-client'
import { knowledgePreviewKind } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSpecsTitle } from '../components/page-title'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { KnowledgeConnections } from '../connections/KnowledgeConnections'
import { knowledgeFilePath, knowledgePath, knowledgePlaceOf } from '../paths'
import { specsProblem } from '../specs-errors'
import { FileSource } from './FileSource'
import { FileLabels } from './FileLabels'
import { TrustBadge } from './FileTrust'
import { ValidityBadge } from './FileValidity'
import { WithdrawnBadge, WithdrawnReason } from './FileWithdrawn'
import { KnowledgePreview, type KnowledgePreviewClient, type KnowledgePreviewProps } from './KnowledgePreview'
import { KnowledgeTextView } from './KnowledgeText'
import { knowledgeDownloadPath } from './model'
import { saidPassage } from './meeting/model'
import type { TextOfMeeting } from './meeting/SpokenLines'
import { OpenAtSource } from './OpenAtSource'
import { pdfMark } from './pdf-mark'
import { imageTextToRead, KNOWLEDGE_PASSAGES_FLAG } from './text-blocks'
import { useKnowledgeText } from './use-knowledge-text'

const LINK = 'rounded-sm underline underline-offset-2'

export interface KnowledgeFilePageProps {
  /** The project it is opened from; null outside one. */
  projectKey: string | null
  fileId: string
  client?: KnowledgePreviewClient
}

export default function KnowledgeFilePage({ projectKey, fileId, client = platform }: KnowledgeFilePageProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const search = useShellSearch()
  const place = useMemo(() => knowledgePlaceOf(search), [search])
  const read = useKnowledgeText(client, org.orgId, fileId, place)
  const { state } = read
  const problem = state.status === 'error' ? specsProblem(state.error) : null
  const back = projectKey === null ? settingsPath(org.slug, 'knowledge') : knowledgePath(org.slug, projectKey)
  const isOn = useFlag(KNOWLEDGE_PASSAGES_FLAG, org.orgId)
  useEffect(() => {
    if (!isOn) navigateShell(back, { replace: true })
  }, [isOn, back])
  const name = state.status === 'ready' ? state.detail.file.name : null
  useSpecsTitle(name, projectKey)
  useShownAs(name)
  if (problem?.gone) return <NotFoundPage />
  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4 px-4 pt-3 pb-6 font-sans text-foreground sm:px-8 sm:pt-6 sm:pb-10" data-knowledge-file-page={fileId}>
      <nav aria-label={t('specs.knowledge.notePage.back')} className="text-label-sm">
        <ShellLink href={back} className="hover:text-accent" data-knowledge-file-back="">
          {t('specs.knowledge.notePage.back')}
        </ShellLink>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="break-words text-title font-semibold outline-none" data-knowledge-file-title="">
        {name !== null ? <span {...nameProps(name, 255)} /> : t(state.status === 'loading' ? 'specs.knowledge.file.opening' : 'specs.knowledge.file.title')}
      </h1>
      {projectKey !== null && state.status === 'ready' && !state.detail.file.private && <KnowledgeConnections org={org} projectKey={projectKey} fileId={state.detail.file.id} client={client} />}
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.knowledge.file.opening')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read.reload()} />}
      {state.status === 'ready' && (
        <FileText key={`${state.text.version}:${place.passage ?? ''}`} detail={state.detail} text={state.text} read={read} projectKey={projectKey} passageId={place.passage ?? null} asked={place.version ?? null} client={client} />
      )}
    </div>
  )
}

export interface FileTextProps {
  detail: KnowledgeFileDetail
  text: KnowledgeText
  read: ReturnType<typeof useKnowledgeText>
  projectKey: string | null
  passageId: string | null
  /** The version the address names. */
  asked: number | null
  client: KnowledgePreviewClient
  /** KNW-1: the page of the file, which shows also what is not a PDF as it looks, and where the text of a scanned page is corrected. */
  look?: Pick<KnowledgePreviewProps, 'canManage' | 'person' | 'onCorrected'>
  /** KNW-1: whether a text is shown as it looks too. It stays so while a new version of it is read. */
  looking?: { isOpen: boolean; toggle(): void }
  /** KNW-4: what a meeting decided, marked in its words. */
  meeting?: TextOfMeeting | undefined
}

/** The file's version, what is said of it, and its content. */
function FileText(props: FileTextProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const { detail: { file, versions }, text } = props
  const isDownloadable = versions.find((v) => v.version === text.version)?.downloadable === true
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-label-sm">
        <span data-knowledge-file-version={text.version}>{t('specs.sources.version', { version: formatNumber(text.version, { locale }) })}</span>
        {isDownloadable && (
          <a href={knowledgeDownloadPath(org.orgId, file.id, text.version)} className={LINK} aria-label={t('specs.knowledge.preview.downloadOf', { name: file.name })} data-knowledge-file-download="">
            {t('specs.knowledge.versions.download')}
          </a>
        )}
        {file.trust && <TrustBadge level={file.trust.level} />}
        <OpenAtSource file={file} className={`inline-flex items-center gap-1 ${LINK}`} />
        {file.validity && <ValidityBadge mark={file.validity} />}
        {file.withdrawn && (
          <>
            <WithdrawnBadge mark={file.withdrawn} />
            <WithdrawnReason mark={file.withdrawn} />
          </>
        )}
      </div>
      <FileSource name={file.name} source={file.source} withdrawn={file.withdrawn != null} canManage={false} locale={locale} openedElsewhere={file.atSource !== undefined} />
      <FileLabels file={file} busy={false} locale={locale} />
      <FileContent {...props} />
    </>
  )
}

/** What the file says: a PDF as it looks, the text as agents read it, and the passage that the address names, marked. */
export function FileContent({ detail, text: asRead, read, projectKey, passageId, asked, client, look, looking, meeting }: FileTextProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const { file, versions } = detail
  const shown = versions.find((v) => v.version === asRead.version)
  const isImage = knowledgePreviewKind(shown?.contentType ?? file.contentType) === 'image'
  const text = useMemo(() => (isImage ? imageTextToRead(asRead) : asRead), [isImage, asRead])
  const { passage } = text
  // the pages of a PDF are what it looks like; the preview of any other type has no place to go to
  const kind = shown?.downloadable === true ? knowledgePreviewKind(shown.contentType) : null
  const isPdf = kind === 'pdf'
  const canLook = looking !== undefined && (kind === 'markdown' || kind === 'html')
  const isLooking = looking?.isOpen === true
  const looks = isPdf || (look !== undefined && kind === 'image') || (canLook && isLooking)
  const mark = useMemo(() => (isPdf ? pdfMark(passage) : null), [isPdf, passage])
  /** Where the sentence is on the PDF's pages: not known yet, on none, or on this one. */
  const [onPage, setOnPage] = useState<number | null | undefined>(undefined)
  const [cannotShow, setCannotShow] = useState(false)
  const [withText, setWithText] = useState(!isPdf)
  const hasLooked = mark === null || onPage !== undefined || cannotShow
  const beside = (mark !== null && onPage === null) || cannotShow
  useEffect(() => {
    if (beside) setWithText(true)
  }, [beside])
  const onProblem = useCallback(() => setCannotShow(true), [])
  const page = onPage ?? passage?.page ?? null
  const download = shown?.downloadable ? knowledgeDownloadPath(org.orgId, file.id, text.version) : null
  const number = (n: number) => formatNumber(n, { locale })

  /** What became of the passage, in words that are also read aloud. */
  const said = (() => {
    if (!passage) return null
    if (passage.state === 'not_kept') return t('specs.knowledge.file.notKept')
    if (passage.state === 'changed') return t(passage.start ? 'specs.knowledge.file.changedHere' : 'specs.knowledge.file.changed')
    if (passage.state === 'heading') return page === null ? t('specs.knowledge.file.section') : t('specs.knowledge.file.sectionOnPage', { page: number(page) })
    if (!hasLooked) return t('specs.knowledge.file.looking')
    if (beside) return page === null ? t('specs.knowledge.file.markedBeside') : t('specs.knowledge.file.markedBesidePage', { page: number(page) })
    return page === null ? t('specs.knowledge.file.marked') : t('specs.knowledge.file.markedOnPage', { page: number(page) })
  })()
  const toMark = () => document.querySelector<HTMLElement>('[data-passage-mark][tabindex]')?.focus()
  const newest = knowledgeFilePath(org.slug, projectKey, file.id, { passage: passageId })

  return (
    <>
      {!text.kept && asked !== null && (
        <div data-knowledge-file-not-kept={asked}>
          <Notice tone="info">{t(text.total > 0 ? 'specs.knowledge.file.versionNotKept' : 'specs.knowledge.file.versionNoText', { asked: number(asked), version: number(text.version) })}</Notice>
        </div>
      )}
      {text.version < text.currentVersion && (
        <div data-knowledge-file-newer={text.currentVersion}>
          <Notice tone="info">
            {t('specs.knowledge.file.newer', { version: number(text.version), newest: number(text.currentVersion) })}{' '}
            {text.kept && (
              <ShellLink href={newest} className={LINK} data-knowledge-file-newest="">
                {t('specs.knowledge.file.openNewest')}
              </ShellLink>
            )}
          </Notice>
        </div>
      )}
      <div role="status" data-press-result="" className="flex min-w-0 flex-col gap-1 text-sm empty:hidden" data-passage-state={passage?.state} data-passage-page={hasLooked && page !== null ? page : undefined}>
        {said && (
          <>
            <p data-passage-said="">{said}</p>
            {passage!.headingPath.length > 0 && <p className="break-words text-label-sm text-foreground/70" dir="auto" data-passage-headings="">{saidPassage(text, t) ?? passage!.headingPath.join(' › ')}</p>}
            {passage!.quote !== null && !(passage!.state === 'marked' && /^\d+$/.test(passageId ?? '')) && (
              <blockquote className="max-h-40 overflow-auto break-words border-s-2 border-border ps-3 text-label-sm" dir="auto" data-passage-quote="">{passage!.quote}</blockquote>
            )}
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {withText && passage?.start && (
          <SecondaryButton onClick={toMark} data-passage-go="">
            {t('specs.knowledge.file.goTo')}
          </SecondaryButton>
        )}
        {isPdf && !beside && (
          <SecondaryButton onClick={() => setWithText((on) => !on)} aria-expanded={withText} data-knowledge-text-toggle="">
            {t(withText ? 'specs.knowledge.file.hideText' : 'specs.knowledge.file.showText')}
          </SecondaryButton>
        )}
        {canLook && (
          <SecondaryButton onClick={looking.toggle} aria-expanded={isLooking} data-knowledge-look-toggle="">
            {t(isLooking ? 'specs.knowledge.preview.hide' : 'specs.knowledge.preview.show')}
          </SecondaryButton>
        )}
      </div>
      <div className={isPdf && withText ? 'grid min-w-0 gap-4 xl:grid-cols-2' : looks ? 'flex min-w-0 flex-col gap-4' : 'min-w-0'}>
        {looks && (
          <KnowledgePreview
            orgId={org.orgId}
            client={client}
            file={{ ...file, contentType: shown!.contentType, sizeBytes: shown!.sizeBytes, currentVersion: text.version, readingReport: look && text.version === file.currentVersion ? file.readingReport : [] }}
            downloadHref={download!}
            locale={locale}
            startPage={passage?.page ?? null}
            mark={mark}
            onMark={setOnPage}
            onProblem={onProblem}
            {...look}
          />
        )}
        {withText &&
          (text.total === 0 ? (
            <p className="text-sm text-foreground/70" data-knowledge-text-none="">{t(isImage && asRead.total > 0 ? 'specs.knowledge.file.noWordsInImage' : 'specs.knowledge.file.noText')}</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-label-sm text-foreground/70">
                {t(file.labels && file.labels.rule !== 'allow' ? 'specs.knowledge.file.whatIsSearched' : 'specs.knowledge.file.whatAgentsRead')}
                {text.parts.some((part) => part.leftOut) && <span data-knowledge-left-out-hint=""> {t('specs.knowledge.file.leftOut.hint')}</span>}
              </p>
              {read.problem !== null && <SpecsProblemNotice problem={specsProblem(read.problem)} />}
              <KnowledgeTextView text={text} loading={read.loading} target={read.target} onEarlier={() => void read.earlier()} onLater={() => void read.later()} onPart={read.jump} meeting={meeting} />
            </div>
          ))}
      </div>
    </>
  )
}
