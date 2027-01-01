import pg from 'pg'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 20 })

export async function query<Row extends object>(text: string, values: unknown[] = []): Promise<Row[]> {
  return (await pool.query(text, values)).rows as Row[]
}

export async function one<Row extends object>(text: string, values: unknown[] = []): Promise<Row | null> {
  return (await query<Row>(text, values))[0] ?? null
}
