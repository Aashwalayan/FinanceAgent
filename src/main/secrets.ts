import { safeStorage } from 'electron'

// Keeps secrets (the Telegram bot token) encrypted with the operating system's own protection
// (on Windows, tied to the signed-in user), so the token is not readable from the database file.
// If the system cannot encrypt, the token is kept as typed rather than refused.
export function protect(plain: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return 'enc:' + safeStorage.encryptString(plain).toString('base64')
  }
  return 'plain:' + plain
}

export function reveal(stored: string): string | null {
  try {
    if (stored.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    }
    if (stored.startsWith('plain:')) return stored.slice(6)
  } catch {
    // the token was saved under a different Windows user, or is damaged
  }
  return null
}
