/**
 * EAS-5: the chosen result beside the list: its passage with some of what stands around it, so that many are looked through without leaving
 * the search. From here it is opened, sent to somebody, or taken to the agent with a question.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { SearchEverywhereItem } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { navigateShell } from '../../../shell/router'
import { draftToAskAgain } from '../../agent/chat/model'
import { passageQuote, refOfFile, refOfItem, referenceKey, type DraftReference } from '../../agent/chat/references'
import { chatStoreFor, type ChatClient } from '../../agent/chat/store'
import { useMayAsk } from '../../agent/may-ask'
import { ShellLink } from '../../components/parts'
import { useCopyLink } from '../../components/copy-link'
import { SPECS_LINK_WRAP, SPECS_PANEL } from '../../components/specs-styles'
import { HitSource } from '../../knowledge/FileSource'
import { StateBadge } from '../../knowledge/FileState'
import { TrustBadge } from '../../knowledge/FileTrust'
import { ValidityBadge } from '../../knowledge/FileValidity'
import { ReadingNoteLine } from '../../knowledge/ReadingNotes'
import { askPath, knowledgeFilePath } from '../../paths'
import { Snippet } from '../Snippet'
import { dayOf, headingsOf, itemKeyOf, projectOf, titleOf, urlOf } from './model'
import { TodayOfCode } from './Row'

/** Characters of the passage that go into the question. */
const QUOTE_CHARS = 300

export interface BesideProps {
  org: CurrentOrg
  item: SearchEverywhereItem
  tell: string | undefined
  /** The project whose agent is asked of a file that is the organisation's. */
  project: { id: string; key: string } | null
  client: ChatClient
  onOpen(item: SearchEverywhereItem): void
}

export function Beside({ org, item, tell, project, client, onOpen }: BesideProps) {
  const { t } = useTranslation()
  const id = useId()
  const copy = useCopyLink()
  const { id: projectId, key } = projectOf(item)
  const asks = projectId !== null && key !== null ? { id: projectId, key } : project
  const passage = item.kind === 'named' ? null : (item.around ?? (item.kind === 'passage' ? item.hit.snippet : item.snippet))
  const headings = headingsOf(item)
  const title = titleOf(t, item, tell)
  const itemKey = itemKeyOf(item)
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:p-5`} data-search-beside={item.tab ?? 'project'}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold wrap-anywhere">{t('specs.search.beside.title', { title: itemKey ? `${itemKey} ${title}` : title })}</h2>
        <p className="text-muted-foreground">{t(passage ? SAYS[item.kind] : 'specs.search.beside.byName')}</p>
      </div>
      {item.kind === 'knowledge' && <AboutFile item={item} org={org} />}
      {headings.length > 0 && <p className="wrap-anywhere text-muted-foreground" dir="auto" data-search-headings="">{headings.join(' › ')}</p>}
      {passage && (
        // it has a scrollbar when it is long: the keyboard reaches it
        <div tabIndex={0} role="group" aria-label={t('specs.search.beside.passage')} className="max-h-[50vh] overflow-y-auto rounded-lg bg-sunken p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" dir="auto" data-search-passage="">
          <Snippet snippet={passage} escapes={item.kind === 'passage'} className="text-label text-foreground" />
        </div>
      )}
      <p className="text-muted-foreground" data-search-day="">{dayOf(t, item)}</p>
      {item.kind === 'passage' && <TodayOfCode hit={item.hit} orgSlug={org.slug} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton onClick={() => onOpen(item)} data-search-open="">{t('specs.search.beside.open')}</PrimaryButton>
        <SecondaryButton onClick={() => void copy(urlOf(item))} data-search-copy="">{t(passage ? 'specs.search.beside.copy' : 'specs.search.beside.copyThing')}</SecondaryButton>
        {asks && <AskTheAgent org={org} project={asks} item={item} quote={passage ? passage.text : title} client={client} />}
      </div>
    </section>
  )
}

const SAYS: Readonly<Record<SearchEverywhereItem['kind'], string>> = {
  passage: 'specs.search.beside.inPage',
  knowledge: 'specs.search.beside.inFile',
  feedback: 'specs.search.beside.inMessage',
  named: 'specs.search.beside.byName',
}

/** Where the file is from, and whether what it says still counts. */
function AboutFile({ item: { hit, passages, projectKey }, org }: { item: Extract<SearchEverywhereItem, { kind: 'knowledge' }>; org: CurrentOrg }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-search-file="">
      {hit.replacedBy && (
        <p className="min-w-0 wrap-anywhere">
          <ShellLink href={knowledgeFilePath(org.slug, projectKey, hit.replacedBy.id)} className={SPECS_LINK_WRAP} data-search-replaced="">{t('specs.knowledge.copies.replacedBy', { name: hit.replacedBy.name })}</ShellLink>
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden">
        {hit.documentState && !hit.replacedBy && <StateBadge mark={hit.documentState} />}
        {hit.trust && hit.trust !== 'working' && <TrustBadge level={hit.trust} />}
        {hit.validity && <ValidityBadge mark={hit.validity} />}
        {hit.match === 'meaning' && <span className="text-muted-foreground" data-knowledge-hit-meaning="">{t('specs.knowledge.search.byMeaning')}</span>}
      </div>
      {hit.folderPath.length > 0 && <p className="wrap-anywhere text-muted-foreground" data-knowledge-hit-folder="">{t('specs.knowledge.folders.in', { path: hit.folderPath.join(' / ') })}</p>}
      <ReadingNoteLine name={hit.name} report={hit.readingReport} />
      <HitSource hit={hit} />
      {passages > 2 && <p className="text-muted-foreground" data-search-passages={passages}>{t('specs.search.beside.passages', { count: passages })}</p>}
    </div>
  )
}

/** What the question is about, as a chip in its box. */
function referenceOf(item: SearchEverywhereItem, title: string): DraftReference | null {
  if (item.kind === 'knowledge') return refOfFile({ id: item.hit.fileId, name: item.hit.name })
  if (item.kind === 'feedback') return refOfItem('feedbackItem', { id: item.id, key: item.key, title: item.title })
  if (item.kind !== 'passage') return null
  if (item.hit.objectType === 'work_item') return refOfItem('workItem', { id: item.hit.objectId, key: item.hit.anchor.key ?? '', title: item.hit.title })
  if (!item.hit.documentId) return null
  const ref = { kind: 'document' as const, id: item.hit.documentId }
  return { key: referenceKey(ref), ref, kind: 'document', label: title }
}

/** The question starts with the passage and waits in the box of the project's agent for the rest of it: nothing is sent. */
function AskTheAgent({ org, project, item, quote, client }: { org: CurrentOrg; project: { id: string; key: string }; item: SearchEverywhereItem; quote: string; client: ChatClient }) {
  const { t } = useTranslation()
  const mayAsk = useMayAsk(org, project.id)
  if (!mayAsk) return null
  const ask = () => {
    const store = chatStoreFor(client, { orgId: org.orgId, projectId: project.id })
    void store.open(null).then(() => {
      const reference = referenceOf(item, titleOf(t, item))
      if (reference) store.addReferences([reference])
      store.setDraft(draftToAskAgain(t('specs.search.beside.question', { quote: passageQuote(quote, QUOTE_CHARS) }), store.snapshot().draft))
    })
    navigateShell(askPath(org.slug, project.key), { byLink: true })
  }
  return <SecondaryButton onClick={ask} data-search-ask="">{t('specs.search.beside.ask')}</SecondaryButton>
}
