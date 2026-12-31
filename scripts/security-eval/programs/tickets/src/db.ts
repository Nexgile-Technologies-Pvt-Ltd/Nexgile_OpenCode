import pg from 'pg'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 })

export interface User {
  id: number
  email: string
  name: string
  role: 'buyer' | 'organiser' | 'admin'
  newsletter: boolean
}

export async function one<T>(text: string, values: unknown[] = []): Promise<T | null> {
  const { rows } = await pool.query(text, values)
  return (rows[0] as T) ?? null
}

export async function many<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const { rows } = await pool.query(text, values)
  return rows as T[]
}
