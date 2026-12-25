/** The settings on the page docs/agents/models.md are read as a customer would copy them. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { networkSettings } from '../../http/index.ts'
import { readModelSettings } from '../settings.ts'

test('the example of the page is valid, and shows every kind', () => {
  const page = readFileSync(join(import.meta.dir, '../../../../../docs/agents/models.md'), 'utf8')
  const example = Bun.YAML.parse(/```yaml\n([\s\S]*?)```/.exec(page)![1]!) as { network: unknown; models: { connections: Record<string, { kind: string }> } }
  expect(networkSettings.safeParse(example.network).success).toBe(true)
  expect(readModelSettings(example.models)).toMatchObject({ ok: true })
  expect(Object.values(example.models.connections).map((one) => one.kind).sort()).toEqual(['amazon-bedrock', 'anthropic', 'azure-openai', 'google-vertex', 'openai-compatible'])
})
