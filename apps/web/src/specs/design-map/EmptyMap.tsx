/**
 * Where no design describes the system yet (MAP-2): the ways to a first map, for the people who may write it. A project without a design
 * document says what this place is for, as every empty place does (HLP-3), and offers a draft from a requirement first.
 */
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, FolderGit2, Map as MapIcon, Plus, Sparkles, type LucideIcon } from 'lucide-react'
import type { DesignMap, SpecProjectDetail } from '@nexgile/platform-client'
import { photoEndings } from '../../host/files/photos'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { flagsStore, useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { chatStoreFor, type PickedFile } from '../agent/chat/store'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { PlaceAfterRequirement } from '../help/PlaceAfterRequirement'
import { PlaceTip } from '../help/PlaceTip'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WaitingLinks } from './FromCode'

const PAPER_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_attachments'] as const
/** What the agent can look at. */
const PHOTO_TYPES = `image/png,image/jpeg,image/webp,image/gif${photoEndings()}`

export interface EmptyMapProps {
  at: { orgSlug: string; projectKey: string }
  /** The whole map can be there already, as suggestions that nobody answered. */
  waiting: DesignMap['waiting']
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** The agent drafts a design from a requirement; null where it may not. */
  onDraft: (() => unknown) | null
  /** Null for somebody who may only read. */
  onFromCode: (() => void) | null
  isReading: boolean
  onNewPart: (() => void) | null
  /** The agent is there for this person and this project. */
  hasAgent: boolean
  /** There are design documents, none of which describes a part. */
  onText: (() => void) | null
  /** WLK-1: so many designs of features stand there; each of them names the parts that it needs, and the agent can put them together. */
  ofFeatures: number
}

export function EmptyMap({ at, waiting, org, project, client, onDraft, onFromCode, isReading, onNewPart, hasAgent, onText, ofFeatures }: EmptyMapProps) {
  const { t } = useTranslation()
  const { orgId } = org
  const projectId = project.id
  const chooser = useRef<HTMLInputElement>(null)
  useFlag(PAPER_FLAGS[0], orgId)
  const withPaper = onFromCode !== null && hasAgent && PAPER_FLAGS.every((flag) => flagsStore.isOn(orgId, flag))
  /** The chat opens with the photo and the request in its box; the person sends it. */
  const toAgent = async (photos: readonly PickedFile[], from: Element | null) => {
    await openChatWithSkill({ orgId, projectId, request: t('specs.designMap.empty.paperRequest'), source: null, from })
    await chatStoreFor(platform, { orgId, projectId }).addFiles(photos)
  }
  const way = (id: string, Icon: LucideIcon, words: string, hint: string, onPress: () => void, isBusy = false): ReactNode => (
    <li>
      <button type="button" onClick={onPress} aria-disabled={isBusy} data-map-start={id}>
        <Icon aria-hidden="true" />
        <span><b>{words}</b><span>{hint}</span></span>
      </button>
    </li>
  )
  const photoChooser = (
    <input
      ref={chooser}
      type="file"
      accept={PHOTO_TYPES}
      multiple
      hidden
      aria-label={t('specs.designMap.empty.paper')}
      onChange={(event) => {
        const photos = [...(event.target.files ?? [])]
        event.target.value = ''
        if (photos.length > 0) void toAgent(photos, document.querySelector('[data-map-start="paper"]'))
      }}
      data-map-photo=""
    />
  )
  const takePhoto = () => chooser.current?.click()
  if (!onText) return (
    <div data-map-empty="">
      <PlaceAfterRequirement
        place="design"
        org={org}
        project={project}
        client={client}
        ways={[
          onDraft && { label: t('specs.help.empty.designs.draft'), onPress: onDraft, data: { 'data-map-start': 'draft' } },
          onFromCode && { label: t('specs.designMap.empty.fromCode'), onPress: onFromCode, data: { 'data-map-start': 'code' } },
          withPaper && { label: t('specs.designMap.empty.paper'), onPress: takePhoto, data: { 'data-map-start': 'paper' } },
          onNewPart && { label: t('specs.designMap.empty.part'), onPress: onNewPart, data: { 'data-map-start': 'part' } },
        ]}
      />
      {photoChooser}
    </div>
  )
  const count = waiting.reduce((n, w) => n + w.count, 0)
  return (
    <>
      <PlaceTip />
      <section className="map-empty" aria-labelledby="map-empty-title" data-map-empty="">
        <MapIcon aria-hidden="true" className="map-empty-sign" />
        <h2 id="map-empty-title">{t(count > 0 ? 'specs.designMap.empty.waitingTitle' : 'specs.designMap.empty.title')}</h2>
        {count > 0
          ? (
              <div className="map-empty-waiting" data-map-waiting={count}>
                <p>{t('specs.designMap.empty.waiting', { count })}</p>
                <WaitingLinks waiting={waiting} at={at} />
                {onFromCode && <p>{t('specs.designMap.empty.waitingOr')}</p>}
              </div>
            )
          : <p>{t(onFromCode ? 'specs.designMap.empty.intro' : 'specs.designMap.empty.introReader')}</p>}
        {onFromCode && (
          <ul>
            {ofFeatures > 0 && hasAgent && way('designs', Sparkles, t('specs.designMap.empty.designs'), t('specs.designMap.empty.designsHint', { count: ofFeatures }), () => void openChatWithSkill({ orgId, projectId, request: t('specs.designMap.empty.designsRequest'), source: null, from: document.querySelector('[data-map-start="designs"]') }))}
            {way('code', ofFeatures > 0 && hasAgent ? FolderGit2 : Sparkles, t('specs.designMap.empty.fromCode'), t('specs.designMap.empty.fromCodeHint'), onFromCode, isReading)}
            {withPaper && way('paper', Camera, t('specs.designMap.empty.paper'), t('specs.designMap.empty.paperHint'), takePhoto)}
            {onNewPart && way('part', Plus, t('specs.designMap.empty.part'), t('specs.designMap.empty.partHint'), onNewPart)}
          </ul>
        )}
        <button type="button" className="map-tree-all" onClick={onText} data-map-start="text">{t('specs.designMap.empty.text')}</button>
        {photoChooser}
      </section>
    </>
  )
}
