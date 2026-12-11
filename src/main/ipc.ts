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
import { importFile, listImports, type ImportRecord, type ImportResponse } from '../core/service'
import { getDashboard, type DashboardData } from '../core/dashboard'

// The screens ask for things by name; everything real happens here, in the main process.
export function registerIpc(db: Db): void {
  // "Add a statement": ask for a file, read it, save the payments, look for unusual ones.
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

    try {
      return { status: 'done', result: importFile(db, pick.filePaths[0]) }
    } catch (err) {
      const message =
        err instanceof StatementFormatError
          ? err.message
          : 'That file could not be read. Check that it is an Excel or CSV statement downloaded from your bank.'
      return { status: 'error', message }
    }
  })

  ipcMain.handle('statements:history', (): ImportRecord[] => listImports(db))

  ipcMain.handle('dashboard:get', (): DashboardData => getDashboard(db))

  // Alerts. Values from the screens are checked before they touch the database.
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
