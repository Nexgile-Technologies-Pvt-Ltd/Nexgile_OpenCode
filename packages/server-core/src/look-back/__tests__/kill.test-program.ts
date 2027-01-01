/** Takes proposals of look backs over and back as fast as it can, until it is killed (`kill.test.ts`). The arguments: its workspace, its folder, the file for what it tells the audit log. */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { proposed, type Proposal } from '@nexgile/shared/look-back'
import { readWorkspaceLook, writeChatLook } from '@nexgile/shared/look-back/node'
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import type { ChatToLookAt } from '../../sessions/session-manager/look-back'
import { LookBack } from '../look-back'

const [root, folder, told] = process.argv.slice(2) as [string, string, string]
const project = loadWorkspaceProjects(root)[0]!
const messages = [{ id: 'm1', role: 'user', content: 'Go', timestamp: 1 }, { id: 'm2', role: 'assistant', content: 'Done', timestamp: 2 }] as Message[]
const workspace = { id: 'ws', rootPath: root }
const chatOf = (id: string): ChatToLookAt => ({
  id, workspace, name: id, projectId: project.config.id, path: join(root, 'sessions', id), folder, messages, isWorking: false, isHidden: false, lastMessageAt: 2,
  usd: 1, openUsd: 0, subtasksUsd: 0, asideUsd: 0, tokens: { input: 1, output: 1 },
})
const look = new LookBack({
  chat: async id => chatOf(id), chats: () => [], thread: () => null, model: () => null, changed: () => {},
  place: () => ({ workspaceRoot: root, project: project.config.slug, folder, hasEnvironments: true }),
  acted: ({ key }) => appendFileSync(told, `${key}\n`),
})
const MIA = { id: 'mia', isOwner: true }
const at = { step: 1, id: 'm1' }
const KINDS: ((n: string) => Omit<Proposal, 'id' | 'at' | 'by'>)[] = [
  n => ({ kind: 'instructions', text: `Use \`tool-${n}\` for this.` }),
  n => ({ kind: 'memory', text: `The part \`part-${n}\` is ready.` }),
  n => ({ kind: 'rule', files: `src/${n}/**/*.ts`, text: `Names begin with \`p${n}\`.` }),
  n => ({ kind: 'skill', text: `How \`way-${n}\` goes`, skill: { name: `way-${n}`, steps: ['One thing', 'Two things', 'Three things'] } }),
  n => ({ kind: 'environment', text: `Install lib${n}`, packages: [`lib${n}`] }),
]

look.state(workspace, MIA)
console.log('begun')
for (;;) {
  const n = Math.random().toString(36).slice(2, 10)
  const id = `chat-${n}`
  mkdirSync(join(root, 'sessions', id), { recursive: true })
  const proposal = proposed({ ...KINDS[Math.floor(Math.random() * KINDS.length)]!(n), at, by: 'model' })
  writeChatLook(join(root, 'sessions', id), { version: 1, usd: 0, made: { at: new Date().toISOString(), last: 'm2', about: '', state: 'made', good: '', detour: '', proposals: [proposal] } })
  const [open] = (await look.view('ws', id, MIA))!.proposals
  if (open) await look.answer('ws', id, open.id, { answer: 'take', target: open.target }, MIA)
  if (Math.random() < 0.6) {
    const done = readWorkspaceLook(root).decisions.filter(({ state, answer }) => state === 'done' && answer === 'taken')
    const one = done[Math.floor(Math.random() * done.length)]
    if (one) look.undo(workspace, one.id, { workstream: 'workstream', memory: 'memory', packages: 'packages', file: one.proposal.kind === 'skill' ? 'skill' : 'rule' }[one.change!.to as 'file'] as 'rule', MIA)
  }
}
