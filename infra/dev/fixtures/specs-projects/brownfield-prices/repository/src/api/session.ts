/** The person a request comes from, and what they may do. */
export interface Session {
  userId: string
  role: 'shopper' | 'price_manager'
}

export class Forbidden extends Error {}

/** Refuses a person without the role. */
export function requireRole(session: Session, role: Session['role']): void {
  if (session.role !== role) throw new Forbidden(`needs ${role}`)
}
