import { generateKeys, readPublicKey } from '@nexgile/agent-spec/release'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { shown } from '../folder.ts'
import { writeWhole } from '../whole-file.ts'

export const keygen: Command = {
  name: 'keygen',
  summary: 'Make a pair of keys to sign packages with',
  words: '<file>',
  more: 'It writes the private key to <file> and the public key to <file>.pub, as openssl writes them (Ed25519). Only you may read the\nprivate key. Windows has other rights: there the file has those of its folder, so choose one below your user folder.',
  examples: [{ line: 'nexgile-agents keygen ~/keys/finance.pem', says: 'Makes ~/keys/finance.pem and ~/keys/finance.pem.pub. The second one goes into the settings of the Runtime.' }],
  exits: { 0: 'The two files are written.', 1: 'One of them is there already, or cannot be written. Nothing was changed.', 2: 'Wrong use.' },
  async run({ words }, { cwd, windows }) {
    if (words[0] === undefined) throw wrongUse('Say where the private key goes: nexgile-agents keygen <file>.')
    const path = resolve(cwd, words[0])
    const show = (file: string) => shown(file, cwd)
    const files = { private: path, public: `${path}.pub` }
    for (const file of Object.values(files)) if (existsSync(file)) throw new CommandError(EXIT.problem, 'exists', `${show(file)} is there already. A key is never replaced, because nobody could sign with the old one any more.`)
    const keys = await generateKeys()
    const { id } = (await readPublicKey(keys.public_key))!
    const bytes = (text: string) => new TextEncoder().encode(text)
    await writeWhole([{ path: files.private, bytes: bytes(keys.private_key), secret: true }, { path: files.public, bytes: bytes(keys.public_key) }], 'refuse', show)
    return {
      exit: EXIT.ok,
      json: { key_id: id, private_key_file: show(files.private), public_key_file: show(files.public), public_key: keys.public_key },
      lines: [show(files.private), show(files.public)],
      notes: [
        `Keep ${show(files.private)} secret: whoever has it can sign packages in your name. Never put it into a repository.${windows ? ' On Windows the file has the rights of its folder. Look who may read that.' : ''}`,
        `${show(files.public)} is for the settings of the Runtime, which then installs what this key has signed.`,
      ],
    }
  },
}
