import { describe, it, expect, beforeEach, afterEach } from 'bun:test'
import { X509Certificate, createPublicKey } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../x509'
import { ensureOfficeCertificates, CA_COMMON_NAME } from '../certs'
import { buildOfficeManifest, OFFICE_ADDIN_IDS } from '../manifest'
import { OfficeBridge, readableToolName, stripOfficeContext, type OfficeSessionHost } from '../bridge'
import { installOfficeAddins, trustCertificateCommand, trustOfficeCertificate, writeOfficeManifests } from '../install'

/**
 * Bun 1.3.10 (CI's pin) refuses the bridge's certificate for 127.0.0.1 and localhost although it
 * names both (ERR_TLS_CERT_ALTNAME_INVALID; curl, Node and Bun 1.3.11 accept it), so no HTTPS
 * request from these tests reaches the bridge there (docs/ci.md). The bug is in Bun's HTTPS
 * client; in real use the bridge's client is Office.
 */
const BUN_REFUSES_LOCAL_CERT = Bun.semver.order(Bun.version, '1.3.11') < 0
if (BUN_REFUSES_LOCAL_CERT) {
  console.warn(`office.test.ts: skipping the bridge tests that call it over HTTPS: Bun ${Bun.version} refuses a certificate for 127.0.0.1 and localhost that names both (fixed in 1.3.11)`)
}
/** A test that calls the bridge over HTTPS. */
const overHttps = it.skipIf(BUN_REFUSES_LOCAL_CERT)

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'office-test-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port
      server.close(() => resolve(port))
    })
    server.on('error', reject)
  })
}

describe('x509', () => {
  it('makes a CA and a localhost certificate that verify', () => {
    const ca = newRsaKeyPair()
    const now = new Date()
    const later = new Date(now.getTime() + 86_400_000)
    const caCert = new X509Certificate(derToPem(createCertificateDer({ commonName: 'Test CA', organization: 'T', publicKey: ca.publicKey, signingKey: ca.privateKey, notBefore: now, notAfter: later, isCa: true })))
    const leaf = newRsaKeyPair()
    const leafCert = new X509Certificate(derToPem(createCertificateDer({
      commonName: 'localhost', organization: 'T', publicKey: leaf.publicKey, signingKey: ca.privateKey,
      issuer: { commonName: 'Test CA', organization: 'T', publicKey: ca.publicKey },
      notBefore: now, notAfter: later, isCa: false, dnsNames: ['localhost'], ipAddresses: ['127.0.0.1', '::1'],
    })))
    expect(caCert.ca).toBe(true)
    expect(caCert.verify(ca.publicKey)).toBe(true)
    expect(leafCert.ca).toBe(false)
    expect(leafCert.verify(ca.publicKey)).toBe(true)
    // Node answers true or false; Bun before 1.4.0 answers the issuer or undefined (docs/ci.md)
    expect(leafCert.checkIssued(caCert)).toBeTruthy()
    expect(caCert.checkIssued(leafCert)).toBeFalsy()
    expect(leafCert.checkHost('localhost')).toBe('localhost')
    expect(leafCert.checkIP('127.0.0.1')).toBe('127.0.0.1')
    expect(leafCert.checkIP('::1')).toBe('::1')
    expect(leafCert.checkHost('example.com')).toBeUndefined()
    expect(leafCert.subjectAltName).toContain('DNS:localhost')
  })
})

