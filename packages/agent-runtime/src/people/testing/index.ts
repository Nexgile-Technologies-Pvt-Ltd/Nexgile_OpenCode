/** A mail server for tests, on this machine. It keeps what it gets, and gives the answers that a test wants. */
import { createServer, type Socket } from 'node:net'
import { createServer as createTlsServer, TLSSocket } from 'node:tls'

export interface TestMailServer {
  url: string
  /** The mails as they came, with their heads. */
  mails: string[]
  /** What it says to `RCPT TO`, `MAIL FROM`, the login and `STARTTLS`, and after the text. `hang` closes the line. */
  answers: { recipient: string; sender: string; login: string; encryption: string; end: string }
  /** Who has asked to come in: the name and the password or the token. */
  logins: Array<{ user: string; password?: string; token?: string }>
  /** As a server that takes no passwords: it offers `XOAUTH2`, and this says which tokens it takes. What it does not take, it answers as Microsoft 365 does. */
  takes: ((token: string) => boolean) | null
  /** How long it thinks before its first word, and before it answers to the text of a mail. */
  waitMs: { greeting: number; end: number }
  /** What it answers when nobody changes it. */
  reset(): void
  stop(): Promise<void>
}

const KIND = { recipient: '250 ok', sender: '250 ok', login: '235 come in', encryption: '502 5.5.1 not here', end: '250 kept' }

/** The words of Microsoft 365 for a token that it does not take, and for a password where passwords are switched off. */
const NO = { token: '535 5.7.3 Authentication unsuccessful [made-up.example.com]', password: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled. [made-up.example.com]' }

/** `tls`: it speaks TLS from the first byte on, as at the port of `smtps://`. With `later` it begins in the open and takes no login before `STARTTLS`, as at the port 587. */
export async function startMailServer(tls?: { cert: string; key: string; later?: boolean }): Promise<TestMailServer> {
  const mails: string[] = []
  const answers = { ...KIND }
  const waitMs = { greeting: 0, end: 0 }
  const logins: TestMailServer['logins'] = []
  const signIn = (command: string): string => {
    const [, kind, text = ''] = command.split(' ')
    const said = Buffer.from(text, 'base64').toString()
    if (kind?.toUpperCase() === 'XOAUTH2') {
      const [, user = '', token = ''] = /^user=([^\x01]*)\x01auth=Bearer ([^\x01]*)\x01\x01$/.exec(said) ?? []
      logins.push({ user, token })
      return server.takes?.(token) ? answers.login : NO.token
    }
    const [, user = '', password = ''] = said.split('\0')
    logins.push({ user, password })
    return server.takes === null ? answers.login : NO.password
  }
  const serve = (socket: Socket, isOpen = tls?.later === true) => {
    let text: string | null = null
    const say = (answer: string) => void (answer === 'hang' ? socket.destroy() : socket.write(`${answer}\r\n`))
    const sayAfter = (ms: number, answer: string) => (ms === 0 ? say(answer) : void setTimeout(() => socket.writable && say(answer), ms))
    socket.on('error', () => {})
    const hear = (chunk: Buffer) => {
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
        else if (/^EHLO/i.test(command)) say(`250-test\r\n250 ${isOpen ? 'STARTTLS' : `AUTH ${server.takes === null ? 'PLAIN' : 'PLAIN XOAUTH2'}`}`)
        else if (/^AUTH/i.test(command)) say(isOpen ? '530 5.7.0 STARTTLS first' : signIn(command))
        else if (/^STARTTLS/i.test(command)) {
          if (!isOpen) return say(answers.encryption)
          socket.off('data', hear)
          say('220 go on')
          return void serve(new TLSSocket(socket, { isServer: true, cert: tls!.cert, key: tls!.key }), false)
        } else if (/^QUIT/i.test(command)) socket.end('221 bye\r\n')
        else if (/^DATA/i.test(command)) {
          text = ''
          say('354 go on')
        } else say('250 ok')
      }
    }
    socket.on('data', hear)
    return sayAfter
  }
  const greet = (socket: Socket) => serve(socket)(waitMs.greeting, '220 test')
  const listener = tls && !tls.later ? createTlsServer(tls, greet) : createServer(greet)
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve))
  const server: TestMailServer = {
    url: `${!tls ? 'smtp://agents:made-up@127.0.0.1' : `smtp${tls.later ? '' : 's'}://agents:made-up@localhost`}:${(listener.address() as { port: number }).port}`,
    mails,
    answers,
    logins,
    takes: null,
    waitMs,
    reset() {
      mails.length = logins.length = 0
      server.takes = null
      Object.assign(answers, KIND)
      Object.assign(waitMs, { greeting: 0, end: 0 })
    },
    stop: () => new Promise(resolve => listener.close(() => resolve())),
  }
  return server
}
