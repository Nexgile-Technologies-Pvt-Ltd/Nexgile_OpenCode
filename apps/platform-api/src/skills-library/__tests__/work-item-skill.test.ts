/**
 * CAG-2: `nexgile-work-item` passes the Skills Library's checks, as the folder on disk (what the desktop app's publish
 * packs) and as the tar platform-api seeds from the generated module: the bundle rules (plain files, under 200, under
 * 10 MB, SKILL.md naming the folder), the secret check, and the scan at `block-high` with no finding at all; both are
 * the same canonical tar. And it asks the Specs MCP server only for what the server has: each tool it names exists,
 * with the arguments it passes, each status and error code it explains is one the server answers, and its `requestId`
 * examples pass the server's rule.
 */
import { describe, expect, it } from 'bun:test'
import { SPECS_MCP_AGENT_STATUSES, SPECS_MCP_ERROR_CODES, SPECS_MCP_TOOL_NAMES, SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { LIBRARY_BUNDLE_MAX_BYTES, LIBRARY_BUNDLE_MAX_FILES, packSkillFolder } from '@nexgile/shared/skills/library-bundle'
import { WORK_ITEM_SKILL_NAME, workItemSkillDescription, workItemSkillFiles } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import { SKILL_DIR } from '../../../../../packages/spec-model/scripts/work-item-skill.ts'
import { checkBundle } from '../bundle.ts'
import { builtinSkillTar, BUILTIN_LIBRARY_SKILLS } from '../seed.ts'

const allText = () => workItemSkillFiles().map((f) => f.text).join('\n')
/** The input object schema's keys of a tool. */
const argsOf = (tool: (typeof SPECS_MCP_TOOL_NAMES)[number]) => Object.keys((SPECS_MCP_TOOLS[tool].input as unknown as { shape: Record<string, unknown> }).shape)

describe('nexgile-work-item and the library\'s bundle checks', () => {
  it('the folder on disk passes them at block-high with a clean scan', () => {
    const checked = checkBundle(packSkillFolder(SKILL_DIR, WORK_ITEM_SKILL_NAME), { scanLevel: 'block-high' })
    expect(checked.name).toBe(WORK_ITEM_SKILL_NAME)
    expect(checked.description).toBe(workItemSkillDescription())
    expect(checked.fileCount).toBe(workItemSkillFiles().length)
    expect(checked.fileCount).toBeLessThan(LIBRARY_BUNDLE_MAX_FILES)
    expect(checked.unpackedBytes).toBeLessThan(LIBRARY_BUNDLE_MAX_BYTES)
    expect(checked.scan.counts).toEqual({ high: 0, medium: 0, low: 0 })
    expect(checked.scan.findings).toEqual([])
  })

  it('the seeded tar, made from the generated module, is the same canonical tar', () => {
    expect(BUILTIN_LIBRARY_SKILLS.map((s) => s.name)).toEqual([WORK_ITEM_SKILL_NAME])
    const seeded = checkBundle(builtinSkillTar(BUILTIN_LIBRARY_SKILLS[0]!), { scanLevel: 'block-high' })
    const folder = checkBundle(packSkillFolder(SKILL_DIR, WORK_ITEM_SKILL_NAME), { scanLevel: 'block-high' })
    expect(seeded.sha256).toBe(folder.sha256)
    expect(seeded.scan.counts).toEqual({ high: 0, medium: 0, low: 0 })
  })
})

describe('nexgile-work-item asks the Specs MCP server only for what it has', () => {
  it('every tool it names is a tool of the server, and it names the ones its steps need', () => {
    const named = [...new Set([...allText().matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!))].filter((n) => /^(get|list|read|search|update|link|add|suggest|comment|submit|view)_/.test(n))
    for (const name of named) expect(SPECS_MCP_TOOL_NAMES as string[]).toContain(name)
    for (const needed of ['get_work_item', 'read_spec_document', 'list_document_comments', 'read_shared_chats', 'search_knowledge', 'read_knowledge_file', 'update_work_item_status', 'link_pull_request', 'add_comment', 'suggest_spec_change', 'list_work_items']) {
      expect(named).toContain(needed)
    }
  })

  it('the arguments and statuses it passes are the tools\' own', () => {
    const skillMd = workItemSkillFiles().find((f) => f.path === 'SKILL.md')!.text
    for (const arg of ['item', 'status', 'note', 'takeOver', 'expectedVersion', 'requestId']) expect(argsOf('update_work_item_status')).toContain(arg)
    for (const arg of ['item', 'url']) expect(argsOf('link_pull_request')).toContain(arg)
    for (const arg of ['item', 'body']) expect(argsOf('add_comment')).toContain(arg)
    for (const status of [...skillMd.matchAll(/`status: ([a-z_]+)`/g)].map((m) => m[1]!)) expect(SPECS_MCP_AGENT_STATUSES as readonly string[]).toContain(status)
    expect([...skillMd.matchAll(/`status: ([a-z_]+)`/g)].map((m) => m[1])).toEqual(['in_progress', 'in_review', 'blocked'])
  })

  it('each error code it explains is one the server answers, and it explains the ones of the tools it calls', () => {
    const tools = workItemSkillFiles().find((f) => f.path === 'references/tools.md')!.text
    const explained = [...tools.matchAll(/^\| `([a-z_]+)`(?:, `([a-z_]+)`)*(?:, `([a-z_]+)`)? \|/gm)].flatMap((m) => m.slice(1).filter(Boolean) as string[])
    const errors = explained.filter((c) => !SPECS_MCP_TOOL_NAMES.includes(c as never))
    for (const code of errors) expect(SPECS_MCP_ERROR_CODES as readonly string[]).toContain(code)
    for (const code of ['not_found', 'ambiguous_item', 'assigned_to_other', 'version_conflict', 'run_active', 'needs_person', 'repository_not_connected', 'secret_found', 'forbidden']) expect(errors).toContain(code)
  })

  it('its requestId examples pass the server\'s rule', () => {
    const examples = [...allText().matchAll(/`([a-z0-9]+-\d+-[a-z-]+)`/g)].map((m) => m[1]!).filter((x) => /^spd-12-/.test(x))
    expect(examples.length).toBeGreaterThanOrEqual(3)
    const schema = (SPECS_MCP_TOOLS.update_work_item_status.input as unknown as { shape: { requestId: { safeParse(v: unknown): { success: boolean } } } }).shape.requestId
    for (const id of examples) expect(schema.safeParse(id).success).toBe(true)
  })
})
