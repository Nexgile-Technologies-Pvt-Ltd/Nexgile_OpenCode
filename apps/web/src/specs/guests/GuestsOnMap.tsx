/** Whether the guests of a project read what a word of the company map means (USE-5, docs/specs/guests.md#words-of-the-company-map). Nothing of it is here while the map is switched off. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useSetFlag } from '../../shell/flags'
import { SettingSwitch } from '../components/SettingSwitch'
import { SpecsProblemNotice } from '../components/parts'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export function GuestsOnMap({ orgId, project, client }: { orgId: string; project: SpecProjectDetail; client: SpecsClient }) {
  const isOn = useSetFlag('cloud.company_map', orgId)
  return isOn ? <Inside orgId={orgId} project={project} client={client} /> : null
}

function Inside({ orgId, project, client }: { orgId: string; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const projectId = project.id
  const order = useAnswerOrder()
  /** Null: not read yet, or the server has no such setting. */
  const [guests, setGuests] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const load = useCallback(async () => {
    const isNewest = order.ask()
    try {
      const { companyMap } = await client.call('specs.projects.settings', { params: { orgId, projectId } })
      if (isNewest()) setGuests(companyMap?.guests ?? null)
    } catch (error) {
      if (isNewest()) setProblem(specsProblem(error))
    }
  }, [client, order, orgId, projectId])
  useEffect(() => void load(), [load])
  useChangedSettings(orgId, projectId, ['specs.company_map.settings_changed'], () => void load())

  const change = async (on: boolean) => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    setGuests(on)
    try {
      const { companyMap } = await client.call('specs.projects.updateSettings', { params: { orgId, projectId }, body: { companyMap: { guests: on } } })
      order.changed()
      setGuests(companyMap?.guests ?? null)
    } catch (error) {
      setGuests(!on)
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <SpecsProblemNotice problem={problem} />
      {guests !== null && <SettingSwitch id={id} mark={{ 'data-guests-map': String(guests) }} on={guests} label={t('specs.guests.map.label')} hint={t('specs.guests.map.hint')} disabled={busy || !projectAllows(project, 'project.manage')} onChange={(on) => void change(on)} />}
    </>
  )
}
