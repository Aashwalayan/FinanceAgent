import { cbiProfile } from './cbi'
import { genericProfile } from './generic'
import type { BankProfile } from './types'

// Add a new bank by writing a profile file and listing it here.
export const PROFILES: BankProfile[] = [cbiProfile]

export function detectBank(headerText: string): BankProfile {
  return PROFILES.find((p) => p.matches(headerText)) ?? genericProfile
}

export { genericProfile }
export type { BankProfile, Narration } from './types'
