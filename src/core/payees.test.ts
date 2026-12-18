import { describe, it, expect } from 'vitest'
import { resolveCounterparty } from './counterparty'
import { openDb, type Db } from './db'
import { listPayees, mergePayees, updatePayee } from './payees'
import { seedDemoData } from './seed'
import { runDetection } from './detect/run'

function idOf(db: Db, name: string): number {
  return (
    db.prepare('SELECT id FROM counterparties WHERE display_name = ?').get(name) as { id: number }
  ).id
}

describe('payees', () => {
  it('lists payees with totals, biggest first, and filters by name', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    runDetection(db)
    const all = listPayees(db)
    const x = all.find((p) => p.name === 'SUPPLIER X')!
    expect(x.paidCount).toBe(13)
    expect(x.receivedCount).toBe(0)
    expect(x.upiIds).toEqual(['supplierx@okhdfc', 'supplierx.pay@ybl'])
    expect(x.openAlerts).toBe(2)
    const volume = all.map((p) => p.paidPaise + p.receivedPaise)
    expect(volume).toEqual([...volume].sort((a, b) => b - a))
    expect(listPayees(db, 'supplier x').map((p) => p.name)).toEqual(['SUPPLIER X'])
    expect(listPayees(db, '%')).toEqual([])
  })

  it('renames, sets the kind and trusts, and refuses bad values', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    const id = idOf(db, 'LANDLORD SHARMA')
    expect(updatePayee(db, id, { name: '  Shop   rent ', type: 'supplier', trusted: true })).toBe(
      true
    )
    expect(listPayees(db, 'shop rent')[0]).toMatchObject({
      name: 'Shop rent',
      type: 'supplier',
      trusted: true
    })
    expect(updatePayee(db, id, { name: '   ' })).toBe(false)
    expect(updatePayee(db, id, { type: 'banana' })).toBe(false)
    expect(updatePayee(db, id, { trusted: 'yes' })).toBe(false)
    expect(updatePayee(db, 99999, { trusted: true })).toBe(false)
    expect(listPayees(db, 'shop rent')[0].name).toBe('Shop rent')
  })

  it('keeps a name the owner chose when a later statement shows a longer one', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    const id = idOf(db, 'SUPPLIER X')
    updatePayee(db, id, { name: 'SX' })
    const again = resolveCounterparty(
      db,
      'UPI/1/SUPPLIER X TRADERS PVT/supplierx@okhdfc/Payment',
      '2026-12-01'
    )
    expect(again).toBe(id)
    expect(listPayees(db, 'SX')[0].name).toBe('SX')
  })

  it('merges a duplicate entry into the one to keep', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    const keep = idOf(db, 'SUPPLIER Y')
    const dupe = idOf(db, 'SUPPLIER X')
    const before = listPayees(db)
    const paid =
      before.find((p) => p.id === keep)!.paidCount + before.find((p) => p.id === dupe)!.paidCount
    expect(mergePayees(db, dupe, keep)).toBe(true)
    const after = listPayees(db)
    expect(after.find((p) => p.id === dupe)).toBeUndefined()
    const merged = after.find((p) => p.id === keep)!
    expect(merged.name).toBe('SUPPLIER Y')
    expect(merged.paidCount).toBe(paid)
    expect(merged.upiIds).toContain('supplierx@okhdfc')
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE counterparty_id = ?').get(dupe)
    ).toEqual({ n: 0 })
  })

  it('refuses to merge a payee into itself or a missing one', () => {
    const db = openDb(':memory:')
    seedDemoData(db)
    const id = idOf(db, 'SUPPLIER X')
    expect(mergePayees(db, id, id)).toBe(false)
    expect(mergePayees(db, id, 99999)).toBe(false)
    expect(mergePayees(db, 99999, id)).toBe(false)
  })
})
