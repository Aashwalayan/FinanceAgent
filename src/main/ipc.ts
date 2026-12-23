import { backupTo } from '../core/backup'
import { runDetection } from '../core/detect/run'
import { getAlertSettings, saveAlertSettings, type AlertSettings } from '../core/settings'
import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron'
import {
  alertCounts,
  listAlerts,
  parseStatus,
  setAlertStatus,
  type AlertCounts,
  type AlertItem
} from '../core/alerts'
import type { Db } from '../core/db'
import { StatementFormatError } from '../core/import/types'
import { importForChoice, prepareImport, type ImportResponse } from '../core/service'
import { listAccounts, renameAccount, type AccountInfo } from '../core/accounts'
import { getDashboard, type DashboardData } from '../core/dashboard'
import { listPayees, mergePayees, updatePayee, type PayeeItem } from '../core/payees'
import { writeFileSync } from 'node:fs'
import {
  assignPayee,
  exportCsv,
  listTransactions,
  parseTxnFilter,
  type TxnPage
} from '../core/transactions'
import { addLicenseKey, getLicenseStatus, importBlockedReason } from '../core/license'
import { INSIGHTS_URL } from '../core/insightsConfig'
import { aiConsent, requestInsight, setAiConsent, type InsightResult } from '../core/insights'
import type { TelegramHub, TelegramStatus } from '../core/telegram/hub'

