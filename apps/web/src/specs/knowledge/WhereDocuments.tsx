/**
 * **Where are your documents?**: what an Owner or Admin sees on **Knowledge** while nothing is copied yet. One place is
 * chosen, and the next step stands under it: what is copied from it when it is connected, else its connection and the guide
 * for whoever makes the account. Beside it is an example of what the agent does with a document.
 */
import { useEffect, useId, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ExternalLink, FileText } from 'lucide-react'
import type { KnowledgeConnection } from '@nexgile/platform-client'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { PRIMARY_BUTTON_CLASS, PrimaryButton } from '../../pages/page-parts'
import { CardChoice } from '../components/CardChoice'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { chooseProblem } from './choose-model'
import { useSystemsOffered } from './use-connected-systems'
import { connectionOf, DOCUMENT_HOMES, type DocumentHome, type DocumentHomeId } from './where-documents-model'
import './where-documents.css'

export interface WhereDocumentsProps {
  orgId: string
  orgSlug: string
  /** Only the agent of a project asks other systems. */
  isInProject: boolean
  client: Pick<SpecsClient, 'call'>
  /** The button that opens it, for the focus when its dialog closes. */
  chooseRef?: Ref<HTMLButtonElement>
  /** Opens what a connection can copy. */
  onChoose(connectionId: string): void
}

export function WhereDocuments({ orgId, orgSlug, isInProject, client, chooseRef, onChoose }: WhereDocumentsProps) {
  const { t } = useTranslation()
  const asksSystems = useSystemsOffered(orgId) && isInProject
  const [there, setThere] = useState<readonly KnowledgeConnection[] | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [chosen, setChosen] = useState<DocumentHomeId | null>(null)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    let left = false
    setThere(null)
    setProblem(null)
    client.call('specs.knowledgeConnections.list', { params: { orgId } }).then(
      ({ connections }) => !left && setThere(connections),
      (error: unknown) => !left && setProblem(chooseProblem(error)),
    )
    return () => {
      left = true
    }
  }, [client, orgId, turn])

  const homes = asksSystems ? DOCUMENT_HOMES : DOCUMENT_HOMES.filter((home) => home.id !== 'other')
  // the one that is connected already is what a person most likely means
  const home = homes.find((one) => one.id === chosen) ?? homes.find((one) => connectionOf(one, there ?? [])) ?? homes[0]!
  return (
    <WhereDocumentsCard homes={homes} home={home} onHome={setChosen}>
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => setTurn((n) => n + 1)} />}
      {!problem && !there && <SkeletonRows rows={1} label={t('specs.knowledge.choose.loadingConnections')} />}
      {there && <DocumentsNextStep home={home} connection={connectionOf(home, there)} orgSlug={orgSlug} {...(chooseRef ? { chooseRef } : {})} onChoose={onChoose} />}
    </WhereDocumentsCard>
  )
}

export function WhereDocumentsCard({ homes, home, onHome, children }: { homes: readonly DocumentHome[]; home: DocumentHome; onHome(id: DocumentHomeId): void; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div className="where-documents" data-documents-where={home.id}>
      <div>
        <div className="where-question">
          <CardChoice label={{ text: t('specs.knowledge.where.title') }} value={home.id} options={homes.map((one) => ({ value: one.id, name: t(one.name), hint: t(one.hint) }))} onPick={onHome} />
          <div className="where-next">{children}</div>
        </div>
        <DocumentExample />
      </div>
    </div>
  )
}

export function DocumentsNextStep({ home, connection, orgSlug, chooseRef, onChoose }: { home: DocumentHome; connection: Pick<KnowledgeConnection, 'id' | 'kind'> | null; orgSlug: string; chooseRef?: Ref<HTMLButtonElement>; onChoose(connectionId: string): void }) {
  const { t } = useTranslation()
  const system = t(home.name)
  if (connection && home.id === 'other') return <p data-documents-below="">{t('specs.knowledge.where.otherThere')}</p>
  if (connection) {
    return (
      <>
        <p>{t(home.id === 'network' ? 'specs.knowledge.where.networkThere' : 'specs.knowledge.where.thereIs', { system })}</p>
        <PrimaryButton {...(chooseRef ? { ref: chooseRef } : {})} className="min-h-9 w-fit" onClick={() => onChoose(connection.id)} data-knowledge-connect="">
          {t('specs.knowledge.where.choose')}
        </PrimaryButton>
      </>
    )
  }
  const [kind] = home.kinds
  return (
    <>
      <p>{t(home.notYet, { system })}</p>
      <div>
        <ShellLink href={connectionsPath(orgSlug, kind)} className={`${PRIMARY_BUTTON_CLASS} min-h-9 w-fit`} data-documents-connect={kind}>{t(home.connect, { system })}</ShellLink>
        <a href={guidePath(CONNECTION_GUIDES[kind])} target="_blank" rel="noopener" className="where-guide" data-documents-guide="">
          {t('specs.knowledge.where.guide')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">{t('specs.sources.newTab')}</span>
        </a>
      </div>
    </>
  )
}

/** What a document changes in a spec. Its words are made up, and it says so. */
function DocumentExample() {
  const { t } = useTranslation()
  const id = useId()
  return (
    <aside className="where-example" aria-labelledby={id} data-documents-example="">
      <p>{t('specs.knowledge.where.example.label')}</p>
      <h3 id={id}>{t('specs.knowledge.where.example.title')}</h3>
      <div>
        <small>{t('specs.knowledge.where.example.without')}</small>
        <p>{t('specs.knowledge.where.example.question')}</p>
      </div>
      <ArrowDown aria-hidden="true" className="size-4" />
      <div>
        <small>{t('specs.knowledge.where.example.with')}</small>
        <p>{t('specs.knowledge.where.example.requirement')}</p>
        <blockquote>{t('specs.knowledge.where.example.quote')}</blockquote>
        <small>
          <FileText aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.knowledge.where.example.source')}
        </small>
      </div>
      <p>{t('specs.knowledge.where.example.changes')}</p>
    </aside>
  )
}
