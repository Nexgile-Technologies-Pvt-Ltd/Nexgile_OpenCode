import type { NextFunction, Request, Response } from 'express'
import { one } from './db.ts'

export interface Person { id: number; cafe_id: number | null; role: 'cafe' | 'driver' | 'office' }

declare global {
  namespace Express {
    interface Request { person: Person }
  }
}

/** Who sends the request: one row by its key, which is indexed. */
export async function signedIn(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.headers.authorization?.replace(/^Bearer /, '')
  const person = token ? await one<Person>('select p.id, p.cafe_id, p.role from sessions s join people p on p.id = s.person_id where s.token = $1 and s.ends_at > now()', [token]) : null
  if (!person) {
    res.status(401).json({ error: 'Sign in first.' })
    return
  }
  req.person = person
  next()
}

/** Answers 403 for everybody who has none of these roles. */
export const only = (...roles: Person['role'][]) => (req: Request, res: Response, next: NextFunction): void => {
  if (roles.includes(req.person.role)) next()
  else res.status(403).json({ error: 'This is not for you.' })
}
