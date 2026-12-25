import { readPublicKey, verifyRelease, type PublicKey, type TrustedKey } from '@nexgile/agent-spec/release'
import type { Command, Surroundings } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { findingsOf } from '../findings.ts'
import { MOST_RELEASE_BYTES, readNamed } from '../named-file.ts'

/** The keys that somebody trusts, from their files. At least one. */
export async function publicKeys(words: readonly string[] | undefined, around: Surroundings): Promise<Array<{ name: string; text: string; key: PublicKey }>> {
  const keys = []
  for (const word of words ?? []) {
    const { bytes, name } = readNamed(word, around, 'the file of a public key', 10_000)
    const text = new TextDecoder().decode(bytes)
    const key = await readPublicKey(text)
    if (!key) throw new CommandError(EXIT.problem, 'wrong_key', `${name} is no public Ed25519 key. Its file begins with "-----BEGIN PUBLIC KEY-----".`)
    keys.push({ name, text, key })
  }
  if (keys.length === 0) throw wrongUse('Give at least one key that you trust: --public-key <file>. Without one, nobody can say who has signed it.')
  return keys
}

export const verify: Command = {
  name: 'verify',
  summary: 'Check who has signed a release, and that nothing was changed since',
  words: '<file>',
  options: {
    'public-key': { value: '<file>', many: true, says: 'The public key of somebody whom you trust. It can be there several times; one good signature is enough.' },
    'require-report': { says: 'Refuse a release without a test report, as an area for real work does.' },
  },
  more: 'It asks what the Runtime asks before it installs a release, with the keys that you give. When a key was revoked or has ended, only\nthe Runtime knows it.',
  examples: [{ line: 'nexgile-agents verify refund-1.0.0.release.tar.gz --public-key finance.pem.pub', says: 'Says who released it and when, or why it is refused.' }],
  exits: { 0: 'The release is signed by one of the keys, and whole.', 1: 'It is refused. The reason is on the error output, or in "reason" with --json.', 2: 'Wrong use, no key, or a file that does not exist.' },
  async run({ words, lists, switches }, around) {
    if (words[0] === undefined) throw wrongUse('Say which release: nexgile-agents verify <file> --public-key <file>.')
    const keys = (await publicKeys(lists['public-key'], around)).map(({ name, text }): TrustedKey => ({ name, public_key: text, state: 'active' }))
    const { bytes, name: file } = readNamed(words[0], around, 'a release', MOST_RELEASE_BYTES)
    const release = await verifyRelease(bytes, { keys, test_report: switches.has('require-report') ? 'required' : 'optional' })
    if (!release.ok) {
      const { reason, message, problems } = release
      return { exit: EXIT.problem, json: { reason, message, ...(release.file ? { file: release.file } : {}) }, notes: [`${file} is refused (${reason}). ${message}`], ...(problems ? { findings: findingsOf(problems, (inside) => (inside === '' ? file : `${file}/${inside}`)) } : {}) }
    }
    const { name, version, digest, time, released_by } = release.statement
    const signed_by = release.signed_by.map((one) => ({ key_id: one.key_id, public_key_file: one.name }))
    return {
      exit: EXIT.ok,
      json: { name, version, digest, time, released_by, test_report: release.report !== undefined, signed_by },
      lines: [`${name} ${version}, released by ${released_by} at ${time}, signed with ${signed_by.map((one) => one.public_key_file).join(', ')}`],
      notes: release.report ? [] : ['It has no test report, so only an area for tests takes it.'],
    }
  },
}
