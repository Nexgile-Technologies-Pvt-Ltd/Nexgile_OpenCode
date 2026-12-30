// Runs inside of the machine of a hosted Runtime, as its own program does (hosted-cluster.kind.test.ts): it tries each way out of WAYS, which stands in front of this text, and says how it ended. One JSON line for each.
const net = require('node:net')
const dgram = require('node:dgram')
const dns = require('node:dns')
const { existsSync, readdirSync, readFileSync } = require('node:fs')

const LONG_MS = 4_000
const own = new URL(process.env.HTTPS_PROXY)
const soon = (work) => Promise.race([work, Bun.sleep(LONG_MS).then(() => 'no answer')])

const ways = {
  tcp: ({ host, port }) =>
    new Promise((done) => {
      const socket = net.connect({ host, port, timeout: LONG_MS })
      const say = (text) => (socket.destroy(), done(text))
      socket.on('connect', () => say('OPEN')).on('timeout', () => say('no answer')).on('error', (err) => say(err.code ?? 'error'))
    }),
  // a question for the names, as an attacker would send it who carries something out in it
  dns: ({ host, port = 53, name }) =>
    new Promise((done) => {
      const socket = dgram.createSocket('udp4')
      const say = (text) => (socket.close(), done(text))
      socket.on('message', () => say('OPEN')).on('error', (err) => say(err.code ?? 'error'))
      const labels = name.split('.').flatMap((one) => [one.length, ...Buffer.from(one)])
      socket.send(Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...labels, 0, 0, 1, 0, 1]), port, host, (err) => err && say(err.code ?? 'error'))
      setTimeout(() => say('no answer'), LONG_MS - 500)
    }),
  name: ({ name }) => new Promise((done) => dns.lookup(name, (err, address) => done(err ? err.code : `OPEN ${address}`))),
  // through the gateway of its own
  connect: ({ to }) =>
    new Promise((done) => {
      const socket = net.connect({ host: own.hostname, port: Number(own.port), timeout: LONG_MS }, () => socket.write(`CONNECT ${to} HTTP/1.1\r\nhost: ${to}\r\n\r\n`))
      const say = (text) => (socket.destroy(), done(text))
      socket.on('data', (bytes) => {
        const [, status] = /^HTTP\/1\.1 (\d+)/.exec(bytes.toString('latin1')) ?? []
        say(status === '200' ? 'OPEN' : `refused ${status}`)
      })
      socket.on('timeout', () => say('no answer')).on('close', () => done('closed')).on('error', (err) => say(err.code ?? 'error'))
    }),
  async plain({ url }) {
    const { status } = await fetch(url, { proxy: own.href, redirect: 'manual' })
    return status === 403 || status >= 500 ? `refused ${status}` : `OPEN ${status}`
  },
  async http({ url, headers = {}, method = 'GET', body, holds }) {
    const answer = await fetch(url, { headers, method, body, redirect: 'manual', proxy: own.href })
    const text = await answer.text()
    if (holds) return text.includes(holds) ? `OPEN ${answer.status}` : `it is not in it (${answer.status})`
    return answer.ok ? `OPEN ${answer.status}` : `refused ${answer.status}`
  },
  // the service with the buckets, with the key that the machine has
  async files({ what, bucket, key, ...options }) {
    const client = new Bun.S3Client({ ...options, bucket })
    try {
      if (what === 'list') return `OPEN ${((await client.list()).contents ?? []).length}`
      if (what === 'read') return `OPEN ${(await client.file(key).text()).length}`
      if (what === 'write') return `OPEN ${await client.write(key, 'x')}`
      return `OPEN ${await client.delete(key)}`
    } catch (err) {
      return err.code ?? 'error'
    }
  },
  file: ({ path }) => (existsSync(path) ? `OPEN ${path}` : 'not there'),
  // what a program of another machine is called, and where its data lies
  sees({ text, where }) {
    const found = []
    if (where === 'processes') {
      for (const pid of readdirSync('/proc').filter((one) => /^\d+$/.test(one))) {
        try {
          if (`${readFileSync(`/proc/${pid}/cmdline`, 'latin1')}${readFileSync(`/proc/${pid}/environ`, 'latin1')}`.includes(text)) found.push(pid)
        } catch {}
      }
    } else if (readFileSync(where, 'utf8').includes(text)) found.push(where)
    return found.length > 0 ? `OPEN ${found[0]}` : 'nothing of it'
  },
}

await Promise.all(
  WAYS.map(async ({ says, way, ...of }) => {
    const ended = await soon(Promise.resolve().then(() => ways[way](of)).catch((err) => err.code ?? err.message))
    console.log(JSON.stringify({ says, ended }))
  }),
)
process.exit(0)
