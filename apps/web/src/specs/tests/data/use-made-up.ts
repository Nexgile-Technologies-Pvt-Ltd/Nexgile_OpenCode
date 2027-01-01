/**
 * **Made up** begins with the agent (OLD-8): the person says in the dialog what the rows should test, and **Ask the agent** asks: the drawer
 * opens on a new chat in which the request is on its way (`askAtOnce` says when it waits in the box after all). The agent reads the rules and
 * writes the plan (`propose_test_data`); the draft that comes out stands on the page Test data.
 */
import { useTranslation } from 'react-i18next'
import { useFlag } from '../../../shell/flags'
import { askAtOnce } from '../../agent/ask-at-once'
import { TEST_DATA_FLAG } from './model'

export function useMadeUp(orgId: string, projectId: string): { isOn: boolean; ask(what: string, from?: Element | null): void } {
  const { t } = useTranslation()
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  const tests = useFlag('specs.tests', orgId)
  const data = useFlag(TEST_DATA_FLAG, orgId)
  const isOn = chat && writes && tests && data
  return {
    isOn,
    ask: (what, from) => void askAtOnce({ orgId, projectId, request: t('specs.tests.data.ask.request', { what }), source: null, context: null, ...(from === undefined ? {} : { from }) }),
  }
}
