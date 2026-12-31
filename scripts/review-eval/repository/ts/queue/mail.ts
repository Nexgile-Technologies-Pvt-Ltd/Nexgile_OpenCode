import type { Handler } from './queue'

export interface Mailer {
  /** The same `key` twice sends one mail. */
  send(mail: { key: string; to: string; subject: string; text: string }): Promise<void>
}

export const mailHandler =
  (mailer: Mailer): Handler =>
  async (job) => {
    const { to, subject, text } = job.payload as { to: string; subject: string; text: string }
    await mailer.send({ key: job.id, to, subject, text })
  }
