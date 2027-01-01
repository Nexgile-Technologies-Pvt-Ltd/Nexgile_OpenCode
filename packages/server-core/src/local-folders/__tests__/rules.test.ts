/** The permission rules of this computer hold for the cloud too (CLI-7). */
import { describe, expect, it } from 'bun:test'
import { compilePermissionRule } from '../../../../shared/src/agent/core/permission-rules'
import { type RulesOfPlace, ruleOf } from '../rules'

type Rule = Parameters<typeof compilePermissionRule>[0]
const place = (root: string, ...rules: Rule[]): RulesOfPlace => ({ root, rules: rules.map((rule) => compilePermissionRule(rule, 'workspace')!) })
const run = (command: string, folder = '/home/dana/Shop') => ({ kind: 'run' as const, command, folder })
const write = (path: string) => ({ kind: 'write' as const, path })

describe('the rules of this computer', () => {
  it('say nothing when none fits', () => {
    expect(ruleOf(run('ls'), [place('/home/dana/Shop')])).toBeNull()
    expect(ruleOf(write('/home/dana/Shop/a.txt'), [])).toBeNull()
  })
  it('refuse a command, also in the middle of a line', () => {
    const places = [place('/w', { capability: 'shell', match: 'git push *', effect: 'deny' })]
    expect(ruleOf(run('git push origin main'), places)?.effect).toBe('deny')
    expect(ruleOf(run('git status && git push'), places)?.effect).toBe('deny')
    expect(ruleOf(run('git status'), places)).toBeNull()
  })
  it('the strictest of all workspaces counts, wherever it stands', () => {
    const ask = place('/a', { capability: 'shell', match: 'npm *', effect: 'ask' })
    const deny = place('/b', { capability: 'shell', match: 'npm publish*', effect: 'deny' })
    for (const places of [[ask, deny], [deny, ask]]) {
      expect(ruleOf(run('npm publish'), places)?.effect).toBe('deny')
      expect(ruleOf(run('npm test'), places)?.effect).toBe('ask')
    }
  })
  it('a rule that allows takes no question away', () => {
    expect(ruleOf(run('npm test'), [place('/a', { capability: 'shell', match: '*', effect: 'allow' })])).toBeNull()
  })
  it('a rule about files holds for the folder of its workspace', () => {
    const places = [place('/home/dana/Shop', { capability: 'file_write', match: 'migrations/**', effect: 'deny' })]
    expect(ruleOf(write('/home/dana/Shop/migrations/1.sql'), places)?.effect).toBe('deny')
    expect(ruleOf(write('/home/dana/Shop/src/1.sql'), places)).toBeNull()
    expect(ruleOf(write('/home/dana/Other/migrations/1.sql'), places)).toBeNull()
  })
  it('asks for the hooks of Git and the settings of agents each time, as in every chat of this computer', () => {
    for (const path of ['.git/hooks/pre-commit', '.git/config', '.GIT/config', 'lib/.git/config', '.mcp.json', '.claude/settings.json', '.claude/hooks/a.sh', '.nexgile/agents/a.md'])
      for (const places of [[], [place('/home/dana/Shop')]]) expect({ path, says: ruleOf(write(`/home/dana/Shop/${path}`), places) }).toEqual({ path, says: { effect: 'ask', words: '', isProtected: true } })
    for (const path of ['.gitignore', '.github/workflows/a.yml', 'src/git.ts', '.claude/CLAUDE.md']) expect({ path, says: ruleOf(write(`/home/dana/Shop/${path}`), []) }).toEqual({ path, says: null })
    // what is forbidden stays forbidden
    expect(ruleOf(write('/home/dana/Shop/.git/config'), [place('/home/dana/Shop', { capability: 'file_write', match: '**', effect: 'deny' })])?.effect).toBe('deny')
  })
  it('a refusal says that a rule did it', () => {
    const says = ruleOf(run('git push'), [place('/w', { capability: 'shell', match: 'git push *', effect: 'deny' })])
    expect(says?.words).toContain('The command')
  })
})
