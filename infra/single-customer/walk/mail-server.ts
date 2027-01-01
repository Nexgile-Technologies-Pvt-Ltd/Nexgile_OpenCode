/** The made-up company's mail server: SMTP over TLS with a name and a password. It keeps what it was given; nothing goes on from here. */
import { createServer } from 'node:tls'
import type { AddressInfo } from 'node:net'

export const MAIL_LOGIN = { user: 'cowork', password: 'made-up-mail-password' }

export interface Mail { to: string[]; subject: string; text: string }

/** What a person reads of a message: its text part, with the line ends and the characters back in their place. */
export function readable(message: string): { subject: string; text: string } {
  const [head = ''] = message.split('\r\n\r\n', 1)
  const words = (encoded: string) => encoded.replace(/\r\n[ \t]/g, '').replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?(b|q)\?([^?]*)\?=/gi, (_, how: string, text: string) =>
    how.toLowerCase() === 'b' ? Buffer.from(text, 'base64').toString() : quoted(text.replace(/_/g, ' ')))
  const quoted = (text: string) => Buffer.from(text.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString()
  const subject = words(/^subject: ((?:.|\r\n[ \t])*)/im.exec(head)?.[1] ?? '')
  const boundary = /boundary="?([^"\r\n;]+)"?/i.exec(head)?.[1]
  const part = boundary ? message.split(`--${boundary}`).find((one) => /content-type: text\/plain/i.test(one)) ?? '' : message
  const at = part.indexOf('\r\n\r\n')
  const body = part.slice(at + 4).trim()
  const how = /content-transfer-encoding: (\S+)/i.exec(part.slice(0, at))?.[1]?.toLowerCase()
  return { subject, text: how === 'base64' ? Buffer.from(body, 'base64').toString() : how === 'quoted-printable' ? quoted(body) : body }
}

export async function startMailServer(tls: { cert: string; key: string }, o: { port: number; host: string; got(mail: Mail): void }): Promise<{ port: number; stop(): void }> {
  const server = createServer(tls, (line) => {
    let [rest, message, inMessage, isKnown] = ['', '', false, false]
    let to: string[] = []
    const say = (text: string) => void line.write(`${text}\r\n`)
    say('220 mail.acme.test ESMTP')
    line.on('error', () => line.destroy())
    line.on('data', (bytes) => {
      rest += bytes.toString('latin1')
      for (let end = rest.indexOf('\r\n'); end >= 0; end = rest.indexOf('\r\n')) {
        const one = rest.slice(0, end)
        rest = rest.slice(end + 2)
        if (inMessage) {
          if (one !== '.') {
            message += `${one.startsWith('.') ? one.slice(1) : one}\r\n`
            continue
          }
          o.got({ to, ...readable(Buffer.from(message, 'latin1').toString()) })
          ;[inMessage, message, to] = [false, '', []]
          say('250 kept')
          continue
        }
        const verb = one.slice(0, 4).toUpperCase()
        if (verb === 'EHLO' || verb === 'HELO') line.write('250-mail.acme.test\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n')
        else if (verb === 'AUTH') {
          const [, , given = ''] = one.split(' ')
          isKnown = Buffer.from(given, 'base64').toString() === `\0${MAIL_LOGIN.user}\0${MAIL_LOGIN.password}`
          say(isKnown ? '235 welcome' : '535 not known')
        } else if (verb === 'MAIL') say(isKnown ? '250 ok' : '530 sign in first')
        else if (verb === 'RCPT') {
          to.push(/<([^>]*)>/.exec(one)?.[1] ?? '')
          say('250 ok')
        } else if (verb === 'DATA') {
          inMessage = true
          say('354 go on')
        } else if (verb === 'QUIT') {
          say('221 bye')
          line.end()
        } else say('250 ok')
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(o.port, o.host, resolve))
  return { port: (server.address() as AddressInfo).port, stop: () => void server.close() }
}
