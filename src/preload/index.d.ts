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
    accountId: number
    accountName: string
  }

  interface ImportRecord {
    id: number
    fileName: string
    importedAt: string
    total: number
    imported: number
    duplicates: number
  }

  interface AccountVerdict {
    id: number
    name: string
    bank: string | null
    last4: string | null
    payments: number
    from: string | null
    to: string | null
    verdict: 'same' | 'different' | 'unsure'
    reasons: string[]
  }

  interface AccountChoice {
    fileName: string
    bankLabel: string
    last4: string | null
    options: AccountVerdict[]
    suggest: 'new' | number | null
    suggestedName: string
  }

  interface AccountInfo {
    id: number
    name: string
    bank: string | null
    last4: string | null
    payments: number
    from: string | null
    to: string | null
  }

  type ImportResponse =
    | { status: 'cancelled' }
    | { status: 'error'; message: string }
    | { status: 'done'; result: StatementResult }
    | { status: 'choose'; choice: AccountChoice }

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
    insight: Insights | null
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
    accountId: number | null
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

  interface AlertSettings {
    sensitivity: 'quiet' | 'balanced' | 'sensitive'
    minAmountRupees: number
  }

  interface TelegramStatus {
    state: 'off' | 'waiting' | 'linked'
    bot: string | null
    code: string | null
    alerts: boolean
    weekly: boolean
    problem: string | null
  }

  type TelegramConnectResult =
    | { status: 'ok'; bot: string; code: string }
    | { status: 'bad_format' }
    | { status: 'rejected' }
    | { status: 'unreachable' }

  interface Insight {
    summary: string
    checks: string[]
  }

  type InsightResult =
    | { status: 'ok'; insight: Insight; cached: boolean }
    | { status: 'consent' }
    | { status: 'not_subscribed' }
    | { status: 'limit'; resetsOn: string | null }
    | { status: 'unavailable' }

  interface LicenseStatus {
    state: 'trial' | 'trial_ended' | 'full' | 'subscribed' | 'grace' | 'lapsed'
    canAddStatements: boolean
    ai: boolean
    maxAccounts: number | null
    trial: { daysLeft: number; importsLeft: number } | null
    banner: boolean
    message: string
  }

  type AddKeyResult =
    { status: 'ok'; license: LicenseStatus } | { status: 'invalid' } | { status: 'expired' }

  interface Window {
    electron: ElectronAPI
    api: {
      getDashboard: (accountId: number | null) => Promise<DashboardData>
      confirmImport: (
        target: { accountId: number } | { newName: string }
      ) => Promise<ImportResponse>
      discardImport: () => Promise<boolean>
      telegramStatus: () => Promise<TelegramStatus>
      telegramConnect: (token: string) => Promise<TelegramConnectResult>
      telegramNewCode: () => Promise<string | null>
      telegramDisconnect: () => Promise<boolean>
      telegramSet: (o: { alerts?: boolean; weekly?: boolean }) => Promise<TelegramStatus>
      telegramTest: () => Promise<'sent' | 'not_linked' | 'failed'>
      aiConsent: () => Promise<boolean>
      setAiConsent: (on: boolean) => Promise<boolean>
      requestInsight: (alertId: number) => Promise<InsightResult>
      getLicense: () => Promise<LicenseStatus>
      addLicenseKey: (key: string) => Promise<AddKeyResult>
      getSettings: () => Promise<AlertSettings>
      saveSettings: (
        settings: AlertSettings
      ) => Promise<{ status: 'saved'; newAlerts: number } | { status: 'invalid' }>
      backupData: () => Promise<
        { status: 'saved'; path: string } | { status: 'cancelled' } | { status: 'error' }
      >
      listAccounts: () => Promise<AccountInfo[]>
      renameAccount: (id: number, name: string) => Promise<boolean>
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
