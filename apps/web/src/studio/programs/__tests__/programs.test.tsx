/**
 * The page "Studio for programs" (OPN-1) without a browser: its address, the rights that are ticked for each role, the words for what only
 * people do, and the examples. In the browser: apps/web/e2e/studio/programs.e2e.ts. That the files for a build server are right:
 * packages/platform-client/test/build-server.test.ts.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { GUARD_GUIDE, guardExample, INSTALL_LINES, isProgramLibrary, LIBRARY_REGISTRIES, memoryExample, PROGRAM_LIBRARIES, PROGRAM_LIBRARIES_FILES, PROGRAM_LIBRARY_NAMES, programExample } from '@nexgile/agent-spec/program-libraries'
import { ORG_ROLES, STUDIO_PEOPLE_ONLY, STUDIO_SCOPES, StudioSent, type OrgRole, type StudioScope } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioProgramsPath } from '../../paths'
import { ANSWER, EXAMPLES, FILES, isExample, requestWith, studioAddress, VALUES } from '../examples'
import { Checks } from '../Checks'
import { Libraries, LibraryVersions } from '../Libraries'
import { BuildServer, Rights } from '../ProgramsPage'
import { textOf } from '../../../specs/__tests__/fixtures'
import { chosenRights, OPENS, PEOPLE_ONLY, rightsInAddress } from '../rights'

setupI18n()
const words = en as Record<string, string>
const show = (view: ReactElement) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{view}</I18nextProvider>)
const ADDRESS = studioAddress('https://studio.acme.test', '0198a000-0000-7000-8000-000000000001')

test('the address of the page', () => {
  expect(studioProgramsPath('a b')).toBe('/o/a%20b/studio/programs')
  expect(['programs', 'programs/', 'programs/x', 'Programs'].map((rest) => matchStudioRoute(rest).page)).toEqual(['programs', 'programs', 'notFound', 'notFound'])
})

describe('the rights', () => {
  test('ticked at first: to read and to write, as far as the role allows it', () => {
    expect(Object.fromEntries(ORG_ROLES.map((role) => [role, chosenRights('', { role })]))).toEqual({
      owner: ['studio:read', 'studio:write'], admin: ['studio:read', 'studio:write'], editor: ['studio:read', 'studio:write'], viewer: ['studio:read'],
    })
  })
  test('the address names them, and never gives one that the role does not have', () => {
    const cases: [string, OrgRole, StudioScope[]][] = [
      ['?rights=read,release', 'editor', ['studio:read', 'studio:release']], ['?rights=release,read', 'editor', ['studio:read', 'studio:release']], ['?rights=', 'owner', []],
      ['?rights=read,write,release', 'viewer', ['studio:read']], ['?rights=org:read,studio:write,all', 'owner', []], ['?example=gitlab', 'editor', ['studio:read', 'studio:write']],
    ]
    for (const [search, role, rights] of cases) expect([search, role, chosenRights(search, { role })]).toEqual([search, role, rights])
    for (const rights of [[], ['studio:release'], [...STUDIO_SCOPES]] as StudioScope[][]) expect(chosenRights(`?rights=${rightsInAddress(rights)}`, { role: 'owner' })).toEqual(rights)
  })
  test('each right and each thing that only people do has words of its own', () => {
    expect(PEOPLE_ONLY.map(([why]) => why)).toEqual([...STUDIO_PEOPLE_ONLY])
    const said = [...Object.values(OPENS), ...PEOPLE_ONLY.map(([, key]) => key)].map((key) => words[key])
    expect(said.every(Boolean)).toBe(true)
    // without the company map nothing names it
    const without = textOf(show(<Rights isMapOn={false} who={{ role: 'viewer' }} chosen={[]} onChoose={() => {}} tokens={null} />))
    expect([/company map/i.test(without), /company map/i.test(textOf(show(<Rights isMapOn who={{ role: 'viewer' }} chosen={[]} onChoose={() => {}} tokens={null} />)))]).toEqual([false, true])
    expect(new Set(said).size).toBe(STUDIO_SCOPES.length + STUDIO_PEOPLE_ONLY.length)
  })
  test('what the role does not allow is locked, and says why', () => {
    const html = show(<Rights isMapOn who={{ role: 'viewer' }} chosen={['studio:read']} onChoose={() => {}} tokens={null} />)
    const boxes = [...html.matchAll(/<input[^>]*>/g)].map(([box]) => [box.includes('checked=""'), box.includes('disabled=""')])
    expect(boxes).toEqual([[true, false], [false, true], [false, true]])
    expect(html.match(/data-programs-locked/g)).toHaveLength(2)
    expect(show(<Rights isMapOn who={{ role: 'editor' }} chosen={[]} onChoose={() => {}} tokens={null} />)).not.toContain('data-programs-locked')
  })
})

describe('the examples', () => {
  test('each has a tab, and shows its file as it is', () => {
    expect(['request', 'azure', null, '', 'toString'].map(isExample)).toEqual([true, true, false, false, false])
    for (const open of EXAMPLES) {
      const html = show(<BuildServer address={ADDRESS} open={open} onOpen={() => {}} />)
      expect([open, html.match(/role="tab"/g)?.length, html.match(/aria-selected="true"/g)?.length]).toEqual([open, EXAMPLES.length, 1])
      expect(html).toContain(ADDRESS)
    }
    for (const name of Object.values(VALUES)) expect(Object.values(FILES).every(({ text }) => text.includes(name))).toBe(true)
    for (const { path, text } of Object.values(FILES)) expect([path, text.length > 500, text.endsWith('\n')]).toEqual([path, true, true])
  })
  test('the answer is what the platform sends, and the request is that of the documents', () => {
    const [status, ...json] = ANSWER.split('\n')
    expect(status).toBe('201')
    const shown = JSON.parse(json.join('\n')) as Record<string, Record<string, unknown>>
    for (const name of Object.keys(shown)) expect(Object.keys(StudioSent.shape)).toContain(name)
    expect(StudioSent.shape.check.parse(shown.check)).toMatchObject(shown.check!)
    const page = readFileSync(join(import.meta.dir, '../../../../../../docs/agents/build-server.md'), 'utf8')
    for (const line of requestWith(ADDRESS).split('\n').slice(1).filter(Boolean)) {
      const part = line.replace(/ \\$/, '').trim().replace('$ID', '$PROJECT')
      expect([part, page.includes(part)]).toEqual([part, true])
    }
  })
})

describe('the libraries for programs that start runs (OPN-5)', () => {
  const plain = (text: string) => text.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&')
  test('each language has a tab, and shows its example whole', () => {
    expect(['python', 'csharp', 'ruby', null, '', 'toString'].map(isProgramLibrary)).toEqual([true, true, false, false, false, false])
    for (const open of PROGRAM_LIBRARIES) {
      const html = plain(show(<Libraries open={open} onOpen={() => {}} />))
      expect([open, html.match(/role="tab"/g)?.length, html.match(/aria-selected="true"/g)?.length]).toEqual([open, PROGRAM_LIBRARIES.length, 1])
      expect(html).toContain(programExample(open))
      expect(html).toContain(`aria-label="the example for ${PROGRAM_LIBRARY_NAMES[open]}"`)
    }
  })
  test('it says that nothing starts twice, and what the program needs', () => {
    const html = show(<Libraries open="python" onOpen={() => {}} />)
    for (const text of ['Tries again by itself with the same key, so nothing starts twice.', 'NEXGILE_RUNTIME', 'NEXGILE_ACCESS_KEY', 'A token of Studio opens no Runtime.', '/docs/agents/program-libraries.md']) expect(html).toContain(text)
  })
  test('how a program tells agents what it knows stands there only with the part Memory (REM-4)', () => {
    for (const open of PROGRAM_LIBRARIES) {
      expect(plain(show(<Libraries open={open} onOpen={() => {}} />))).not.toContain('memory')
      const html = plain(show(<Libraries open={open} hasMemory onOpen={() => {}} />))
      for (const text of [memoryExample(open), programExample(open), 'Tell agents what your program knows', `aria-label="the example for the memory for ${PROGRAM_LIBRARY_NAMES[open]}"`, 'of the kind “Program for the memory”']) expect(html).toContain(text)
    }
  })
  test('while no registry has one it names none, and shows the way with a file', () => {
    for (const open of PROGRAM_LIBRARIES) {
      const html = plain(show(<Libraries open={open} releases={[]} onOpen={() => {}} />))
      expect(html).toContain('It is on no public registry yet.')
      expect(html).toContain(`href="${PROGRAM_LIBRARIES_FILES}"`)
      expect(html).not.toMatch(/pip install|npm install|dotnet add|com\.nexgile:/)
    }
    expect(show(<LibraryVersions releases={[]} />)).toBe('')
  })
  test('with libraries at the registries it shows the one line of each, where it comes from, and which goes with which Runtime (RDY-5)', () => {
    const releases = [{ version: '1.8.0' }, { version: '1.7.2' }, { version: '1.6.1', wrong: 'It loses the <key>.' }]
    for (const open of PROGRAM_LIBRARIES) {
      const html = plain(show(<Libraries open={open} releases={releases} onOpen={() => {}} />))
      expect(html.replaceAll(/<[^>]+>/g, '')).toContain(INSTALL_LINES[open]('1.8.0'))
      for (const text of ['1.8.0 is the newest', `From ${LIBRARY_REGISTRIES[open]}, built from our sources with a proof`, 'No internet here?', `href="${PROGRAM_LIBRARIES_FILES}"`, `aria-label="Copy the line for ${PROGRAM_LIBRARY_NAMES[open]}"`]) expect(html).toContain(text)
      expect(html).not.toContain('It is on no public registry yet.')
    }
    const rows = [...show(<LibraryVersions releases={releases} />).matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell!.replaceAll(/<[^>]+>/g, '|').replaceAll(/^\|+|\|+$/g, '')))
    expect(rows).toEqual([['Library', 'Runtime', 'State'], ['1.8', '1.7 to 1.9', 'newest'], ['1.7', '1.6 to 1.8', 'supported'], ['1.6.1', '', 'marked as wrong||It loses the &lt;key&gt;.']])
  })
})

test('the checks for a program with a model of its own: the request as the Console has it, where its policy and its key are made, and the guide (GRD-6)', () => {
  const html = show(<Checks />)
  expect([...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map(([, name]) => name)).toEqual(['cURL', 'Python', 'TypeScript', 'Java', 'C#'])
  expect(html.replaceAll('&quot;', '"').replaceAll('&#x27;', "'")).toContain(guardExample('curl', 'prompt'))
  for (const text of ['Checks for a program with a model of its own', 'Console of the area', `href="${GUARD_GUIDE}"`]) expect(html).toContain(text)
})
