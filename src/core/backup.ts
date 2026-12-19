import { existsSync, unlinkSync } from 'node:fs'
import type { Db } from './db'

// Saves a complete, consistent copy of the database to `path` (an existing file there is replaced;
// the owner has already confirmed that in the save dialog). The copy opens like the original.
export function backupTo(db: Db, path: string): void {
  if (existsSync(path)) unlinkSync(path)
  db.prepare('VACUUM INTO ?').run(path)
}