describe('office certificates', () => {
  it('creates the CA and localhost certificate once, with private keys for the user only', () => {
    const first = ensureOfficeCertificates(dir)
    expect(first.created).toEqual({ ca: true, leaf: true })
    const ca = new X509Certificate(first.caPem)
    expect(ca.subject).toContain(CA_COMMON_NAME)
    expect(new X509Certificate(first.certPem).verify(ca.publicKey)).toBe(true)
    expect(createPublicKey(first.keyPem).export({ format: 'pem', type: 'spki' })).toBe(new X509Certificate(first.certPem).publicKey.export({ format: 'pem', type: 'spki' }))
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, 'ca-key.pem')).mode & 0o777).toBe(0o600)
      expect(statSync(join(dir, 'localhost-key.pem')).mode & 0o777).toBe(0o600)
    }
    const second = ensureOfficeCertificates(dir)
    expect(second.created).toEqual({ ca: false, leaf: false })
    expect(second.caFingerprint).toBe(first.caFingerprint)
    expect(second.certPem).toBe(first.certPem)
  })

  it('renews the localhost certificate near expiry but keeps the trusted CA', () => {
    const first = ensureOfficeCertificates(dir)
    const later = new Date(Date.now() + 340 * 86_400_000)
    const renewed = ensureOfficeCertificates(dir, later)
    expect(renewed.created).toEqual({ ca: false, leaf: true })
    expect(renewed.caFingerprint).toBe(first.caFingerprint)
    expect(renewed.certPem).not.toBe(first.certPem)
  })

  it('replaces a damaged certificate', () => {
    ensureOfficeCertificates(dir)
    writeFileSync(join(dir, 'localhost.pem'), 'garbage')
    expect(ensureOfficeCertificates(dir).created.leaf).toBe(true)
  })
})

describe('office manifests', () => {
  it('describes a task pane add-in for each app on the bridge port', () => {
    const excel = buildOfficeManifest('excel', 47999, '0.15.8')
    expect(excel).toContain(`<Id>${OFFICE_ADDIN_IDS.excel}</Id>`)
    expect(excel).toContain('<Version>0.15.8.0</Version>')
    expect(excel).toContain('<Host Name="Workbook"/>')
    expect(excel).toContain('xsi:type="Workbook"')
    expect(excel).toContain('https://localhost:47999/taskpane.html?host=excel')
    expect(excel).toContain('https://localhost:47999/assets/icon-80.png')
    const ppt = buildOfficeManifest('powerpoint', 47999)
    expect(ppt).toContain('<Host Name="Presentation"/>')
    expect(ppt).toContain('taskpane.html?host=powerpoint')
    expect(ppt).toContain('<Version>1.0.0.0</Version>')
    expect(OFFICE_ADDIN_IDS.excel).not.toBe(OFFICE_ADDIN_IDS.powerpoint)
    // Balanced tags (a cheap well-formedness check).
    for (const xml of [excel, ppt]) {
      const opens = (xml.match(/<[A-Za-z][^>]*[^/]>/g) ?? []).filter(t => !t.startsWith('<?')).length
      const closes = (xml.match(/<\/[^>]+>/g) ?? []).length
      expect(opens).toBe(closes)
    }
  })
})

