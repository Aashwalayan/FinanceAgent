import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  // These mirror the shapes in src/core (service.ts and alerts.ts). They are repeated here
  // because the screens cannot import from the core folder.
  interface StatementResult {
    fileName: string
    bank: string
    bankLabel: string
    total: number
    imported: number
    duplicates: number
    warnings: string[]
    alertsCreated: number
    alertsQuieted: number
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

  type AlertStatus = 'open' | 'expected' | 'suspicious'

  interface AlertItem {
    id: number
    rule: string
    severity: 'low' | 'medium' | 'high'
    reason: string
    status: AlertStatus
    createdAt: string
    date: string
    amountPaise: number
    direction: 'debit' | 'credit'
    description: string
    counterparty: string | null
    quiet: { scope: 'payee' | 'cash' | 'unnamed'; limitPaise: number } | null
  }

  interface AlertCounts {
    open: number
    expected: number
    suspicious: number
  }

  interface MonthRow {
    month: string
    incomePaise: number
    expensePaise: number
  }

  interface BigPayment {
    id: number
    date: string
    amountPaise: number
    who: string
    named: boolean
    description: string
  }

  interface DashboardData {
    hasData: boolean
    from: string | null
    to: string | null
    payments: number
    balancePaise: number | null
    incomePaise: number
    expensePaise: number
    months: MonthRow[]
    biggestOut: BigPayment[]
    biggestIn: BigPayment[]
    openAlerts: number
  }

  type PayeeType = 'unknown' | 'supplier' | 'customer' | 'employee' | 'utility' | 'other'

  interface PayeeItem {
    id: number
    name: string
    type: PayeeType
    trusted: boolean
    firstSeen: string | null
    lastSeen: string | null
    paidCount: number
    paidPaise: number
    receivedCount: number
    receivedPaise: number
    openAlerts: number
    upiIds: string[]
  }

  interface TxnFilter {
    query: string
    direction: 'all' | 'debit' | 'credit'
    from: string | null
    to: string | null
    unnamedOnly: boolean
    limit: number
    offset: number
  }

  interface TxnItem {
    id: number
    date: string
    description: string
    amountPaise: number
    direction: 'debit' | 'credit'
    balancePaise: number | null
    payeeId: number | null
    payee: string | null
    openAlerts: number
  }

  interface TxnPage {
    items: TxnItem[]
    total: number
    inPaise: number
    outPaise: number
  }

  interface Window {
    electron: ElectronAPI
    api: {
      getDashboard: () => Promise<DashboardData>
      importStatement: () => Promise<ImportResponse>
      importHistory: () => Promise<ImportRecord[]>
      listAlerts: (status: AlertStatus) => Promise<AlertItem[]>
      alertCounts: () => Promise<AlertCounts>
      setAlertStatus: (id: number, status: AlertStatus) => Promise<boolean>
      listPayees: (query: string) => Promise<PayeeItem[]>
      updatePayee: (
        id: number,
        patch: { name?: string; type?: PayeeType; trusted?: boolean }
      ) => Promise<boolean>
      mergePayees: (fromId: number, intoId: number) => Promise<boolean>
      listTransactions: (filter: Partial<TxnFilter>) => Promise<TxnPage>
      assignPayee: (
        id: number,
        target: { payeeId: number } | { newName: string }
      ) => Promise<boolean>
      exportTransactions: (
        filter: Partial<TxnFilter>
      ) => Promise<
        { status: 'saved'; path: string } | { status: 'cancelled' } | { status: 'error' }
      >
    }
  }
}
