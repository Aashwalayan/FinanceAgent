import { describe, it, expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getUserVersion, openDb } from './db'
import { MIGRATIONS } from './migration'

describe('database upgrades', () => {
  it('upgrades an existing version 1 database and keeps its data', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'mig-')), 'old.db')
    const old = new DatabaseSync(path)
    old.exec(MIGRATIONS[0])
    old.exec('PRAGMA user_version = 1')
    old.exec("INSERT INTO counterparties (display_name) VALUES ('KEEP ME')")
    old.close()

    const db = openDb(path)
    expect(getUserVersion(db)).toBe(MIGRATIONS.length)
    expect(db.prepare('SELECT display_name, renamed FROM counterparties').get()).toEqual({
      display_name: 'KEEP ME',
      renamed: 0
    })
  })
})
