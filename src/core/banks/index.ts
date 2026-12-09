import { cbiProfile } from './cbi'
import { genericProfile } from './generic'
import type { BankProfile } from './types'

// Add a new bank by writing a profile file and listing it here.
export const PROFILES: BankProfile[] = [cbiProfile]

export function detectBank(headerText: string): BankProfile {
  return PROFILES.find((p) => p.matches(headerText)) ?? genericProfile
}

// The profile for an account, from the bank name saved on it when a statement was first imported.
export function profileForBank(label: string | null): BankProfile {
  return PROFILES.find((p) => p.label === label) ?? genericProfile
}

export function bankLabel(id: string): string {
  return PROFILES.find((p) => p.id === id)?.label ?? genericProfile.label
}

export { genericProfile }
export type { BankProfile, Narration } from './types'
