/**
 * A minimal SMTP server for tests (RFC 5321 plain text, no TLS): it answers the greeting, EHLO, MAIL, RCPT, DATA and
 * QUIT, records each message it accepted, and can be told to answer RCPT or the end of DATA with another reply
 * (`451 4.3.0 try later`, `550 5.1.1 <x@y> unknown`). `starttls: true` only advertises STARTTLS and answers it with
 * 454, so a client that requires TLS gives up.
 */
import type { Socket, TCPSocketListener } from 'bun'

export interface FakeSmtpMessage {
  from: string
  to: string[]
  data: string
}

export interface FakeSmtp {
  port: number
  url: string
  messages: FakeSmtpMessage[]
  /** Replies for the next messages' end of DATA, in order (then 250). */
  replyToData: string[]
  /** Replies for the next RCPT commands, in order (then 250). */
  replyToRcpt: string[]
  /** How long it looks at each message before it answers. It has it from then on, as a real one that looks for viruses or keeps its yes back. */
  thinksMs: number
  /** Who has asked to come in: the name, and the password or the token. */
  logins: Array<{ user: string; password?: string; token?: string }>
  stop(): void
}

interface State {
  buf: string
  inData: boolean
  from: string
  to: string[]
  data: string[]
}

/** The words of Microsoft 365 for a token that it does not take, and for a password where passwords are switched off. */
const NO = { token: '535 5.7.3 Authentication unsuccessful [made-up.example.com]', password: '535 5.7.139 Authentication unsuccessful, basic authentication is disabled. [made-up.example.com]' }

/** `isSilent`: it takes the connection and never says a word. `takes`: it wants a login, takes no password, and says which tokens it takes. */
export function startFakeSmtp(o: { starttls?: boolean; isSilent?: boolean; takes?: (token: string) => boolean } = {}): FakeSmtp {
  const messages: FakeSmtpMessage[] = []
  const server: FakeSmtp = { port: 0, url: '', messages, replyToData: [], replyToRcpt: [], thinksMs: 0, logins: [], stop: () => {} }
  const states = new WeakMap<Socket<undefined>, State>()
  const reply = (s: Socket<undefined>, line: string) => s.write(`${line}\r\n`)

  const listener: TCPSocketListener<undefined> = Bun.listen<undefined>({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open(s) {
        states.set(s, { buf: '', inData: false, from: '', to: [], data: [] })
        if (!o.isSilent) reply(s, '220 fake-smtp ready')
      },
      data(s, chunk) {
        const st = states.get(s)
        if (!st) return
        st.buf += Buffer.from(chunk).toString('utf8')
        let i: number
        while ((i = st.buf.indexOf('\r\n')) >= 0) {
          const line = st.buf.slice(0, i)
          st.buf = st.buf.slice(i + 2)
          if (st.inData) {
            if (line === '.') {
              st.inData = false
              const r = server.replyToData.shift() ?? '250 2.0.0 queued'
              if (r.startsWith('2')) messages.push({ from: st.from, to: [...st.to], data: st.data.join('\r\n') })
              st.data = []
              st.to = []
              if (server.thinksMs > 0) setTimeout(() => reply(s, r), server.thinksMs)
              else reply(s, r)
            } else st.data.push(line.startsWith('..') ? line.slice(1) : line)
            continue
          }
          const cmd = line.slice(0, 4).toUpperCase()
          if (cmd === 'EHLO' && o.takes) reply(s, '250-fake-smtp\r\n250-8BITMIME\r\n250 AUTH LOGIN PLAIN XOAUTH2')
          else if (cmd === 'AUTH' && o.takes) {
            const said = Buffer.from(line.split(' ')[2] ?? '', 'base64').toString()
            const [, user = '', token = ''] = /^user=([^\x01]*)\x01auth=Bearer ([^\x01]*)\x01\x01$/.exec(said) ?? []
            const isToken = /^AUTH XOAUTH2 /i.test(line)
            server.logins.push(isToken ? { user, token } : { user: said.split('\0')[1] ?? '', password: said.split('\0')[2] ?? '' })
            reply(s, !isToken ? NO.password : o.takes(token) ? '235 2.7.0 Authentication successful' : NO.token)
          } else if (cmd === 'EHLO') reply(s, o.starttls ? '250-fake-smtp\r\n250-STARTTLS\r\n250 8BITMIME' : '250-fake-smtp\r\n250-8BITMIME\r\n250 SMTPUTF8')
          else if (cmd === 'HELO') reply(s, '250 fake-smtp')
          else if (cmd === 'STAR') reply(s, '454 4.7.0 TLS not available')
          else if (cmd === 'MAIL') {
            st.from = /<([^>]*)>/.exec(line)?.[1] ?? ''
            reply(s, '250 2.1.0 ok')
          } else if (cmd === 'RCPT') {
            const r = server.replyToRcpt.shift() ?? '250 2.1.5 ok'
            if (r.startsWith('2')) st.to.push(/<([^>]*)>/.exec(line)?.[1] ?? '')
            reply(s, r)
          } else if (cmd === 'DATA') {
            st.inData = true
            reply(s, '354 go ahead')
          } else if (cmd === 'RSET') {
            st.to = []
            reply(s, '250 ok')
          } else if (cmd === 'QUIT') {
            reply(s, '221 bye')
            s.end()
          } else reply(s, '502 5.5.2 unknown command')
        }
      },
    },
  })
  server.port = listener.port
  server.url = `smtp://127.0.0.1:${listener.port}`
  server.stop = () => listener.stop(true)
  return server
}

/** A port where nothing listens (for "connection refused"). */
export function closedPort(): number {
  const l = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = l.port
  l.stop(true)
  return port
}
