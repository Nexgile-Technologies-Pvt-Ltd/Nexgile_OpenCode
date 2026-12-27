/**
 * What the agent may do in a system that is connected over MCP: the tools its server has, each with a switch. One that says it
 * writes has none and stays off; one that does not say what it does is off until somebody turns it on here.
 *
 * It opens by itself after the system was connected (`isNew`), where the tools that only read are on already.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeConnection, KnowledgeConnectionTool } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { saveSettings } from '../merge-settings'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, type ConnectionProblem } from './connection-model'
import { ToolWords } from './ConnectionParts'

/** The names of the tools that are on. */
export const toolsOn = (tools: readonly KnowledgeConnectionTool[]): string[] => tools.flatMap((tool) => (tool.on ? [tool.name] : []))

/** The list with one of them switched; one that writes stays as it is. */
export const switched = (tools: readonly KnowledgeConnectionTool[], name: string, on: boolean): KnowledgeConnectionTool[] => tools.map((tool) => (tool.name === name && tool.does !== 'writes' ? { ...tool, on } : tool))

export function ConnectionToolsDialog({ connection, isNew = false, onSaved, onClose }: { connection: KnowledgeConnection; isNew?: boolean; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [before] = useState(() => connection.tools ?? [])
  const [tools, setTools] = useState(before)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const running = useRef(false)

  async function save() {
    if (running.current) return
    const [mine, base] = [toolsOn(tools), toolsOn(before)]
    if (mine.join('\n') === base.join('\n')) return onSaved(connection)
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { connection: saved } = await saveSettings({ tools: mine }, { tools: base }, (next, expected) =>
        platform.call('specs.knowledgeConnections.update', { params: { orgId, connectionId: connection.id }, body: { ...next, expected } }))
      onSaved(saved)
    } catch (error) {
      const found = connectionProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem(found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="connection-tools"
      wide
      scrollBody
      title={t(isNew ? 'web.settings.connections.mcp.connectedTitle' : 'web.settings.connections.mcp.chooseTitle', { name: connection.name })}
      description={<p>{t('web.settings.connections.mcp.chooseHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} data-tools-save="">{t(busy ? 'web.settings.connections.saving' : 'web.settings.connections.save')}</PrimaryButton>
        </>
      }
    >
      <ul aria-label={t('web.settings.connections.mcp.tools')} className="flex flex-col divide-y divide-border rounded-md border border-border">
        {tools.map((tool, i) => {
          const at = `${id}-${i}`
          return (
            <li key={tool.name} className="flex items-center justify-between gap-4 px-3 py-2 text-label-sm" data-tool={tool.name}>
              <ToolWords tool={tool} id={at} />
              {tool.does === 'writes'
                ? <span className="shrink-0 text-secondary">{t('web.settings.connections.mcp.staysOff')}</span>
                : (
                    <SettingsSwitch
                      checked={tool.on}
                      disabled={busy}
                      aria-labelledby={at}
                      aria-describedby={`${tool.description ? `${at}-about ` : ''}${at}-does`}
                      onChange={event => setTools(switched(tools, tool.name, event.target.checked))}
                    />
                  )}
            </li>
          )
        })}
      </ul>
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
