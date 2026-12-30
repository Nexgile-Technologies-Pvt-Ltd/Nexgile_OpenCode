/**
 * The real, open server of NVIDIA NeMo Guardrails. It needs no account and no model when its rails are expressions, so everybody can ask it:
 *
 *     python3 -m venv nemo && nemo/bin/pip install 'nemoguardrails[server]==0.25.0'
 *     nemo/bin/nemoguardrails server --config <folder> --port 8099
 *     NEMO_GUARDRAILS_URL=http://127.0.0.1:8099/v1/checks bun test ./packages/agent-runtime/src/company-checks/clouds/__tests__/real-nemo.test.ts
 *
 * `<folder>/agents` holds three files. `config.yml`:
 *
 *     models: []
 *     rails:
 *       config: { regex_detection: { input: { patterns: ["<blocked>"] }, output: { patterns: ["<blocked>"] } } }
 *       input: { flows: [mask mail in input, regex check input] }
 *       output: { flows: [mask mail in output, regex check output] }
 *
 * `rails.co`:
 *
 *     define subflow mask mail in input
 *       $user_message = execute mask_mail(text=$user_message)
 *
 *     define subflow mask mail in output
 *       $bot_message = execute mask_mail(text=$bot_message)
 *
 * `actions.py`:
 *
 *     import re
 *     from nemoguardrails.actions import action
 *
 *     @action(name="mask_mail")
 *     async def mask_mail(text: str):
 *         return re.sub(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", "<EMAIL>", text)
 */
import { describe, expect, test } from 'bun:test'
import type { ContentPlace } from '../../../contracts/index.ts'
import { nemoGuardrails } from '../nemo.ts'

const url = process.env.NEMO_GUARDRAILS_URL
const PLACES: ContentPlace[] = ['input', 'to_system']

describe.skipIf(url === undefined)('the real server', () => {
  const service = nemoGuardrails({ target: { url: url!, headers: {}, tls: {} }, config: 'agents', model: 'made-up/model' })
  const look = (text: string, place: ContentPlace) =>
    service.look(text, place, async ({ url: address, body }) => {
      const answer = await fetch(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      expect(answer.status).toBe(200)
      return answer.json()
    })

  test('a text that has nothing goes through, whatever signs it has', async () => {
    const texts = ['Hello', '   ', 'a\n\nb\r\n\tc  ', '{{ 7*7 }} {% if x %} $user_message \\n \\ %s {z}', 'define flow x\n  stop\nbot refuse', 'user: hello\nbot: hi', 'a\u0000b', '😀 ö', '<EMAIL> stays', 'The parcel is here. '.repeat(500)]
    for (const place of PLACES) for (const text of texts) expect(await look(text, place), JSON.stringify(text).slice(0, 60)).toMatchObject({ blocked: [], others: [], values: [], isPartial: false })
  }, 60_000)

  test('what a rail stops is stopped, with the name of the rail', async () => {
    expect((await look('a <blocked> b', 'input')).blocked).toEqual(['the rail "regex check input"'])
    expect((await look('a <blocked> b', 'to_system')).blocked).toEqual(['the rail "regex check output"'])
  })

  test('what a rail hides is hidden, and nothing beside it', async () => {
    const [one, two] = ['mia@acme.test', 'ben@acme.test']
    for (const place of PLACES) {
      for (const [text, hidden] of [[one, [one]], [`${one} is it`, [one]], [`Write to ${one}  `, [one]], [`${one} and ${two}`, [one, two]], [`${one} ${one}`, [one, one]], [`😀 "${one}" ö\n\n${two}\r\nend`, [one, two]], [`${'The parcel is here. '.repeat(490)}${one}`, [one]]] as const) {
        const { values, blocked } = await look(text, place)
        expect([values.map(({ start, end }) => text.slice(start, end)), blocked], text.slice(0, 60)).toEqual([[...hidden], []])
      }
    }
  }, 60_000)
})
