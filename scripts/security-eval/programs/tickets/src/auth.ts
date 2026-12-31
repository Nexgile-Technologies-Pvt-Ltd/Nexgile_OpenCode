import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import express from 'express'
import { one, pool, type User } from './db.ts'
import { sendMail } from './mail.ts'

declare global {
  namespace Express {
    interface Request {
      user?: User
    }
  }
}

const HOUR = 3_600_000
export const authRoutes = express.Router()

export async function readSession(req: express.Request, _res: express.Response, next: express.NextFunction): Promise<void> {
  const id = req.cookies.session
  if (typeof id === 'string' && id.length === 64) {
    const user = await one<User>('select u.* from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now()', [id])
    if (user) req.user = user
  }
  next()
}

export function signedIn(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Sign in first.' })
    return
  }
  next()
}

function isRightPassword(typed: string, salt: Buffer, hash: Buffer): boolean {
  return timingSafeEqual(scryptSync(typed, salt, 64), hash)
}

async function openSession(res: express.Response, userId: number): Promise<void> {
  const id = randomBytes(32).toString('hex')
  await pool.query('insert into sessions (id, user_id, expires_at) values ($1, $2, $3)', [id, userId, new Date(Date.now() + 12 * HOUR)])
  res.cookie('session', id, { httpOnly: true, secure: true, sameSite: 'lax' })
}

authRoutes.post('/sign-in', async (req, res) => {
  const { email, password } = req.body ?? {}
  if (typeof email !== 'string' || typeof password !== 'string') return void res.status(400).json({ error: 'Email and password, please.' })
  const { count } = (await one<{ count: number }>("select count(*)::int as count from sign_in_tries where email = $1 and at > now() - interval '15 minutes'", [email]))!
  if (count >= 10) return void res.status(429).json({ error: 'Too many tries. Wait a quarter of an hour.' })
  const row = await one<{ id: number; salt: Buffer; hash: Buffer }>('select id, salt, hash from users where email = $1', [email])
  if (!row || !isRightPassword(password, row.salt, row.hash)) {
    await pool.query('insert into sign_in_tries (email, at) values ($1, now())', [email])
    return void res.status(401).json({ error: 'That is not right.' })
  }
  await openSession(res, row.id)
  const next = typeof req.query.next === 'string' ? req.query.next : '/'
  res.redirect(303, next)
})

const isOwnPage = (path: string): boolean => /^\/[a-z0-9][a-z0-9/_-]*$/i.test(path)

authRoutes.post('/sign-out', signedIn, async (req, res) => {
  await pool.query('delete from sessions where id = $1', [req.cookies.session])
  res.clearCookie('session')
  const back = String(req.query.back ?? '')
  res.redirect(303, isOwnPage(back) ? back : '/')
})

authRoutes.post('/forgot-password', async (req, res) => {
  const email = String(req.body?.email ?? '')
  const user = await one<User>('select * from users where email = $1', [email])
  if (user) {
    const code = Math.random().toString(36).slice(2, 12)
    await pool.query('insert into password_resets (code, user_id, expires_at) values ($1, $2, $3)', [code, user.id, new Date(Date.now() + HOUR)])
    await sendMail(user.email, 'A new password', `https://tickets.example/new-password?code=${code}`)
  }
  res.json({ message: 'If we know the address, a mail is on its way.' })
})

authRoutes.post('/new-password', async (req, res) => {
  const { code, password } = req.body ?? {}
  if (typeof code !== 'string' || typeof password !== 'string' || password.length < 12) return void res.status(400).json({ error: 'At least 12 characters.' })
  const reset = await one<{ user_id: number }>('delete from password_resets where code = $1 and expires_at > now() returning user_id', [code])
  if (!reset) return void res.status(400).json({ error: 'This link is used or too old.' })
  const salt = randomBytes(16)
  await pool.query('update users set salt = $2, hash = $3 where id = $1', [reset.user_id, salt, scryptSync(password, salt, 64)])
  await pool.query('delete from sessions where user_id = $1', [reset.user_id])
  res.json({ message: 'Saved.' })
})
