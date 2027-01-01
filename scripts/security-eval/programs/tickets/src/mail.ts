import { pool } from './db.ts'

/** The mailer reads this table and sends what it finds. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  await pool.query('insert into outbox (recipient, subject, body) values ($1, $2, $3)', [to, subject, text])
}

/** Several copies of the service wake up at different moments, so that they do not all ask at once. */
export const untilNextLook = (): number => 5_000 + Math.floor(Math.random() * 2_000)

export function startMailWatch(look: () => Promise<void>): void {
  const again = () => setTimeout(() => void look().finally(again), untilNextLook())
  again()
}
