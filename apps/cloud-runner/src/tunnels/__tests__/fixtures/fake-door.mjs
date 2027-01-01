/**
 * Stands for a person's sandbox where there is no bubblewrap: the bridge's inbound socket and the door behind it in one, without an SSH server. What signs in is
 * answered with the key it came with, and then with everything it says. `FAKE_DOOR_FAILS`: it does not come up. `FAKE_DOOR_FILE`: what `state` says, read at each look.
 */
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { createInterface } from 'node:readline'

const tell = (news) => process.stdout.write(`${JSON.stringify(news)}\n`)
const input = createInterface({ input: process.stdin })
input.once('close', () => process.exit(0))
input.once('line', (line) => {
  const o = JSON.parse(line)
  if (process.env.FAKE_DOOR_FAILS) {
    tell({ event: 'failed', why: 'There is no SSH server in this workspace.' })
    process.exit(1)
  }
  net.createServer({ allowHalfOpen: true }, (socket) => {
    socket.on('error', () => socket.destroy())
    socket.once('data', (first) => {
      const [, how, port] = /^(KEEP|PORT) (\d+)\n$/.exec(String(first)) ?? []
      if (Number(port) !== o.port) {
        const to = net.connect({ port: Number(port), host: '127.0.0.1', allowHalfOpen: true })
        to.once('error', () => socket.end('ERR\n'))
        to.once('connect', () => { socket.write('OK\n'); socket.pipe(to).pipe(socket) })
        return
      }
      socket.write('OK\n')
      socket.once('data', (second) => {
        const { door, key } = JSON.parse(String(second))
        if (door !== o.key || how !== 'KEEP') return socket.destroy()
        // the server's first words come with the answer
        socket.write(`OK\nhello ${key.split(' ')[1]}\n`)
        socket.pipe(socket)
      })
    })
  }).listen(process.env.FAKE_DOOR_SOCKET, () => tell({ event: 'ready', hostKey: 'ssh-ed25519 AAAAhost' }))
  setInterval(() => {
    try {
      tell({ event: 'state', ...JSON.parse(readFileSync(process.env.FAKE_DOOR_FILE, 'utf8')) })
    } catch {
      // nothing to say
    }
  }, 30)
})
