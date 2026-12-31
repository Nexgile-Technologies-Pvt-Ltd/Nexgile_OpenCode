import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitIdOf, readCommit, withoutSignature, withSignature } from '../commit-text.ts'
import { makeSshKey, signSsh, verifySshSignature } from '../ssh-signature.ts'

const TREE = 'a'.repeat(40)
const text = (lines: string[], message = 'A message\n') => Buffer.from(`${lines.join('\n')}\n\n${message}`)
const LINES = [`tree ${TREE}`, `parent ${'b'.repeat(40)}`, `parent ${'c'.repeat(40)}`, 'author Ada Ängström <ada@acme.test> 1767225600 +0100', 'committer Acme Signer <bot@acme.test> 1767225600 -0930']

let dir = ''
const git = (args: string[], stdin?: Uint8Array) => {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Ada', '-c', 'user.email=ada@acme.test', '-c', 'commit.gpgsign=false', '-C', dir, ...args], { ...(stdin ? { stdin } : {}), stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  return run.stdout
}
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'commit-text-'))
  git(['init', '-q', '-b', 'main'])
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('reads what Git writes', () => {
  expect(readCommit(text(LINES))).toEqual({ tree: TREE, parents: ['b'.repeat(40), 'c'.repeat(40)], author: { name: 'Ada Ängström', email: 'ada@acme.test' }, committer: { name: 'Acme Signer', email: 'bot@acme.test' }, signature: null })
  expect(readCommit(text([LINES[0]!, LINES[3]!, LINES[4]!, 'encoding ISO-8859-1'], 'caf\u00e9'))?.parents).toEqual([])
  // a merge of a signed tag has the tag in it, whose lines look like headers
  expect(readCommit(text([...LINES, `mergetag object ${TREE}`, ' type commit', ' tag v1', ' tagger Eve <eve@evil.test> 1 +0000', ' ', ' v1']))?.committer.email).toBe('bot@acme.test')
})

test('nothing else is a commit', () => {
  const [tree, one, , author, committer] = LINES as [string, string, string, string, string]
  for (const lines of [
    ['Hello'], [tree], [author, committer], [tree, committer, author], [tree, author], [tree, author, author, committer], [tree, author, committer, committer],
    [tree, author, committer, 'committer Eve <eve@evil.test> 1 +0000'], [tree, author, committer, one], [tree, author, committer, tree],
    [`tree ${'a'.repeat(39)}`, author, committer], [tree, `parent ${'b'.repeat(64)}`, author, committer], [tree, 'author Ada 1 +0000', committer],
    [tree, author, 'committer Acme <bot@acme.test> soon'], [tree, author, 'committer <<eve@evil.test> <bot@acme.test> 1 +0000'],
    ['type commit', tree, author, committer], [`object ${TREE}`, 'type commit', 'tag v1', 'tagger Ada <ada@acme.test> 1 +0000'],
  ]) expect(readCommit(text(lines))).toBeNull()
  expect(readCommit(Buffer.from(LINES.join('\n')))).toBeNull()
  expect(readCommit(text(LINES, 'a\0b'))).toBeNull()
  expect(readCommit(Buffer.from(` ${LINES.join('\n')}\n\nx`))).toBeNull()
})

test('a signature goes in where Git puts it, and comes out again', () => {
  const pair = makeSshKey()
  writeFileSync(join(dir, 'file'), 'one')
  git(['add', '.'])
  git(['commit', '-q', '-m', 'One\n\nWith more lines\n\nand one more'])
  const plain = git(['cat-file', 'commit', 'HEAD'])
  expect(commitIdOf(plain)).toBe(git(['rev-parse', 'HEAD']).toString().trim())
  const armored = signSsh(pair, plain)
  const signed = withSignature(plain, armored)
  const id = git(['hash-object', '-t', 'commit', '-w', '--stdin'], signed).toString().trim()
  expect(commitIdOf(signed)).toBe(id)
  expect(readCommit(signed)?.signature).toBe(armored.trimEnd())
  expect(withoutSignature(signed).equals(Buffer.from(plain))).toBe(true)
  expect(withoutSignature(plain).equals(Buffer.from(plain))).toBe(true)
  // Git itself finds it
  writeFileSync(join(dir, 'signers'), `ada@acme.test ${pair.publicKey}\n`)
  expect(verifySshSignature(readCommit(signed)!.signature!, withoutSignature(signed))?.publicKey).toBe(pair.publicKey)
  expect(readCommit(withSignature(signed, armored))).toBeNull()
})
