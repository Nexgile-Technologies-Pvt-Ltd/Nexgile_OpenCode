/**
 * Writes `samples.json`: texts and files that gpg, openssl and the library `cryptography` of Python have locked and signed. The tests open them without
 * these programs. Run it by hand where all three are: `bun make-samples.ts <python3 with cryptography>`. The keys are the made-up ones of the tests, and
 * two that gpg has made for this file alone.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { madeUpKeyText, madeUpPublicText } from '../index.ts'

const folder = mkdtempSync(join(tmpdir(), 'samples-'))
const at = (name: string): string => join(folder, name)
const home = mkdtempSync(join(tmpdir(), 'gpg-'))
const python = process.argv[2] ?? 'python3'

function run(program: string, args: readonly string[], input: string | Uint8Array = ''): Buffer {
  const { status, stdout, stderr } = spawnSync(program, args, { input, maxBuffer: 1 << 28 })
  if (status !== 0) throw new Error(`${program} ${args.join(' ')}: ${stderr}`)
  return stdout
}
const gpg = (args: readonly string[], input: string | Uint8Array = ''): Buffer => run('gpg', ['--homedir', home, '--batch', '--yes', '--trust-model', 'always', '--pinentry-mode', 'loopback', '--passphrase', '', ...args], input)
const lines = (bytes: Uint8Array): string[] => Buffer.from(bytes).toString('base64').match(/.{1,120}/g) ?? []
const versionOf = (program: string, args: readonly string[]): string => run(program, args).toString().split('\n')[0]!.trim()

const CLEAR = 'name;account;amount\nJörg Größe 🚀;DE02 1203 0000 0000 2020 51;4.711,00\n'
interface Sample {
  id: string
  by: string
  does: 'decrypt' | 'check'
  way: string
  /** The made-up key, or one of `keys`. */
  key: string
  more?: Record<string, unknown>
  clear: string
  bytes: string[]
}
const samples: Sample[] = []
const add = (one: Omit<Sample, 'bytes' | 'clear'> & { clear?: string }, bytes: Uint8Array) => samples.push({ clear: CLEAR, ...one, bytes: lines(bytes) })

