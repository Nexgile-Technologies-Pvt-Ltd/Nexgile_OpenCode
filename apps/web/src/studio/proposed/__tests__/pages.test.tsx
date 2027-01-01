/** The small parts of the page with tests from real cases (QUA-3) as HTML. In the browser: apps/web/e2e/studio/proposed.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioCaseTestInfo } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { Overview } from '../../tests/Overview'
import { AT, OLIVIA, tests } from '../../tests/__tests__/made-up'
import { placeOf } from '../../tests/place'
import { testsProblem } from '../../tests/problems'
import { Decided, StateMark } from '../ProposedPage'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll(/\s+/g, ' ').trim()

const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }

describe('what is said about a proposed test', () => {
  const decided = { by: OLIVIA, at: AT }
  const say = (info: Pick<StudioCaseTestInfo, 'decided' | 'taken'>) => words(html(<Decided info={info} />))

  test('who decided, when, and where the test is now', () => {
    expect(say({ decided: null, taken: null })).toBe('')
    expect(say({ decided, taken: null })).toMatch(/^Olivia Owner declined it on .*2\d.*\.$/)
    expect(say({ decided, taken: { path: 'tests/lamp.yaml', version: 1_200 } })).toMatch(/^Olivia Owner took it over on .+\. In version 1,200 it is the file tests\/lamp\.yaml\.$/)
    // whoever it was has left
    expect(say({ decided: { ...decided, by: null }, taken: null })).toMatch(/^Somebody who is not here any more declined it on /)
    expect(say({ decided: { ...decided, by: { ...OLIVIA, token: 'nightly' } as never }, taken: null })).toContain('Olivia Owner (with the token “nightly”)')
  })
  test('a mark says the state with a word, and nothing while the test waits', () => {
    expect(html(<StateMark state="open" />)).toBe('')
    expect(words(html(<StateMark state="taken" />))).toBe('Taken over')
    expect(words(html(<StateMark state="declined" />))).toBe('Declined')
  })
  test('a decision that came too late is said in words', () => {
    const problem = testsProblem(i18n.t, Object.assign(new Error('x'), { code: 'conflict', status: 409, details: { reason: 'taken' } }))
    expect(problem).toEqual({ text: 'Somebody has taken this test over already. To take it out again, delete its file in the project.' })
  })
})

test('the page with all tests leads there only while the switch is on', () => {
  const show = (hasQuality: boolean) => html(<Overview {...{ client, params }} hrefOf={(to) => `/tests?${JSON.stringify(to)}`} checkHref={(entry) => `/map?entry=${entry}`} runHref="/releases" onMove={() => {}} heading={{ current: null }} place={placeOf('')} version={3} tests={tests({})} mayEdit classSteps={0} hasQuality={hasQuality} onChanged={() => {}} onReload={async () => {}} />)
  expect(show(true)).toContain('data-to-proposed')
  expect(words(show(true))).toContain('Tests from real cases')
  expect(show(false)).not.toMatch(/data-to-proposed|data-proposed-waiting|data-to-judges/)
})
