/** WIS-4: which call of an agent is a question to a database; the opening itself is walked in `apps/web/e2e/cowork-databases-chat.e2e.ts`. */
import { expect, test } from 'bun:test'
import { isDatabaseQuestion } from '../useDatabasePanelOpening'

test('a question to a database, however the agent writes the tool', () => {
  for (const name of ['mcp__session__database_ask', 'database_ask', 'mcp__session__data_ask', 'data_ask']) expect(isDatabaseQuestion(name)).toBe(true)
  for (const name of ['mcp__session__database_list', 'mcp__session__database_estimate', 'mcp__shop__my_database_ask', 'mcp__shop__my_data_ask', 'mcp__session__company_map_search', 'database_ask_later', 'Bash']) expect(isDatabaseQuestion(name)).toBe(false)
})