describe('office install', () => {
  it('builds the trust command for each platform', () => {
    expect(trustCertificateCommand('/c/ca.pem', { platform: 'darwin', home: '/Users/a' })).toEqual({ file: 'security', args: ['add-trusted-cert', '-r', 'trustRoot', '-k', '/Users/a/Library/Keychains/login.keychain-db', '/c/ca.pem'] })
    expect(trustCertificateCommand('C:\\ca.pem', { platform: 'win32' })).toEqual({ file: 'certutil', args: ['-user', '-addstore', 'Root', 'C:\\ca.pem'] })
    expect(trustCertificateCommand('/c/ca.pem', { platform: 'linux', home: '/home/a' })!.args).toContain('sql:/home/a/.pki/nssdb')
  })

  it('reports the command to run when trusting fails', async () => {
    const result = await trustOfficeCertificate('/c/ca.pem', { platform: 'linux', home: dir, run: async () => { throw Object.assign(new Error('spawn certutil ENOENT'), { code: 'ENOENT' }) } })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('libnss3-tools')
    expect(result.command).toContain('certutil -d')
    const ok = await trustOfficeCertificate('/c/ca.pem', { platform: 'darwin', home: dir, run: async () => ({ stdout: '', stderr: '' }) })
    expect(ok.ok).toBe(true)
  })

  it('on Windows, says what to do when the Security Warning is declined or left unanswered', async () => {
    const declined = await trustOfficeCertificate('C:\\ca.pem', { platform: 'win32', home: dir, run: async () => {
      throw Object.assign(new Error('Command failed: certutil'), { stderr: '', stdout: 'CertUtil: -addstore command FAILED: 0x800704c7 (WIN32: 1223 ERROR_CANCELLED)\nCertUtil: The operation was canceled by the user.' })
    } })
    expect(declined.ok).toBe(false)
    expect(declined.message).toContain('choose Yes')
    const unanswered = await trustOfficeCertificate('C:\\ca.pem', { platform: 'win32', home: dir, run: async () => {
      throw Object.assign(new Error('Command failed: certutil'), { killed: true, signal: 'SIGTERM', stderr: '' })
    } })
    expect(unanswered.ok).toBe(false)
    expect(unanswered.message).toContain('got no answer in time')
    expect(unanswered.command).toContain('certutil -user -addstore Root')
    const trusted = await trustOfficeCertificate('C:\\ca.pem', { platform: 'win32', home: dir, run: async () => ({ stdout: '', stderr: '' }) })
    expect(trusted.message).toContain('is now trusted in your Windows certificate store')
  })

  it('sideloads into the Office containers on macOS', async () => {
    const manifests = writeOfficeManifests(join(dir, 'manifests'), 47318)
    const home = join(dir, 'home')
    mkdirSync(join(home, 'Library', 'Containers', 'com.microsoft.Excel'), { recursive: true })
    const result = await installOfficeAddins(manifests, { platform: 'darwin', home })
    expect(result.ok).toBe(true)
    expect(result.message).toContain('Excel')
    expect(existsSync(join(home, 'Library', 'Containers', 'com.microsoft.Excel', 'Data', 'Documents', 'wef', 'nexgile-excel.xml'))).toBe(true)
    expect(existsSync(join(home, 'Library', 'Containers', 'com.microsoft.Powerpoint'))).toBe(false)
  })

  it('registers the manifests in the WEF developer key on Windows', async () => {
    const manifests = writeOfficeManifests(join(dir, 'manifests'), 47318)
    const calls: string[][] = []
    const result = await installOfficeAddins(manifests, { platform: 'win32', run: async (file, args) => { calls.push([file, ...args]); return { stdout: '', stderr: '' } } })
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual(['reg', 'add', 'HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', OFFICE_ADDIN_IDS.excel, '/t', 'REG_SZ', '/d', manifests.excel, '/f'])
  })

  it('points to Office on the web elsewhere', async () => {
    const result = await installOfficeAddins(writeOfficeManifests(join(dir, 'm'), 1), { platform: 'linux' })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('Upload My Add-in')
  })
})

// ── Bridge over HTTPS ───────────────────────────────────────────────────────

interface Reply { status: number; body: any }

