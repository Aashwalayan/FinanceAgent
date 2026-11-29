import { parseNarration } from '../counterparty'
import type { BankProfile } from './types'

// Used for any bank we have no profile for. Loose heuristics only.
export const genericProfile: BankProfile = {
  id: 'generic',
  label: 'Unknown bank',
  matches: () => true,
  parseNarration(description) {
    const p = parseNarration(description)
    return { name: p.name, vpa: p.vpa, mode: p.mode, ref: null, truncated: false }
  }
}
