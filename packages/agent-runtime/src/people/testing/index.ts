/** A mail server for tests, on this machine. It keeps what it gets, and gives the answers that a test wants. */
import { createServer } from 'node:net'

export interface TestMailServer {
  url: string
  /** The mails as they came, with their heads. */
  mails: string[]
  /** What it says to `RCPT TO`, `MAIL FROM` and the login. `hang` closes the line. */
  answers: { recipient: string; sender: string; login: string }
  /** What it answers when nobody changes it. */
  reset(): void
  stop(): Promise<void>
}

const KIND = { recipient: '250 ok', sender: '250 ok', login: '235 come in' }

export async function startMailServer(): Promise<TestMailServer> {
  const mails: string[] = []
  const answers = { ...KIND }
  const server = createServer(socket => {
    let text: string | null = null
    const say = (answer: string) => void (answer === 'hang' ? socket.destroy() : socket.write(`${answer}\r\n`))
    socket.on('error', () => {})
    say('220 test')
    socket.on('data', chunk => {
      if (text !== null) {
        text += chunk.toString()
        if (!text.endsWith('\r\n.\r\n')) return
        mails.push(text.slice(0, -5))
        text = null
        return say('250 kept')
      }
      for (const command of chunk.toString().split('\r\n').filter(Boolean)) {
        if (/^RCPT/i.test(command)) say(answers.recipient)
        else if (/^MAIL/i.test(command)) say(answers.sender)
        else if (/^EHLO/i.test(command)) say('250-test\r\n250 AUTH PLAIN')
        else if (/^AUTH/i.test(command)) say(answers.login)
        else if (/^QUIT/i.test(command)) socket.end('221 bye\r\n')
        else if (/^DATA/i.test(command)) {
          text = ''
          say('354 go on')
        } else say('250 ok')
      }
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `smtp://agents:made-up@127.0.0.1:${(server.address() as { port: number }).port}`,
    mails,
    answers,
    reset() {
      mails.length = 0
      Object.assign(answers, KIND)
    },
    stop: () => new Promise(resolve => server.close(() => resolve())),
  }
}