// gpg
const by = versionOf('gpg', ['--version'])
gpg(['--import'], madeUpKeyText('ours', 'openpgp'))
gpg(['--import'], madeUpKeyText('theirs', 'openpgp'))
gpg(['--import'], madeUpKeyText('third', 'openpgp'))
const [ours, theirs, third] = ['ours', 'theirs', 'third'].map((name) => `${name}@keys.test`) as [string, string, string]
const lock = (...more: string[]): Buffer => gpg(['--recipient', ours, '--set-filename', 'salaries.csv', ...more, '--encrypt'], CLEAR)
add({ id: 'gpg-binary', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, lock())
add({ id: 'gpg-armor-signed', by, does: 'decrypt', way: 'openpgp', key: 'ours', more: { signer: 'theirs' } }, lock('--armor', '--sign', '--local-user', theirs))
add({ id: 'gpg-zlib-aes128', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, lock('--compress-algo', 'zlib', '--cipher-algo', 'AES128'))
add({ id: 'gpg-aes192-not-packed', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, lock('--compress-algo', 'none', '--cipher-algo', 'AES192'))
add({ id: 'gpg-in-pieces-ocb', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, lock('--force-ocb'))
add({ id: 'gpg-two-readers', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, gpg(['--recipient', theirs, '--recipient', ours, '--encrypt'], CLEAR))
add({ id: 'gpg-hidden-reader', by, does: 'decrypt', way: 'openpgp', key: 'ours' }, lock('--throw-keyids'))
writeFileSync(at('clear'), CLEAR)
add({ id: 'gpg-beside', by, does: 'check', way: 'openpgp', key: 'theirs' }, gpg(['--local-user', theirs, '--detach-sign'], CLEAR))
add({ id: 'gpg-beside-two', by, does: 'check', way: 'openpgp', key: 'theirs', more: { also: 'third' } }, gpg(['--armor', '--local-user', theirs, '--local-user', third, '--detach-sign'], CLEAR))
add({ id: 'gpg-beside-textmode', by, does: 'check', way: 'openpgp', key: 'theirs' }, gpg(['--textmode', '--local-user', theirs, '--detach-sign'], CLEAR))
add({ id: 'gpg-letter', by, does: 'check', way: 'openpgp', key: 'theirs', more: { isLetter: true }, clear: 'Dear Acme,\n- the first point\nis right.' }, gpg(['--local-user', theirs, '--clear-sign'], 'Dear Acme,\n- the first point\nis right.   \n'))
add({ id: 'gpg-signed-message', by, does: 'check', way: 'openpgp', key: 'theirs', more: { isMessage: true } }, gpg(['--local-user', theirs, '--sign'], CLEAR))

// keys that gpg has made by itself
const keys: Record<string, string[]> = {}
for (const [name, algo, below] of [['gpg-rsa', 'rsa2048', 'rsa2048'], ['gpg-nist', 'nistp256', 'nistp384'], ['gpg-new', 'ed25519', 'cv25519']] as const) {
  gpg(['--quick-gen-key', `${name}@keys.test`, algo, 'sign,cert', 'never'])
  const [print] = gpg(['--list-keys', '--with-colons', `${name}@keys.test`]).toString().split('\n').flatMap((line) => (line.startsWith('fpr:') ? [line.split(':')[9]!] : []))
  gpg(['--quick-add-key', print!, below, 'encr', 'never'])
  keys[name] = lines(gpg(['--export-secret-keys', print!]))
  add({ id: `${name}-locked`, by, does: 'decrypt', way: 'openpgp', key: name, more: { signer: name } }, gpg(['--recipient', print!, '--local-user', print!, '--sign', '--encrypt'], CLEAR))
}

// what is refused
const odd: Record<string, string[]> = {}
const printOf = (name: string): string => gpg(['--list-keys', '--with-colons', name]).toString().split('\n').find((line) => line.startsWith('fpr:'))!.split(':')[9]!
const secretOf = (name: string): string[] => lines(gpg(['--export-secret-keys', printOf(name)]))
odd['message-old-cipher'] = lines(lock('--allow-old-cipher-algos', '--cipher-algo', 'CAST5'))
odd['message-bzip2'] = lines(lock('--compress-algo', 'bzip2'))
odd['message-password'] = lines(run('gpg', ['--homedir', home, '--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase', 'word', '--symmetric'], CLEAR))
odd['message-only-signed'] = lines(gpg(['--local-user', theirs, '--sign'], CLEAR))
odd['message-for-another'] = lines(gpg(['--recipient', theirs, '--encrypt'], CLEAR))
odd['signature-sha1'] = lines(gpg(['--digest-algo', 'SHA1', '--local-user', 'gpg-rsa@keys.test', '--detach-sign'], CLEAR))
odd['signature-ended'] = lines(gpg(['--faked-system-time', '20250101T000000', '--default-sig-expire', '2025-02-01', '--local-user', theirs, '--detach-sign'], CLEAR))
gpg(['--faked-system-time', '20240101T000000', '--quick-gen-key', 'ended@keys.test', 'ed25519', 'sign,cert', '2025-01-01'])
odd['signature-of-ended'] = lines(gpg(['--faked-system-time', '20240601T000000', '--local-user', 'ended@keys.test', '--detach-sign'], CLEAR))
gpg(['--faked-system-time', '20240101T000000', '--quick-add-key', printOf('ended@keys.test'), 'cv25519', 'encr', '2025-01-01'])
odd['key-ended'] = secretOf('ended@keys.test')
gpg(['--quick-gen-key', 'small@keys.test', 'rsa1024', 'sign,cert', 'never'])
odd['key-small'] = secretOf('small@keys.test')
gpg(['--quick-gen-key', 'dsa@keys.test', 'dsa2048', 'sign,cert', 'never'])
odd['key-dsa'] = secretOf('dsa@keys.test')
run('gpg', ['--homedir', home, '--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase', 'word', '--quick-gen-key', 'password@keys.test', 'ed25519', 'sign,cert', 'never'])
odd['key-password'] = lines(run('gpg', ['--homedir', home, '--batch', '--yes', '--pinentry-mode', 'loopback', '--passphrase', 'word', '--export-secret-keys', printOf('password@keys.test')]))
gpg(['--quick-gen-key', 'back@keys.test', 'ed25519', 'sign,cert', 'never'])
gpg(['--quick-add-key', printOf('back@keys.test'), 'cv25519', 'encr', 'never'])
odd['signature-of-taken-back'] = lines(gpg(['--local-user', 'back@keys.test', '--detach-sign'], CLEAR))
const revocation = readFileSync(join(home, 'openpgp-revocs.d', `${printOf('back@keys.test')}.rev`), 'utf8').replace(/^:-----BEGIN/m, '-----BEGIN')
gpg(['--import'], revocation.slice(revocation.indexOf('-----BEGIN')))
odd['key-taken-back'] = secretOf('back@keys.test')

// openssl
const openssl = versionOf('openssl', ['version'])
writeFileSync(at('rsa.pem'), madeUpKeyText('ours', 'rsa-sha256'))
writeFileSync(at('rsa.pub'), await madeUpPublicText('ours', 'rsa-sha256'))
writeFileSync(at('ed.pem'), madeUpKeyText('ours', 'ed25519'))
const oaep = ['-pkeyopt', 'rsa_padding_mode:oaep', '-pkeyopt', 'rsa_oaep_md:sha256', '-pkeyopt', 'rsa_mgf1_md:sha256']
add({ id: 'openssl-oaep', by: openssl, does: 'decrypt', way: 'rsa-oaep-256', key: 'ours', more: { as: 'base64' } }, run('openssl', ['pkeyutl', '-encrypt', '-pubin', '-inkey', at('rsa.pub'), ...oaep], CLEAR))
add({ id: 'openssl-rsa', by: openssl, does: 'check', way: 'rsa-sha256', key: 'ours' }, run('openssl', ['dgst', '-sha256', '-sign', at('rsa.pem')], CLEAR))
add({ id: 'openssl-pss', by: openssl, does: 'check', way: 'rsa-pss-sha256', key: 'ours' }, run('openssl', ['dgst', '-sha256', '-sigopt', 'rsa_padding_mode:pss', '-sigopt', 'rsa_pss_saltlen:32', '-sign', at('rsa.pem')], CLEAR))
add({ id: 'openssl-ed25519', by: openssl, does: 'check', way: 'ed25519', key: 'ours' }, run('openssl', ['pkeyutl', '-sign', '-rawin', '-inkey', at('ed.pem'), '-in', at('clear')]))
add({ id: 'openssl-hmac', by: openssl, does: 'check', way: 'hmac-sha256', key: 'ours' }, run('openssl', ['dgst', '-sha256', '-hmac', madeUpKeyText('ours', 'hmac-sha256'), '-binary'], CLEAR))

// Python
run('openssl', ['req', '-new', '-x509', '-key', at('ed.pem'), '-subj', '/CN=Made up', '-days', '1', '-out', at('short.crt')])
run('openssl', ['req', '-new', '-x509', '-key', at('rsa.pem'), '-subj', '/CN=Made up', '-days', '1', '-out', at('rsa.crt')])
const withoutLines = (file: string): string[] => lines(Buffer.from(readFileSync(at(file), 'utf8').replace(/-----[^-]+-----|\s/g, ''), 'base64'))
odd['certificate-ed25519'] = withoutLines('short.crt')
odd['certificate-rsa'] = withoutLines('rsa.crt')

writeFileSync(
  at('all.py'),
  `
import base64, json, os, sys
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
folder, secret = sys.argv[1], bytes.fromhex(sys.argv[2])
clear = open(folder + '/clear', 'rb').read()
rsa = serialization.load_pem_private_key(open(folder + '/rsa.pem', 'rb').read(), None)
oaep = padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None)
b64 = lambda data: base64.urlsafe_b64encode(data).rstrip(b'=')
def lock(beside=None):
    nonce = os.urandom(12)
    locked = AESGCM(secret).encrypt(nonce, clear, beside)
    return nonce, locked[:-16], locked[-16:]
nonce, text, tag = lock()
usual = nonce + text + tag
nonce, text, tag = lock(b'contract 4711')
other = tag + nonce + text
head = b64(json.dumps({'alg': 'dir', 'enc': 'A256GCM'}).encode())
nonce, text, tag = lock(head)
jwe = b'.'.join([head, b'', b64(nonce), b64(text), b64(tag)])
head = b64(json.dumps({'alg': 'RSA-OAEP-256', 'enc': 'A256GCM', 'kid': 'a name of their own'}).encode())
key, nonce = os.urandom(32), os.urandom(12)
locked = AESGCM(key).encrypt(nonce, clear, head)
wrapped = b'.'.join([head, b64(rsa.public_key().encrypt(key, oaep)), b64(nonce), b64(locked[:-16]), b64(locked[-16:])])
block = rsa.public_key().encrypt(b'DE02 1203 0000 0000 2020 51', oaep)
head = b'nexgile-locked 1 ours.' + sys.argv[3].encode() + b'\\n'
nonce, text, tag = lock(head)
print(json.dumps([base64.b64encode(one).decode() for one in [usual, other, jwe, wrapped, block, head + nonce + text + tag]]))
`,
)
const { readProtectKey } = await import('../index.ts')
const { id } = await readProtectKey(madeUpKeyText('ours', 'aes-256-gcm'))
const pythonBy = `Python, cryptography ${run(python, ['-c', 'import cryptography; print(cryptography.__version__)']).toString().trim()}`
const [usual, other, jwe, wrapped, block, file] = (JSON.parse(run(python, ['-I', at('all.py'), folder, madeUpKeyText('ours', 'aes-256-gcm'), id]).toString()) as string[]).map((one) => Buffer.from(one, 'base64'))
add({ id: 'python-aes', by: pythonBy, does: 'decrypt', way: 'aes-256-gcm', key: 'ours', more: { as: 'base64' } }, usual!)
add({ id: 'python-aes-other-order', by: pythonBy, does: 'decrypt', way: 'aes-256-gcm', key: 'ours', more: { as: 'hex', order: ['tag', 'nonce', 'text'], boundTo: 'contract 4711' } }, other!)
add({ id: 'python-jwe', by: pythonBy, does: 'decrypt', way: 'aes-256-gcm', key: 'ours' }, jwe!)
add({ id: 'python-jwe-rsa', by: pythonBy, does: 'decrypt', way: 'rsa-oaep-256', key: 'ours' }, wrapped!)
add({ id: 'python-oaep', by: pythonBy, does: 'decrypt', way: 'rsa-oaep-256', key: 'ours', more: { as: 'base64url' }, clear: 'DE02 1203 0000 0000 2020 51' }, block!)
add({ id: 'python-file', by: pythonBy, does: 'decrypt', way: 'aes-256-gcm', key: 'ours', more: { isFile: true } }, file!)

writeFileSync(join(import.meta.dir, 'samples.json'), `${JSON.stringify({ keys, odd, samples }, null, 1)}\n`)
for (const one of [folder, home]) rmSync(one, { recursive: true, force: true })
process.stdout.write(`${samples.length} samples\n`)
