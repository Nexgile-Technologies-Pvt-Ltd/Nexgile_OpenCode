import { keyOf } from '@nexgile/agent-ontology/entry'
import { checkApproval, pathOf, type ApprovalCheck } from '../../map/index.ts'
import type { Command, Result } from '../command.ts'
import { EXIT } from '../exit.ts'
import type { Finding } from '../findings.ts'
import { nameOf, readMapFolder } from '../map-folder.ts'
import { publicKeys } from './verify.ts'

const WHY: Record<Extract<ApprovalCheck, { ok: false }>['why'], string> = {
  not_approved: 'The file says that it is approved, but nobody has approved this content. Approve it with "nexgile-agents map approve".',
  not_signed: 'Nobody has signed this approval: somebody wrote it into the file. Approve it with "nexgile-agents map approve".',
  unknown_key: 'The approval is signed with a key that you did not give.',
  wrong_signature: 'The signature does not belong to this approval. The person, the time, the note or the name of the package is not what was signed.',
}

export const mapApprovals: Command = {
  name: 'map approvals',
  summary: 'Check who has signed the approvals of the business map',
  words: '[folder]',
  options: { 'public-key': { value: '<file>', many: true, says: 'The public key of somebody who may approve. It can be there several times.' } },
  more: 'Let your build run it before a release: then nobody can type an approval into a file. It knows whose key signed, and not whether this\nperson really has the role of the owner.',
  examples: [{ line: 'nexgile-agents map approvals shop --public-key keys/mia.pem.pub', says: 'Names each approved entry, and every one that nobody with this key has approved.' }],
  exits: { 0: 'Every approved entry is signed with one of the keys.', 1: 'An approval is not signed, or not with one of the keys.', 2: 'Wrong use, no key, or no such folder.' },
  async run({ words, lists }, around): Promise<Result> {
    const keys = await publicKeys(lists['public-key'], around)
    const read = await readMapFolder(words[0], around, new Date().toISOString())
    if (!read.ok) return { exit: EXIT.problem, json: {}, findings: read.findings }
    const { folder } = read
    const good: Array<{ entry: string; by: string; as: string | null; at: string; public_key_file: string }> = []
    const findings: Finding[] = []
    const saysApproved = (path: string): boolean => /^state: *["']?approved["']?\s*(?:#.*)?$/m.test(new TextDecoder().decode(folder.files.get(path)))
    for (const entry of folder.disk.map.entries) {
      const path = pathOf(entry.kind, entry.content.id)
      if (entry.state !== 'approved' && !saysApproved(path)) continue
      const signed = folder.disk.approvals[keyOf(entry)]
      const check = await checkApproval(nameOf(folder), entry, signed, keys)
      if (check.ok) good.push({ entry: keyOf(entry), by: entry.approved!.by, as: signed!.as ?? null, at: entry.approved!.at, public_key_file: check.key })
      else findings.push({ file: folder.show(path), code: check.why, severity: 'error', place: 'approved', message: WHY[check.why] })
    }
    return {
      exit: findings.length > 0 ? EXIT.problem : EXIT.ok,
      json: { approvals: good },
      findings,
      lines: good.map(({ entry, by, as, at, public_key_file }) => `${entry}  approved by ${by}${as ? ` as ${as}` : ''} at ${at}, signed with ${public_key_file}`),
      notes: [`${good.length} ${good.length === 1 ? 'approval is' : 'approvals are'} signed.`],
    }
  },
}
