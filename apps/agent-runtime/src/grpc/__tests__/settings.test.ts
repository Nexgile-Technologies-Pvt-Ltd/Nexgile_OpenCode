/** What the settings say about the gRPC interface (docs/agents/grpc.md): each mistake is named where it stands, before a program starts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { copyFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ENV, SOUND } from '../../__tests__/sound-settings.ts'
import { parseSettings, SettingsError } from '../../settings.ts'
import { CertificateProblem, namesIn, readCertificates } from '../settings.ts'
import { company, type Company } from './grpc-world.ts'

const PROGRAMS = SOUND.replace(/^( {2}clientId: agents)$/m, '$1\n  programs:\n    audience: agents')
const read = (grpc: string, text = PROGRAMS) => parseSettings(`${text}grpc: ${grpc}\n`, { folder: '/etc/agents', env: ENV }).grpc
function problems(grpc: string, text = PROGRAMS): string[] {
  try {
    read(grpc, text)
  } catch (err) {
    if (err instanceof SettingsError) return err.problems.map(({ field, message }) => `${field}: ${message}`)
    throw err
  }
  return []
}
const TLS = 'tls: { certificate: grpc.pem, key: /run/secrets/grpc.key }'
const LISTEN = 'listen: 0.0.0.0:4443'

describe('the part "grpc"', () => {
  test('nothing listens unless the settings say so', () => {
    expect(parseSettings(SOUND, { folder: '/tmp', env: ENV }).grpc).toBeNull()
    for (const nothing of ['', 'null']) expect(read(nothing)).toBeNull()
  })

  test('a whole one: files stand beside the settings, and what is left out has its usual value', () => {
    expect(read(`{ ${LISTEN}, ${TLS} }`)).toEqual({
      listen: { host: '0.0.0.0', port: 4443 }, tls: { certificate: resolve('/etc/agents/grpc.pem'), key: '/run/secrets/grpc.key' }, authorities: null, programs: [], reflection: false, health: null,
    })
    const all = `{ listen: "[::]:5000", ${TLS}, authorities: programs.pem, reflection: true, health: 0.0.0.0:5001, programs: [{ area: finance, key: ERP, certificate: "spiffe://acme.test/erp" }, { area: sales, key: ERP, client: erp }] }`
    expect(read(all)).toEqual({
      listen: { host: '::', port: 5000 }, tls: { certificate: resolve('/etc/agents/grpc.pem'), key: '/run/secrets/grpc.key' }, authorities: resolve('/etc/agents/programs.pem'), reflection: true, health: { host: '0.0.0.0', port: 5001 },
      programs: [{ area: 'finance', key: 'ERP', certificate: 'spiffe://acme.test/erp', client: null }, { area: 'sales', key: 'ERP', certificate: null, client: 'erp' }],
    })
    expect(read(`{ ${LISTEN}, tls: in_front }`)!.tls).toBeNull()
  })

  test('without encryption it has to be said, and a certificate without its key is none', () => {
    const says = 'grpc.tls: needs "certificate" and "key", the files of an own certificate, or is "in_front" when a mesh or a proxy in front of this port does the encryption'
    for (const tls of ['', ', tls: off', ', tls: false']) expect([tls, problems(`{ ${LISTEN}${tls} }`)]).toEqual([tls, [says]])
    expect(problems(`{ ${LISTEN}, tls: { certificate: grpc.pem } }`)).toEqual(['grpc.tls.key: is missing'])
  })

  test('one port for each thing', () => {
    expect(problems(`{ listen: 127.0.0.1:0, ${TLS} }`)).toEqual(['grpc.listen: needs a port'])
    expect(problems(`{ ${LISTEN}, ${TLS}, health: 127.0.0.1:0 }`)).toEqual(['grpc.health: needs a port'])
    for (const wrong of ['4444', 'yes', '{ port: 4444 }']) expect(problems(`{ ${LISTEN}, ${TLS}, health: ${wrong} }`)).toHaveLength(1)
    expect(problems(`{ ${LISTEN}, ${TLS}, health: 0.0.0.0:4443 }`)).toEqual(['grpc.health: is a port that something else has here'])
    const same = PROGRAMS.replace('listen: 127.0.0.1:0', 'listen: 127.0.0.1:4170')
    expect(problems(`{ listen: 0.0.0.0:4170, ${TLS} }`, same)).toEqual(['grpc.listen: is the port of "listen": the gRPC interface has one of its own'])
    expect(problems(`{ ${LISTEN}, ${TLS}, health: 0.0.0.0:4170 }`, same)).toEqual(['grpc.health: is a port that something else has here'])
  })

  test('a program is joined by a certificate or by a token, in an area that there is, to one access key', () => {
    const joined = (programs: string, more = ', authorities: programs.pem') => problems(`{ ${LISTEN}, ${TLS}${more}, programs: [${programs}] }`)
    expect(joined('{ area: finance, key: ERP, certificate: erp.acme.test }, { area: sales, key: ERP, certificate: erp.acme.test }, { area: finance, key: ERP, client: erp }')).toEqual([])
    expect(joined('{ area: finances, key: ERP, client: erp }')).toEqual(['grpc.programs.0.area: is no area of "areas"'])
    for (const both of ['', ', certificate: a, client: b']) expect(joined(`{ area: finance, key: ERP${both} }`)).toEqual(['grpc.programs.0: needs "certificate" or "client", and not both'])
    expect(joined('{ area: finance, key: ERP, certificate: "erp, DNS:lead" }')[0]).toStartWith('grpc.programs.0.certificate: is not a name of a certificate')
    expect(joined('{ area: finance, key: ERP, certificate: a }', '')).toEqual(['grpc.programs.0.certificate: needs "authorities" beside "programs": a file with the authorities that sign the certificates of programs'])
    // which of two keys would it be?
    expect(joined('{ area: finance, key: ERP, certificate: a }, { area: finance, key: Letters, certificate: a }')).toEqual(['grpc.programs.1.certificate: is joined to two access keys in this area'])
    expect(joined('{ area: finance, key: ERP, client: a }, { area: finance, key: Letters, client: a }')).toEqual(['grpc.programs.1.client: is joined to two access keys in this area'])
    expect(problems(`{ ${LISTEN}, ${TLS}, programs: [{ area: finance, key: ERP, client: a }] }`, SOUND)).toEqual(['grpc.programs.0.client: needs "signIn.programs": for whom the tokens of the sign-in service are made'])
  })

  test('certificates of programs need encryption here: what is in front would see them, and this program would not', () => {
    expect(problems(`{ ${LISTEN}, tls: in_front, authorities: programs.pem }`)).toEqual(['grpc.authorities: needs a certificate of its own under "tls": what is in front of this port would see the certificates of programs, and this program would not'])
  })

  test('a word that does not exist is no setting', () => {
    expect(problems(`{ ${LISTEN}, ${TLS}, reflections: true }`)[0]).toContain('reflections')
    expect(problems(`{ ${LISTEN}, tls: { certificate: grpc.pem, key: x, password: y } }`)).toEqual(['grpc.tls.password: is not a setting'])
  })
})

describe('the files with the certificates', () => {
  let made: Company
  const at = (name: string) => join(made.folder, name)
  const NOW = new Date()
  const files = (certificate: string, key: string, authorities: string | null = null) => ({ tls: { certificate: at(certificate), key: at(key) }, authorities: authorities && at(authorities) })
  function problem(of: ReturnType<typeof files>, now = NOW): [string, string] | null {
    try {
      readCertificates(of, now)
    } catch (err) {
      // on Windows a path in quotes has each of its `\` twice
      if (err instanceof CertificateProblem) return [err.field, err.message.replaceAll(JSON.stringify(made.folder).slice(1, -1), '').replaceAll('"\\\\', '"/')]
      throw err
    }
    return null
  }
  beforeAll(async () => {
    made = await company()
    await writeFile(at('empty.pem'), '')
    await writeFile(at('broken.pem'), '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n')
    await copyFile(at('server.pem'), at('chain.pem'))
    await writeFile(at('chain.pem'), Buffer.concat([made.server.cert, made.ca]))
  })
  afterAll(() => made.remove())

  test('are read as they are, with the day on which the own one ends', () => {
    const found = readCertificates(files('chain.pem', 'server.key', 'ca.pem'), NOW)!
    expect([found.key.equals(made.server.key), found.authorities!.equals(made.ca)]).toEqual([true, true])
    expect(Math.round((found.until.getTime() - NOW.getTime()) / 86_400_000)).toBe(90)
    expect(readCertificates({ tls: null, authorities: null }, NOW)).toBeNull()
  })

  test('each thing that is wrong with them has its own words, and never the content of a file', () => {
    expect(problem(files('none.pem', 'server.key'))).toEqual(['grpc.tls.certificate', 'the file "/none.pem" cannot be read (ENOENT)'])
    expect(problem(files('server.pem', 'none.key'))).toEqual(['grpc.tls.key', 'the file "/none.key" cannot be read (ENOENT)'])
    for (const name of ['empty.pem', 'broken.pem', 'server.key']) expect(problem(files(name, 'server.key'))).toEqual(['grpc.tls.certificate', `the file "/${name}" has no certificate in the form PEM`])
    expect(problem(files('server.pem', 'server.pem'))).toEqual(['grpc.tls.key', 'the file "/server.pem" has no private key in the form PEM, or it has a password'])
    expect(problem(files('server.pem', 'erp.key'))).toEqual(['grpc.tls.key', 'does not belong to the certificate'])
    expect(problem(files('ended.pem', 'ended.key'))![1]).toStartWith('has ended on 20')
    expect(problem(files('server.pem', 'server.key'), new Date(NOW.getTime() + 91 * 86_400_000))![1]).toStartWith('has ended on 20')
    expect(problem(files('server.pem', 'server.key', 'empty.pem'))).toEqual(['grpc.authorities', 'the file "/empty.pem" has no certificate in the form PEM'])
  })
})

test('the names of a certificate: the common name, hosts and addresses, and none where one name could pass for two', () => {
  expect(namesIn({ subject: { CN: 'erp' }, subjectaltname: 'DNS:erp.acme.test, URI:spiffe://acme.test/erp, IP Address:10.0.0.1, email:erp@acme.test' })).toEqual(['erp', 'erp.acme.test', 'spiffe://acme.test/erp'])
  // Node puts a name with a comma or a quote into quotes: such a one is not taken apart
  expect(namesIn({ subject: { CN: 'erp' }, subjectaltname: 'DNS:"erp.acme.test, DNS:lead.acme.test"' })).toEqual([])
  expect(namesIn({ subject: { CN: ['erp', 'lead'] } })).toEqual([])
  expect(namesIn({})).toEqual([])
})
