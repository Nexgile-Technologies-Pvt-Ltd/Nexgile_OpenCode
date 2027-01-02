/**
 * The made-up company's key service: `Encrypt` and `Decrypt` of AWS KMS for one key, as platform-api asks them (modules/keys/aws-kms.ts). The encryption context belongs to
 * what was sealed, as there: with another one nothing opens. The key is made at the first start and kept, so that a restored database can still be read.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { KEY_ARN } from './names.ts'

const IV = 12
const TAG = 16

export async function startKeyService(keyFile: string): Promise<{ port: number; stop(): void }> {
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32), { mode: 0o600 })
  const key = readFileSync(keyFile)
  const contextOf = (body: { EncryptionContext?: Record<string, string> }) => Buffer.from(JSON.stringify(Object.entries(body.EncryptionContext ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))))

  const answer = (action: string, body: { KeyId?: string; Plaintext?: string; CiphertextBlob?: string; EncryptionContext?: Record<string, string> }): [number, object] => {
    const refused = (type: string): [number, object] => [400, { __type: type, message: type }]
    if (body.KeyId !== KEY_ARN) return refused('NotFoundException')
    if (action === 'Encrypt') {
      const iv = randomBytes(IV)
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(contextOf(body))
      const sealed = Buffer.concat([cipher.update(Buffer.from(body.Plaintext ?? '', 'base64')), cipher.final()])
      return [200, { KeyId: KEY_ARN, EncryptionAlgorithm: 'SYMMETRIC_DEFAULT', CiphertextBlob: Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64') }]
    }
    if (action === 'Decrypt') {
      const blob = Buffer.from(body.CiphertextBlob ?? '', 'base64')
      try {
        const opened = createDecipheriv('aes-256-gcm', key, blob.subarray(0, IV), { authTagLength: TAG }).setAAD(contextOf(body)).setAuthTag(blob.subarray(IV, IV + TAG))
        return [200, { KeyId: KEY_ARN, EncryptionAlgorithm: 'SYMMETRIC_DEFAULT', Plaintext: Buffer.concat([opened.update(blob.subarray(IV + TAG)), opened.final()]).toString('base64') }]
      } catch {
        return refused('InvalidCiphertextException')
      }
    }
    return refused('UnknownOperationException')
  }

  const server = createServer((req, res) => {
    const parts: Buffer[] = []
    req.on('data', (part: Buffer) => parts.push(part)).on('end', () => {
      const [status, body] = answer(String(req.headers['x-amz-target'] ?? '').replace('TrentService.', ''), JSON.parse(Buffer.concat(parts).toString() || '{}'))
      res.writeHead(status, { 'content-type': 'application/x-amz-json-1.1' }).end(JSON.stringify(body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as AddressInfo).port, stop: () => void server.close() }
}
