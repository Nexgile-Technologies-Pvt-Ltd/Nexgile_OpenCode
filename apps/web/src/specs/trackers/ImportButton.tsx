/**
 * **Import with the agent** (JSY-1.2): opens Ask the agent on a new chat with the request for this project filled in
 * and the project's copy of the skill **Import from Jira or old documents** chosen. Nothing is sent: the person reads the
 * request and sends it. It names the address too: two trackers can have a project with the same key.
 *
 * Shown to people who may create work items, once tickets are copied, while the switches it needs are on.
 */
import { useRef, useState } from 'react'
import type { SpecProjectDetail, Tracker } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { projectAllows } from '../permissions'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { canImport, IMPORT_FLAGS, IMPORT_FROM_JIRA_SOURCE } from './mapping-model'
import { useTrackerWords } from './words'

export function ImportButton({ orgId, project, tracker }: { orgId: string; project: Pick<SpecProjectDetail, 'id' | 'allowed'>; tracker: Pick<Tracker, 'kind' | 'key' | 'name' | 'address' | 'tickets'> }) {
  const { t } = useTrackerWords(tracker.kind)
  const on = [useFlag(IMPORT_FLAGS[0], orgId), useFlag(IMPORT_FLAGS[1], orgId), useFlag(IMPORT_FLAGS[2], orgId), useFlag(IMPORT_FLAGS[3], orgId)].every(Boolean)
  const [noSkill, setNoSkill] = useState(false)
  const running = useRef(false)
  if (!on || !canImport(tracker) || !projectAllows(project, 'workItem.write')) return null

  async function open(from: Element) {
    if (running.current) return
    running.current = true
    setNoSkill(false)
    try {
      setNoSkill((await openChatWithSkill({ orgId, projectId: project.id, request: t('specs.trackers.import.request', { key: tracker.key, address: tracker.address }), source: IMPORT_FROM_JIRA_SOURCE, from })) === 'noSkill')
    } finally {
      running.current = false
    }
  }

  return (
    <>
      <SecondaryButton className="min-h-9 w-fit !px-3 !text-label-sm" aria-label={t('specs.trackers.import.buttonOf', { project: tracker.name })} onClick={(event) => void open(event.currentTarget)} data-tracker-import="">
        {t('specs.trackers.import.button')}
      </SecondaryButton>
      {noSkill && <p role="status" className="basis-full text-label-sm wrap-anywhere" data-tracker-import-no-skill="">{t('specs.trackers.import.noSkill')}</p>}
    </>
  )
}