describe('office bridge', () => {
  let bridge: OfficeBridge
  let port: number
  let ca: string
  let sessions: { created: Array<{ workspaceId: string; name: string }>; sent: Array<{ sessionId: string; text: string }>; messages: any[]; processing: boolean }

  function call(method: string, path: string, body?: unknown, opts: { token?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body)
      const req = request({
        host: '127.0.0.1', port, path, method, ca, servername: 'localhost',
        headers: {
          Host: `localhost:${port}`,
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
          ...opts.headers,
        },
      }, res => {
        let text = ''
        res.on('data', c => { text += c })
        res.on('end', () => {
          let parsed: unknown = text
          try { parsed = JSON.parse(text) } catch { /* not JSON */ }
          resolve({ status: res.statusCode ?? 0, body: parsed })
        })
      })
      req.on('error', reject)
      if (data) req.write(data)
      req.end()
    })
  }

  async function pairAndHello(host: 'excel' | 'powerpoint', documentId: string, name: string): Promise<string> {
    const code = bridge.getPairingCode().code
    const paired = await call('POST', '/api/pair', { code, host })
    expect(paired.status).toBe(200)
    const token = paired.body.token as string
    const hello = await call('POST', '/api/hello', { documentId, host, name }, { token })
    expect(hello.status).toBe(200)
    return token
  }

  beforeEach(async () => {
    port = await freePort()
    const assets = join(dir, 'assets')
    mkdirSync(join(assets, 'assets'), { recursive: true })
    writeFileSync(join(assets, 'taskpane.html'), '<!doctype html><title>Nexgile</title>')
    writeFileSync(join(assets, 'assets', 'icon-32.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    sessions = { created: [], sent: [], messages: [], processing: false }
    const host: OfficeSessionHost = {
      resolveWorkspaceId: () => 'ws-1',
      createSession: async (workspaceId, name) => { sessions.created.push({ workspaceId, name }); return { id: 'session-1' } },
      sendMessage: async (sessionId, text) => {
        sessions.sent.push({ sessionId, text })
        sessions.messages.push({ id: `m${sessions.messages.length}`, role: 'user', content: text })
        sessions.messages.push({ id: `m${sessions.messages.length}`, role: 'tool', content: '', toolName: 'office_excel', toolIntent: 'Writing totals' })
        sessions.messages.push({ id: `m${sessions.messages.length}`, role: 'assistant', content: 'thinking…', isIntermediate: true })
        sessions.messages.push({ id: `m${sessions.messages.length}`, role: 'assistant', content: 'Done: totals are in D2:D5.' })
      },
      getSession: async () => ({ isProcessing: sessions.processing, messages: sessions.messages }),
    }
    bridge = new OfficeBridge({ dataDir: join(dir, 'data'), assetsDir: assets, appVersion: '0.15.8', sessions: host })
    await bridge.start(port)
    ca = bridge.certificates!.caPem
  })

  afterEach(async () => { await bridge.stop() })

  overHttps('serves the task pane, icons and manifests over trusted HTTPS', async () => {
    const page = await call('GET', '/taskpane.html')
    expect(page.status).toBe(200)
    expect(page.body).toContain('<title>Nexgile</title>')
    expect((await call('GET', '/assets/icon-32.png')).status).toBe(200)
    expect((await call('GET', '/manifest/powerpoint.xml')).body).toContain(`https://localhost:${port}/taskpane.html?host=powerpoint`)
    expect((await call('GET', '/../data/clients.json')).status).toBe(404)
    expect((await call('GET', '/taskpane.ts')).status).toBe(404)
  })

  overHttps('refuses other Host names and cross-site origins', async () => {
    expect((await call('GET', '/api/status', undefined, { headers: { Host: `evil.example:${port}` } })).status).toBe(421)
    expect((await call('POST', '/api/pair', { code: '1' }, { headers: { Origin: 'https://evil.example' } })).status).toBe(403)
    const status = await call('GET', '/api/status', undefined, { headers: { Origin: `https://localhost:${port}` } })
    expect(status.body).toEqual({ app: 'Nexgile Code', version: '0.15.8', paired: false })
  })

  overHttps('pairs with the one-time code and stores only a hash of the token', async () => {
    expect((await call('POST', '/api/pair', { code: '000000x' })).status).toBe(403)
    const code = bridge.getPairingCode().code
    const paired = await call('POST', '/api/pair', { code: ` ${code.slice(0, 3)} ${code.slice(3)} `, host: 'excel' })
    expect(paired.status).toBe(200)
    const token = paired.body.token as string
    expect(token.length).toBeGreaterThan(30)
    expect((await call('POST', '/api/pair', { code })).status).toBe(403) // used up
    expect((await call('GET', '/api/status', undefined, { token })).body.paired).toBe(true)
    const stored = readFileSync(join(dir, 'data', 'clients.json'), 'utf8')
    expect(stored).not.toContain(token)
    expect(bridge.pairedClientCount).toBe(1)
    // A restarted bridge still knows the add-in.
    const again = new OfficeBridge({ dataDir: join(dir, 'data') })
    expect(again.pairedClientCount).toBe(1)
  })

  overHttps('limits wrong pairing codes', async () => {
    for (let i = 0; i < 5; i++) expect((await call('POST', '/api/pair', { code: 'nope' })).status).toBe(403)
    const code = bridge.getPairingCode().code
    expect((await call('POST', '/api/pair', { code })).status).toBe(429)
  })

  overHttps('requires a token for the document API', async () => {
    expect((await call('POST', '/api/hello', { documentId: 'abcdefgh', host: 'excel' })).status).toBe(401)
    expect((await call('POST', '/api/hello', { documentId: 'abcdefgh', host: 'excel' }, { token: 'made-up' })).status).toBe(401)
    expect((await call('POST', '/api/hello', {}, { token: await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx') })).status).toBe(400)
  })

  overHttps('shares each document context with the agent and the other documents', async () => {
    const excel = await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx')
    const ppt = await pairAndHello('powerpoint', 'doc-ppt-1', 'Review.pptx')
    const context = { app: 'excel', selection: { address: 'Sheet1!A1:B2', values: [['Region', 'Revenue'], ['North', 120]] } }
    expect((await call('POST', '/api/context', { documentId: 'doc-excel-1', selection: 'Sheet1!A1:B2', context }, { token: excel })).status).toBe(200)

    const docs = bridge.listDocuments()
    // Most recently active first (Excel just shared its selection).
    expect(docs.map(d => [d.host, d.name, d.connected])).toEqual([['excel', 'Budget.xlsx', true], ['powerpoint', 'Review.pptx', true]])
    expect(docs.find(d => d.host === 'excel')!.selection).toBe('Sheet1!A1:B2')
    expect(bridge.getContext('doc-excel-1').documents[0]!.context).toEqual(context)
    expect(bridge.getContext().documents).toHaveLength(2)
    expect(() => bridge.getContext('missing')).toThrow('office_list_documents')

    // PowerPoint's add-in sees the Excel selection, but not its own document.
    const shared = await call('GET', '/api/shared?documentId=doc-ppt-1', undefined, { token: ppt })
    expect(shared.body.documents).toHaveLength(1)
    expect(shared.body.documents[0].name).toBe('Budget.xlsx')
    expect(shared.body.documents[0].context.selection.values[1]).toEqual(['North', 120])
    expect((await call('POST', '/api/context', { documentId: 'doc-ppt-1', context: 'x'.repeat(300_000) }, { token: ppt })).status).toBe(413)
  })

  overHttps('runs agent actions through the long poll and returns the add-in result', async () => {
    const token = await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx')
    const poll = call('GET', '/api/actions?documentId=doc-excel-1&wait=5000', undefined, { token })
    await Bun.sleep(50)
    const pending = bridge.runAction({ host: 'excel', action: 'write_range', params: { address: 'A1', values: [[1]] } })
    const delivered = await poll
    expect(delivered.body.actions).toHaveLength(1)
    const action = delivered.body.actions[0]
    expect(action.action).toBe('write_range')
    expect(action.params).toEqual({ address: 'A1', values: [[1]] })
    await call('POST', '/api/actions/result', { documentId: 'doc-excel-1', id: action.id, ok: true, result: { address: 'Sheet1!A1' } }, { token })
    expect(await pending).toEqual({ documentId: 'doc-excel-1', result: { address: 'Sheet1!A1' } })

    // A queued action is handed out on the next poll; a failure comes back as an error.
    const failing = bridge.runAction({ host: 'excel', documentId: 'doc-excel-1', action: 'add_sheet', params: { name: 'Data' } }).then(() => null, (error: Error) => error)
    const next = await call('GET', '/api/actions?documentId=doc-excel-1&wait=0', undefined, { token })
    await call('POST', '/api/actions/result', { documentId: 'doc-excel-1', id: next.body.actions[0].id, ok: false, error: 'A sheet named Data already exists' }, { token })
    expect((await failing)?.message).toBe('A sheet named Data already exists')
  })

  overHttps('explains which document is missing', async () => {
    await expect(bridge.runAction({ host: 'powerpoint', action: 'read_slides', params: {} })).rejects.toThrow('No PowerPoint document is connected')
    await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx')
    await expect(bridge.runAction({ host: 'powerpoint', documentId: 'doc-excel-1', action: 'read_slides', params: {} })).rejects.toThrow('open in Excel, not PowerPoint')
  })

  overHttps('reads the .pptx for insert_pptx so the add-in gets the bytes', async () => {
    const token = await pairAndHello('powerpoint', 'doc-ppt-1', 'Review.pptx')
    const file = join(dir, 'deck.pptx')
    writeFileSync(file, Buffer.from('PK fake deck'))
    await expect(bridge.runAction({ host: 'powerpoint', action: 'insert_pptx', params: { path: 'relative.pptx' } })).rejects.toThrow('absolute path')
    const pending = bridge.runAction({ host: 'powerpoint', action: 'insert_pptx', params: { path: file, afterSlide: 2 } })
    const delivered = await call('GET', '/api/actions?documentId=doc-ppt-1&wait=0', undefined, { token })
    expect(delivered.body.actions[0].params.base64).toBe(Buffer.from('PK fake deck').toString('base64'))
    expect(delivered.body.actions[0].params.fileName).toBe('deck.pptx')
    await call('POST', '/api/actions/result', { documentId: 'doc-ppt-1', id: delivered.body.actions[0].id, ok: true, result: { inserted: 'deck.pptx' } }, { token })
    await pending
  })

  overHttps('starts a chat for the document with its context, and shows the conversation', async () => {
    const token = await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx')
    await pairAndHello('powerpoint', 'doc-ppt-1', 'Review.pptx')
    await call('POST', '/api/context', { documentId: 'doc-excel-1', selection: 'Sheet1!A1:B2', context: { values: [[1, 2]] } }, { token })
    expect((await call('POST', '/api/ask', { documentId: 'doc-excel-1', text: '  ' }, { token })).status).toBe(400)
    const asked = await call('POST', '/api/ask', { documentId: 'doc-excel-1', text: 'Add a total row' }, { token })
    expect(asked.body).toEqual({ sessionId: 'session-1' })
    await Bun.sleep(10)
    expect(sessions.created).toEqual([{ workspaceId: 'ws-1', name: 'Excel: Budget.xlsx' }])
    const sent = sessions.sent[0]!.text
    expect(sent).toContain('documentId "doc-excel-1"')
    expect(sent).toContain('Selected: Sheet1!A1:B2')
    expect(sent).toContain('PowerPoint "Review.pptx" (documentId "doc-ppt-1")')
    expect(sent.endsWith('Add a total row')).toBe(true)
    expect(stripOfficeContext(sent)).toBe('Add a total row')

    sessions.processing = true
    const convo = await call('GET', '/api/conversation?documentId=doc-excel-1', undefined, { token })
    expect(convo.body.processing).toBe(true)
    expect(convo.body.messages.map((m: any) => [m.role, m.text])).toEqual([
      ['user', 'Add a total row'],
      ['tool', 'Writing totals'],
      ['assistant', 'Done: totals are in D2:D5.'],
    ])
    expect(bridge.listDocuments().find(d => d.id === 'doc-excel-1')!.sessionId).toBe('session-1')
    expect(readableToolName('mcp__session__office_list_documents')).toBe('Office list documents')
    expect(readableToolName(undefined)).toBe('Tool')
  })

  overHttps('disconnecting a document signs its add-in out', async () => {
    const token = await pairAndHello('excel', 'doc-excel-1', 'Budget.xlsx')
    const waiting = call('GET', '/api/actions?documentId=doc-excel-1&wait=5000', undefined, { token })
    await Bun.sleep(30)
    expect(bridge.disconnectDocument('doc-excel-1')).toBe(true)
    expect((await waiting).body.actions).toEqual([])
    expect((await call('POST', '/api/hello', { documentId: 'doc-excel-1', host: 'excel' }, { token })).status).toBe(401)
    expect(bridge.listDocuments()).toEqual([])
  })

  it('reports a port that is taken', async () => {
    const other = new OfficeBridge({ dataDir: join(dir, 'data2') })
    await expect(other.start(port)).rejects.toThrow(`Port ${port} is already in use`)
    await other.stop()
  })
})
