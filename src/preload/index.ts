import type { AlertSettings } from '../core/settings'
import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { AlertCounts, AlertItem, AlertStatus } from '../core/alerts'
import type { ImportRecord, ImportResponse } from '../core/service'
import type { DashboardData } from '../core/dashboard'
import type { PayeeItem } from '../core/payees'
import type { TxnFilter, TxnPage } from '../core/transactions'
import type { AccountInfo } from '../core/accounts'
import type { AddKeyResult, LicenseStatus } from '../core/license'
import type { InsightResult } from '../core/insights'
import type { ConnectResult, TelegramStatus } from '../core/telegram/hub'

// The only things the screens are allowed to ask the main process for.
const api = {
  importStatement: (): Promise<ImportResponse> => ipcRenderer.invoke('statements:import'),
  getDashboard: (accountId: number | null): Promise<DashboardData> =>
    ipcRenderer.invoke('dashboard:get', accountId),
  confirmImport: (target: { accountId: number } | { newName: string }): Promise<ImportResponse> =>
    ipcRenderer.invoke('statements:confirm', target),
  discardImport: (): Promise<boolean> => ipcRenderer.invoke('statements:discard'),
  telegramStatus: (): Promise<TelegramStatus> => ipcRenderer.invoke('telegram:status'),
  telegramConnect: (token: string): Promise<ConnectResult> =>
    ipcRenderer.invoke('telegram:connect', token),
  telegramNewCode: (): Promise<string | null> => ipcRenderer.invoke('telegram:new-code'),
  telegramDisconnect: (): Promise<boolean> => ipcRenderer.invoke('telegram:disconnect'),
  telegramSet: (o: { alerts?: boolean; weekly?: boolean }): Promise<TelegramStatus> =>
    ipcRenderer.invoke('telegram:set', o),
  telegramTest: (): Promise<'sent' | 'not_linked' | 'failed'> =>
    ipcRenderer.invoke('telegram:test'),
  aiConsent: (): Promise<boolean> => ipcRenderer.invoke('insights:consent'),
  setAiConsent: (on: boolean): Promise<boolean> => ipcRenderer.invoke('insights:set-consent', on),
  requestInsight: (alertId: number): Promise<InsightResult> =>
    ipcRenderer.invoke('insights:request', alertId),
  getLicense: (): Promise<LicenseStatus> => ipcRenderer.invoke('license:get'),
  addLicenseKey: (key: string): Promise<AddKeyResult> => ipcRenderer.invoke('license:add', key),
  getSettings: (): Promise<AlertSettings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (
    settings: AlertSettings
  ): Promise<{ status: 'saved'; newAlerts: number } | { status: 'invalid' }> =>
    ipcRenderer.invoke('settings:save', settings),
  backupData: (): Promise<
    { status: 'saved'; path: string } | { status: 'cancelled' } | { status: 'error' }
  > => ipcRenderer.invoke('data:backup'),
  listAccounts: (): Promise<AccountInfo[]> => ipcRenderer.invoke('accounts:list'),
  renameAccount: (id: number, name: string): Promise<boolean> =>
    ipcRenderer.invoke('accounts:rename', id, name),
  importHistory: (): Promise<ImportRecord[]> => ipcRenderer.invoke('statements:history'),
  listAlerts: (status: AlertStatus): Promise<AlertItem[]> =>
    ipcRenderer.invoke('alerts:list', status),
  alertCounts: (): Promise<AlertCounts> => ipcRenderer.invoke('alerts:counts'),
  setAlertStatus: (id: number, status: AlertStatus): Promise<boolean> =>
    ipcRenderer.invoke('alerts:set-status', id, status),
  listPayees: (query: string): Promise<PayeeItem[]> => ipcRenderer.invoke('payees:list', query),
  updatePayee: (
    id: number,
    patch: { name?: string; type?: PayeeItem['type']; trusted?: boolean }
  ): Promise<boolean> => ipcRenderer.invoke('payees:update', id, patch),
  mergePayees: (fromId: number, intoId: number): Promise<boolean> =>
    ipcRenderer.invoke('payees:merge', fromId, intoId),
  listTransactions: (filter: Partial<TxnFilter>): Promise<TxnPage> =>
    ipcRenderer.invoke('transactions:list', filter),
  assignPayee: (id: number, target: { payeeId: number } | { newName: string }): Promise<boolean> =>
    ipcRenderer.invoke('transactions:assign', id, target),
  exportTransactions: (
    filter: Partial<TxnFilter>
  ): Promise<{ status: 'saved'; path: string } | { status: 'cancelled' } | { status: 'error' }> =>
    ipcRenderer.invoke('transactions:export', filter)
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