// The screens ask for things by name; everything real happens here, in the main process.
export function registerIpc(db: Db, hub: TelegramHub): void {
  // Add a statement: choose a file, read it, and either import it or ask which account it belongs to.
  // The file path stays in the main process; screens only send the owner's choice.
  let pending: string | null = null

  const failure = (err: unknown): ImportResponse => ({
    status: 'error',
    message:
      err instanceof StatementFormatError
        ? err.message
        : 'That file could not be read. Check that it is an Excel or CSV statement downloaded from your bank.'
  })

  ipcMain.handle('statements:import', async (event): Promise<ImportResponse> => {
    const options: OpenDialogOptions = {
      title: 'Choose a bank statement',
      properties: ['openFile'],
      filters: [{ name: 'Bank statements (Excel or CSV)', extensions: ['xlsx', 'xls', 'csv'] }]
    }

    const win = BrowserWindow.fromWebContents(event.sender)
    const pick = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)

    if (pick.canceled || !pick.filePaths[0]) return { status: 'cancelled' }

    pending = null

    try {
      const res = prepareImport(db, pick.filePaths[0])
      if (res.status === 'choose') pending = pick.filePaths[0]
      if (res.status === 'done') void hub.notify() // new alerts go to the owner's phone
      return res
    } catch (err) {
      return failure(err)
    }
  })

  ipcMain.handle('statements:confirm', (_event, target: unknown): ImportResponse => {
    if (pending === null) return { status: 'error', message: 'Pick the statement again.' }

    const path = pending
    const wantsNew =
      typeof target === 'object' &&
      target !== null &&
      typeof (target as { newName?: unknown }).newName === 'string'
    const blocked = importBlockedReason(db, wantsNew)
    if (blocked) return { status: 'error', message: blocked }
    try {
      const result = importForChoice(db, path, target)
      if (result === null) {
        return { status: 'error', message: 'Pick an account or type a name for a new one.' }
      }

      pending = null
      void hub.notify()
      return { status: 'done', result }
    } catch (err) {
      pending = null
      return failure(err)
    }
  })

  ipcMain.handle('statements:discard', (): boolean => {
    pending = null
    return true
  })

  // Accounts
  ipcMain.handle('accounts:list', (): AccountInfo[] => listAccounts(db))

  ipcMain.handle('accounts:rename', (_event, id: unknown, name: unknown): boolean =>
    Number.isInteger(id) ? renameAccount(db, id as number, name) : false
  )

  // Dashboard
  ipcMain.handle('dashboard:get', (_event, accountId: unknown): DashboardData =>
    getDashboard(db, Number.isInteger(accountId) ? (accountId as number) : null)
  )

  // License. A key is checked here, in the main process, so the screens cannot fake one.
  ipcMain.handle('license:get', () => getLicenseStatus(db))
  ipcMain.handle('license:add', (_event, key: unknown) =>
    typeof key === 'string' && key.length < 2000
      ? addLicenseKey(db, key)
      : { status: 'invalid' as const }
  )

  // AI insights. Whether to allow them, and asking for one explanation. The service address comes
  // from the app's config (or INSIGHTS_URL for local testing); the screens cannot change it.
  ipcMain.handle('insights:consent', (): boolean => aiConsent(db))
  ipcMain.handle('insights:set-consent', (_event, on: unknown): boolean => {
    setAiConsent(db, on === true)
    return aiConsent(db)
  })
  ipcMain.handle('insights:request', (_event, alertId: unknown): Promise<InsightResult> =>
    Number.isInteger(alertId)
      ? requestInsight(db, alertId as number, { url: process.env.INSIGHTS_URL || INSIGHTS_URL })
      : Promise.resolve({ status: 'unavailable' as const })
  )

  // Telegram. The bot token is encrypted before it is stored, and never sent to the screens.
  ipcMain.handle('telegram:status', (): TelegramStatus => hub.status())
  ipcMain.handle('telegram:connect', (_event, token: unknown) =>
    typeof token === 'string' && token.length < 200
      ? hub.connect(token)
      : Promise.resolve({ status: 'invalid_token' as const })
  )
  ipcMain.handle('telegram:new-code', (): string | null => hub.newCode())
  ipcMain.handle('telegram:disconnect', (): boolean => {
    hub.disconnect()
    return true
  })
  ipcMain.handle('telegram:set', (_event, o: unknown): TelegramStatus => {
    const v = (typeof o === 'object' && o !== null ? o : {}) as {
      alerts?: unknown
      weekly?: unknown
    }
    hub.setOptions({
      alerts: typeof v.alerts === 'boolean' ? v.alerts : undefined,
      weekly: typeof v.weekly === 'boolean' ? v.weekly : undefined
    })
    return hub.status()
  })
  ipcMain.handle('telegram:test', () => hub.sendTest())

  // Settings. New alert settings are saved, then every payment is checked again with them.
  ipcMain.handle('settings:get', (): AlertSettings => getAlertSettings(db))
  ipcMain.handle('settings:save', (_event, settings: unknown) => {
    if (!saveAlertSettings(db, settings)) return { status: 'invalid' as const }
    const newAlerts = runDetection(db)
    void hub.notify()
    return { status: 'saved' as const, newAlerts }
  })
  ipcMain.handle('data:backup', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const stamp = new Date().toISOString().slice(0, 10)
    const options = {
      title: 'Save a backup copy',
      defaultPath: `finance-backup-${stamp}.db`,
      filters: [{ name: 'Backup copy', extensions: ['db'] }]
    }
    const pick = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)
    if (pick.canceled || !pick.filePath) return { status: 'cancelled' as const }
    try {
      backupTo(db, pick.filePath)
      return { status: 'saved' as const, path: pick.filePath }
    } catch {
      return { status: 'error' as const }
    }
  })

  // Transactions
  ipcMain.handle('transactions:list', (_event, filter: unknown): TxnPage =>
    listTransactions(db, parseTxnFilter(filter))
  )

  ipcMain.handle('transactions:assign', (_event, id: unknown, target: unknown): boolean =>
    Number.isInteger(id) ? assignPayee(db, id as number, target) : false
  )

  ipcMain.handle('transactions:export', async (event, filter: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender)

    const options = {
      title: 'Save payments as CSV',
      defaultPath: 'payments.csv',
      filters: [{ name: 'CSV (opens in Excel)', extensions: ['csv'] }]
    }

    const pick = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options)

    if (pick.canceled || !pick.filePath) return { status: 'cancelled' as const }

    try {
      writeFileSync(pick.filePath, exportCsv(db, parseTxnFilter(filter)), 'utf8')
      return { status: 'saved' as const, path: pick.filePath }
    } catch {
      return { status: 'error' as const }
    }
  })

  // Payees
  ipcMain.handle('payees:list', (_event, query: unknown): PayeeItem[] =>
    listPayees(db, typeof query === 'string' ? query.slice(0, 80) : '')
  )

  ipcMain.handle('payees:update', (_event, id: unknown, patch: unknown): boolean =>
    Number.isInteger(id) ? updatePayee(db, id as number, patch) : false
  )

  ipcMain.handle('payees:merge', (_event, fromId: unknown, intoId: unknown): boolean =>
    mergePayees(db, fromId as number, intoId as number)
  )

  // Alerts
  ipcMain.handle('alerts:list', (_event, status: unknown): AlertItem[] =>
    listAlerts(db, parseStatus(status) ?? undefined)
  )

  ipcMain.handle('alerts:counts', (): AlertCounts => alertCounts(db))

  ipcMain.handle('alerts:set-status', (_event, id: unknown, status: unknown): boolean => {
    const next = parseStatus(status)
    if (!Number.isInteger(id) || next === null) return false
    return setAlertStatus(db, id as number, next)
  })
}
