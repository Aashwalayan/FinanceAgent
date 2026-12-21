import { DatabaseSync } from 'node:sqlite'

// How many AI explanations each license has used this month. Counts only: nothing about the
// payments themselves is ever stored on the server.
export class UsageStore {
  private db: DatabaseSync

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path)
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS usage (license_id TEXT NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (license_id, month))'
    )
  }

  // Takes one use before the model is called, so parallel requests cannot go over the cap.
  // Returns how many are left afterwards, or null if the cap is already reached.
  reserve(id: string, month: string, cap: number): number | null {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db
        .prepare('SELECT n FROM usage WHERE license_id = ? AND month = ?')
        .get(id, month) as { n: number } | undefined
      const n = row ? row.n : 0
      if (n >= cap) {
        this.db.exec('ROLLBACK')
        return null
      }
      this.db
        .prepare(
          'INSERT INTO usage (license_id, month, n) VALUES (?, ?, 1) ON CONFLICT(license_id, month) DO UPDATE SET n = n + 1'
        )
        .run(id, month)
      this.db.exec('COMMIT')
      return cap - (n + 1)
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  // Gives the use back when the model failed, so the customer isn't charged for nothing.
  release(id: string, month: string): void {
    this.db
      .prepare('UPDATE usage SET n = MAX(0, n - 1) WHERE license_id = ? AND month = ?')
      .run(id, month)
  }

  used(id: string, month: string): number {
    const row = this.db
      .prepare('SELECT n FROM usage WHERE license_id = ? AND month = ?')
      .get(id, month) as { n: number } | undefined
    return row ? row.n : 0
  }
}
