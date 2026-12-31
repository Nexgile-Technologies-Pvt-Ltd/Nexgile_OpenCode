// Parcels and where they go
export class Parcels {
  constructor(db) {
    this.db = db
  }

  async setUp() {
    await this.db.query('CREATE TABLE parcels (code text PRIMARY KEY, town text NOT NULL, sent_at timestamptz)')
  }

  async add(code, town) {
    await this.db.query('INSERT INTO parcels (code, town) VALUES ($1, $2)', [code, town])
  }

  /** Says whether the parcel was sent now: false when it is unknown or on its way already. */
  async send(code) {
    const { rowCount } = await this.db.query('UPDATE parcels SET sent_at = now() WHERE code = $1 AND sent_at IS NULL', [code])
    return rowCount === 1
  }

  /** The codes that wait to be sent to a town, however it is spelled. */
  async waitingFor(town) {
    const { rows } = await this.db.query('SELECT code FROM parcels WHERE lower(town) = lower($1) AND sent_at IS NULL ORDER BY code', [town])
    return rows.map(row => row.code)
  }
}
