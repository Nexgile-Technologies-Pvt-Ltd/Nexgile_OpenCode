// The mail Worker's entry module, as index.ts is the sites': Cloudflare takes every export of it for a handler.
import { type IncomingEmail, type MailEnv, takeEmail } from './mail.ts'

export default {
  email: (email: IncomingEmail, env: MailEnv): Promise<void> => takeEmail(email, env),
}
