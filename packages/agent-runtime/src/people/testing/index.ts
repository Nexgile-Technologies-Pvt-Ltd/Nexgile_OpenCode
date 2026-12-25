/** A mail server for tests, on this machine. It keeps what it gets, and gives the answers that a test wants. */
import { createServer, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'

export interface TestMailServer {
  url: string
  /** The mails as they came, with their heads. */
  mails: string[]
  /** What it says to `RCPT TO`, `MAIL FROM`, the login and `STARTTLS`, and after the text. `hang` closes the line. */
  answers: { recipient: string; sender: string; login: string; encryption: string; end: string }
  /** How long it thinks before its first word, and before it answers to the text of a mail. */
  waitMs: { greeting: number; end: number }
  /** What it answers when nobody changes it. */
  reset(): void
  stop(): Promise<void>
}

const KIND = { recipient: '250 ok', sender: '250 ok', login: '235 come in', encryption: '502 5.5.1 not here', end: '250 kept' }

/** `tls`: it speaks TLS from the first byte on, as at the port of `smtps://`. */
export async function startMailServer(tls?: { cert: string; key: string }): Promise<TestMailServer> {
  const mails: string[] = []
  const answers = { ...KIND }
  const waitMs = { greeting: 0, end: 0 }
  const serve = (socket: Socket) => {
    let text: string | null = null
    const say = (answer: string) => void (answer === 'hang' ? socket.destroy() : socket.write(`${answer}\r\n`))
    const sayAfter = (ms: number, answer: string) => (ms === 0 ? say(answer) : void setTimeout(() => socket.writable && say(answer), ms))
    socket.on('error', () => {})
    sayAfter(waitMs.greeting, '220 test')
    socket.on('data', chunk => {
      if (text !== null) {
        text += chunk.toString()
        if (!text.endsWith('\r\n.\r\n')) return
        if (answers.end.startsWith('2')) mails.push(text.slice(0, -5))
        text = null
        return sayAfter(waitMs.end, answers.end)
      }
      for (const command of chunk.toString().split('\r\n').filter(Boolean)) {
        if (/^RCPT/i.test(command)) say(answers.recipient)
        else if (/^MAIL/i.test(command)) say(answers.sender)
        else if (/^EHLO/i.test(command)) say('250-test\r\n250 AUTH PLAIN')
        else if (/^AUTH/i.test(command)) say(answers.login)
        else if (/^STARTTLS/i.test(command)) say(answers.encryption)
        else if (/^QUIT/i.test(command)) socket.end('221 bye\r\n')
        else if (/^DATA/i.test(command)) {
          text = ''
          say('354 go on')
        } else say('250 ok')
      }
    })
  }
  const server = tls ? createTlsServer(tls, serve) : createServer(serve)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `${tls ? 'smtps://agents:made-up@localhost' : 'smtp://agents:made-up@127.0.0.1'}:${(server.address() as { port: number }).port}`,
    mails,
    answers,
    waitMs,
    reset() {
      mails.length = 0
      Object.assign(answers, KIND)
      Object.assign(waitMs, { greeting: 0, end: 0 })
    },
    stop: () => new Promise(resolve => server.close(() => resolve())),
  }
}
