import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  // These mirror the shapes in src/core/service.ts. They are repeated here because the
  // screens cannot import from the core folder.
  interface StatementResult {
    fileName: string
    bank: string
    bankLabel: string
    total: number
    imported: number
    duplicates: number
    warnings: string[]
    alertsCreated: number
  }

  interface ImportRecord {
    id: number
    fileName: string
    importedAt: string
    total: number
    imported: number
    duplicates: number
  }

  type ImportResponse =
    | { status: 'cancelled' }
    | { status: 'error'; message: string }
    | { status: 'done'; result: StatementResult }

  interface Window {
    electron: ElectronAPI
    api: {
      importStatement: () => Promise<ImportResponse>
      importHistory: () => Promise<ImportRecord[]>
    }
  }
}