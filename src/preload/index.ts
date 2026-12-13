import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type { AlertCounts, AlertItem, AlertStatus } from '../core/alerts'
import type { ImportRecord, ImportResponse } from '../core/service'
import type { DashboardData } from '../core/dashboard'

// The only things the screens are allowed to ask the main process for.
const api = {
  importStatement: (): Promise<ImportResponse> => ipcRenderer.invoke('statements:import'),
  getDashboard: (): Promise<DashboardData> => ipcRenderer.invoke('dashboard:get'),
  importHistory: (): Promise<ImportRecord[]> => ipcRenderer.invoke('statements:history'),
  listAlerts: (status: AlertStatus): Promise<AlertItem[]> =>
    ipcRenderer.invoke('alerts:list', status),
  alertCounts: (): Promise<AlertCounts> => ipcRenderer.invoke('alerts:counts'), 
  setAlertStatus: (id: number, status: AlertStatus): Promise<boolean> =>
    ipcRenderer.invoke('alerts:set-status', id, status)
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
