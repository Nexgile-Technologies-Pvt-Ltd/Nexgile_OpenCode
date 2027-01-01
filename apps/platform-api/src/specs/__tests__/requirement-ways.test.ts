/**
 * DPH-4: the list of the ways in which agents write requirements (`requirement-ways.ts`) knows every tool that writes, every kind of agent
 * job, every press that starts an answer and every step of a long run. Whoever adds one has to say there whether it writes requirements;
 * `requirement-ways.integration.ts` then asks each way for the rules.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AGENT_CHAT_TASKS, AGENT_JOB_KINDS } from '@nexgile/platform-client'
import { agentChatSkillLines, escapeSkillText } from '@nexgile/shared/specs/agent-chat-prompt'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { fullDepthPartOf, withoutFullDepthPart } from '@nexgile/spec-model/skills/full-depth'
import { SPECS_AGENT_WRITE_TOOLS } from '../../mcp/client-tools.ts'
import { skillWords } from '../agent-chat/skills.ts'
import { JOBS_AND_REQUIREMENTS, REQUIREMENT_WAYS, RUN_STEPS_AND_REQUIREMENTS, TASKS_AND_REQUIREMENTS, TOOLS_AND_REQUIREMENTS, type RequirementWork } from '../requirement-ways.ts'

const SRC = resolve(import.meta.dir, '../..')
const files = new Map([...new Bun.Glob('**/*.ts').scanSync(SRC)].map((f) => f.replaceAll('\\', '/')).filter((f) => !f.includes('__tests__')).sort().map((f) => [f, readFileSync(resolve(SRC, f), 'utf8')]))

/** The names that a file gives its kinds of agent jobs: what `kind` is where the object of one begins. */
function kindsIn(text: string): string[] {
  const named = new Map([...files.values()].flatMap((t) => [...t.matchAll(/export const (\w+) = '([a-z_]+)'/g)].map((m) => [m[1]!, m[2]!] as const)))
  const listed = [...text.matchAll(/\w+_KINDS = \{([^}]+)\}/g)].flatMap((m) => [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!))
  const made = [...text.matchAll(/ = documentKind\('([a-z]+)'\)/g)].map((m) => m[1]!)
  // `kind: NAME,` or `kind,` before what only a kind of job has
  const own = [...text.matchAll(/\bkind(?:: ('?)(\w+)\1)?,\n(?:\s*(?:\/\/|\/?\*).*\n)*\s*(?:automatable|work|takesSources|openFilesOnly|textsOf|authorize|knowledgeProject|async authorize)\b/g)].map((m) => (m[2] === undefined ? null : m[1] ? m[2] : (named.get(m[2]) ?? `? ${m[2]}`)))
  return own.flatMap((kind) => (kind === null ? [...listed, ...made] : [kind]))
}

describe('the list of the ways in which agents write requirements', () => {
  test('names every tool of an answer that writes', () => {
    expect(Object.keys(TOOLS_AND_REQUIREMENTS).sort()).toEqual([...SPECS_AGENT_WRITE_TOOLS].sort())
  })

  test('names every kind of agent job', () => {
    const jobs = [...files].filter(([, text]) => /\bbuildRequest\b/.test(text) && /\bonResult\b/.test(text) && /: AgentJobKind\b/.test(text))
    // each file that has one is read: a new way to write it down is seen here first
    expect(jobs.filter(([, text]) => kindsIn(text).length === 0).map(([file]) => file)).toEqual(['specs/agent-jobs/service.ts'])
    const found = [...new Set(jobs.flatMap(([, text]) => kindsIn(text)))].sort()
    expect(found).toEqual(Object.keys(JOBS_AND_REQUIREMENTS).sort())
    expect(AGENT_JOB_KINDS.filter((k) => !found.includes(k))).toEqual([])
    // it reads the whole program, beside other tests
  }, 30_000)

  test('names every press that starts an answer', () => {
    expect(Object.keys(TASKS_AND_REQUIREMENTS).sort()).toEqual([...AGENT_CHAT_TASKS].sort())
  })

  test('has a way for whatever writes requirements, something that uses each way, and a reason for the rest', () => {
    const all: RequirementWork[] = [TOOLS_AND_REQUIREMENTS, JOBS_AND_REQUIREMENTS, TASKS_AND_REQUIREMENTS, RUN_STEPS_AND_REQUIREMENTS].flatMap((list) => Object.values(list))
    const used = new Set(all.flatMap((w) => (w.does === 'writes' ? w.way : [])))
    expect([...used].sort()).toEqual((Object.keys(REQUIREMENT_WAYS) as Array<keyof typeof REQUIREMENT_WAYS>).sort())
    for (const w of all) if (w.does !== 'writes') expect(w.because).toMatch(/^It .+\.$/)
  })

  test("lets a skill's text go to a model through one function, which leaves its part for full depth out while the switch is off", () => {
    // `skillInstructionsOf` gives the text as it is stored: only what shows or compares it may ask for that
    const asked = [...files].filter(([, text]) => /\bskillInstructionsOf\(/.test(text)).map(([file]) => file)
    expect(asked).toEqual(['specs/agent-chat/skills.ts', 'specs/agent-jobs/document-kinds.ts', 'specs/skill-learning/proposals.ts', 'testing/agent-run.ts'])
  })

  test('no skill is so long that its part for full depth is cut out of a prompt, in a project whose copy is older too', () => {
    const deep = BUILTIN_SKILLS.filter((k) => fullDepthPartOf(k.markdown) !== null)
    expect(deep.map((k) => k.source).sort()).toEqual(['builtin/get-started', 'builtin/reverse-engineering', 'writing-rules/requirements'])
    for (const k of deep) {
      for (const markdown of [k.markdown, withoutFullDepthPart(k.markdown), `${withoutFullDepthPart(k.markdown)}\n## House rules\n\n- Write short sentences.\n`]) {
        const lines = agentChatSkillLines({ id: 'x', name: k.name, title: k.title, instructions: skillWords({ markdown, source: k.source }, true) }, { toolsAvailable: true }).join('\n')
        expect({ skill: k.name, whole: lines.includes(escapeSkillText(fullDepthPartOf(k.markdown)!)) }).toEqual({ skill: k.name, whole: true })
      }
    }
  })
})
