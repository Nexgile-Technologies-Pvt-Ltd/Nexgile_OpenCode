/** The files for build servers (OPN-1): what people copy has to be right. That the script does its work: `studio/programs/__tests__/script.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GENERATED_PATH, generatedBuildServer } from '../scripts/build-server.ts'

const FOLDER = join(import.meta.dir, '../build-server')
const read = (name: string): string => readFileSync(join(FOLDER, name), 'utf8')
const script = read('send-to-studio.sh')
/** The settings that the script says it has. */
const SETTINGS = new Set([...script.matchAll(/^# (STUDIO_[A-Z]+) /gm)].map(([, name]) => name!))
const CALL = /^sh ci\/send-to-studio\.sh agents\/refunds "(\S+)" "\$(\w+)"$/

test('the folder has the script and one example for each build server', () => {
  expect(readdirSync(FOLDER).sort()).toEqual(['azure-pipelines.yml', 'github-actions.yml', 'gitlab-ci.yml', 'send-to-studio.sh'])
  // bun packages/platform-client/scripts/build-server.ts
  expect(readFileSync(GENERATED_PATH, 'utf8')).toBe(generatedBuildServer())
})

describe('the script', () => {
  test('is right for a plain shell, and names every setting that it reads', () => {
    expect(Bun.spawnSync(['sh', '-n', join(FOLDER, 'send-to-studio.sh')]).exitCode).toBe(0)
    expect(new Set([...script.matchAll(/\$\{?(STUDIO_[A-Z]+)/g)].map(([, name]) => name!))).toEqual(SETTINGS)
    expect(script).not.toMatch(/\[\[ |\bfunction |\blocal |<\(/)
  })

  test('never puts the token into the command line of a program', () => {
    const uses = script.split('\n').filter((line) => line.includes('$STUDIO_TOKEN') && !line.startsWith('#'))
    expect(uses).toEqual([`printf 'Authorization: Bearer %s\\n' "$STUDIO_TOKEN" > "$here/token"`])
  })
})

test('the page of the documents shows each example as it is in the folder', () => {
  const page = readFileSync(join(FOLDER, '../../../docs/agents/build-server.md'), 'utf8')
  for (const name of ['github-actions.yml', 'gitlab-ci.yml', 'azure-pipelines.yml']) expect([name, page.includes(`\`\`\`yaml\n${read(name)}\`\`\``)]).toEqual([name, true])
})

describe('the examples', () => {
  const github = Bun.YAML.parse(read('github-actions.yml')) as any
  const gitlab = Bun.YAML.parse(read('gitlab-ci.yml')) as any
  const azure = Bun.YAML.parse(read('azure-pipelines.yml')) as any

  test('GitHub Actions: a push sends it and a pull request only checks it, one after the other, and nothing of an event stands in the command', () => {
    const { studio } = github.jobs
    const step = studio.steps.at(-1)
    expect(step.run).toMatch(CALL)
    expect(step.run).not.toContain('${{')
    expect(Object.keys(step.env).filter((name) => name !== 'MESSAGE' && !SETTINGS.has(name))).toEqual([])
    expect(step.env).toMatchObject({ STUDIO_TOKEN: '${{ secrets.STUDIO_TOKEN }}', STUDIO_UNTIL: "${{ github.event_name == 'pull_request' && 'check' || 'release' }}" })
    expect(github).toMatchObject({ permissions: { contents: 'read' }, concurrency: { group: 'studio-refunds-${{ github.ref }}' } })
    expect(github.on).toEqual({ push: { branches: ['main'], paths: ['agents/refunds/**'] }, pull_request: { paths: ['agents/refunds/**'] } })
  })

  test('GitLab: the same, with a job of its own number', () => {
    expect(gitlab.studio.script).toHaveLength(1)
    expect(CALL.exec(gitlab.studio.script[0])?.slice(1)).toEqual(['gitlab-$CI_JOB_ID', 'CI_COMMIT_TITLE'])
    expect(gitlab.studio.rules.map(({ variables }: { variables?: unknown }) => variables)).toEqual([{ STUDIO_UNTIL: 'check' }, undefined])
    expect(gitlab.studio.resource_group).toBe('studio-refunds')
  })

  test('Azure Pipelines: the same, and the secret is named, because it does not come by itself', () => {
    const step = azure.jobs[0].steps.at(-1)
    expect(step.script).toMatch(CALL)
    expect(step.env).toEqual({ STUDIO_TOKEN: '$(STUDIO_TOKEN)', "${{ if eq(variables['Build.Reason'], 'PullRequest') }}": { STUDIO_UNTIL: 'check' } })
    expect(azure.trigger.batch).toBe(true)
  })
})
