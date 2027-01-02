import { useTranslation } from 'react-i18next'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PermissionRequest as PermissionRequestType } from '../../../../../shared/types'
import type { PermissionResponse } from './types'
import {
  DECISION_ACTION,
  DecisionActions,
  DecisionBody,
  DecisionCard,
  DecisionDetails,
  DecisionFoot,
  DecisionHeader,
  DecisionPreview,
  DecisionSpacer,
} from './DecisionCard'

interface SkillCommandsRequestProps {
  request: PermissionRequestType
  onResponse: (response: PermissionResponse) => void
  unstyled?: boolean
}

/**
 * A folder's skill or command asks to run its `!` commands (SKL-07), as in the Coding Agent's
 * `SkillCommandsCard`: every command in full, since the person approves exactly these, a line that
 * only they can, and **Run these commands for this skill** / **Not now**.
 */
export function SkillCommandsRequest({ request, onResponse, unstyled = false }: SkillCommandsRequestProps) {
  const { t } = useTranslation()
  const commands = request.skillCommands ?? (request.command ? [request.command] : [])
  const of = request.skillCommandsOf === 'command' ? 'command' : 'skill'
  const name = request.skillName ?? ''

  return (
    <DecisionCard tone="info" standalone={!unstyled} data-testid="skill-commands-card">
      <DecisionBody>
        <DecisionHeader tone="info" icon={<SquareTerminal />} title={t(`chat.skillCommands.${of}.asks`, { name, count: commands.length })} />
        <DecisionDetails>
          <DecisionPreview className="max-h-40">
            <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
              {commands.map((command, index) => (
                <li key={index} data-testid="skill-command" className="text-foreground">{writtenOut(command)}</li>
              ))}
            </ol>
          </DecisionPreview>
        </DecisionDetails>
      </DecisionBody>

      <DecisionActions>
        <Button
          variant="primary"
          size="lg"
          className={DECISION_ACTION}
          data-testid="skill-commands-approve"
          onClick={() => onResponse({ type: 'permission', allowed: true, alwaysAllow: false })}
        >
          {t(`chat.skillCommands.${of}.approve`)}
        </Button>
        <DecisionSpacer />
        <Button
          variant="ghost"
          size="lg"
          className={DECISION_ACTION}
          data-testid="skill-commands-not-now"
          onClick={() => onResponse({ type: 'permission', allowed: false, alwaysAllow: false })}
        >
          {t('chat.skillCommands.notNow')}
        </Button>
      </DecisionActions>

      <DecisionFoot>{t(`chat.skillCommands.${of}.personOnly`)}</DecisionFoot>
    </DecisionCard>
  )
}
