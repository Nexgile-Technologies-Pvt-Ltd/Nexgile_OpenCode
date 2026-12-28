/** Where no design describes the system yet (MAP-2): the ways to a first map, for the people who may write it. */
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Map as MapIcon, Plus, Sparkles, type LucideIcon } from 'lucide-react'
import { flagsStore, useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { chatStoreFor, type PickedFile } from '../agent/chat/store'
import { openChatWithSkill } from '../tests/draft-with-agent'

const PAPER_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_attachments'] as const
/** What the agent can look at. */
const PHOTO_TYPES = 'image/png,image/jpeg,image/webp,image/gif'

export interface EmptyMapProps {
  orgId: string
  projectId: string
  /** Null for somebody who may only read. */
  onFromCode: (() => void) | null
  isReading: boolean
  onNewPart: (() => void) | null
  /** The agent is there for this person and this project. */
  hasAgent: boolean
  /** There are design documents, none of which describes a part. */
  onText: (() => void) | null
}

export function EmptyMap({ orgId, projectId, onFromCode, isReading, onNewPart, hasAgent, onText }: EmptyMapProps) {
  const { t } = useTranslation()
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
  return (
    <section className="map-empty" aria-labelledby="map-empty-title" data-map-empty="">
      <MapIcon aria-hidden="true" className="map-empty-sign" />
      <h2 id="map-empty-title">{t('specs.designMap.empty.title')}</h2>
      <p>{t(onFromCode ? 'specs.designMap.empty.intro' : 'specs.designMap.empty.introReader')}</p>
      {onFromCode && (
        <ul>
          {way('code', Sparkles, t('specs.designMap.empty.fromCode'), t('specs.designMap.empty.fromCodeHint'), onFromCode, isReading)}
          {withPaper && way('paper', Camera, t('specs.designMap.empty.paper'), t('specs.designMap.empty.paperHint'), () => chooser.current?.click())}
          {onNewPart && way('part', Plus, t('specs.designMap.empty.part'), t('specs.designMap.empty.partHint'), onNewPart)}
        </ul>
      )}
      {onText && <button type="button" className="map-tree-all" onClick={onText} data-map-start="text">{t('specs.designMap.empty.text')}</button>}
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
    </section>
  )
}
