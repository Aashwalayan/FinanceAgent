#!/usr/bin/env node
// Your tool for making license keys. Run it on YOUR computer only.
//
//   node scripts/license.mjs keygen
//       Makes the key pair once. The private key is saved in keys/ (never commit it, and keep a
//       backup somewhere safe: if you lose it you cannot make keys that existing apps accept).
//       Paste the PUBLIC key it prints into src/core/licensePublicKey.ts.
//
//   node scripts/license.mjs issue --tier full --id ORDER-1001
//   node scripts/license.mjs issue --tier subscription --id ORDER-1002 --days 31
//       Prints a license key to send to a customer.
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.env.LICENSE_KEY_DIR || 'keys'
const file = join(dir, 'license-private.pem')
const [cmd, ...rest] = process.argv.slice(2)

function flag(name) {
  const i = rest.indexOf(`--${name}`)
  return i >= 0 ? rest[i + 1] : undefined
}

function iso(d) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fail(msg) {
  console.error(msg)
  process.exit(1)
}

if (cmd === 'keygen') {
  if (existsSync(file))
    fail(`${file} already exists. Not overwriting it: keys made with it would stop working.`)
  mkdirSync(dir, { recursive: true })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  console.log(`Private key saved to ${file}. Keep it secret and back it up.\n`)
  console.log('Paste this public key into src/core/licensePublicKey.ts:\n')
  console.log(publicKey.export({ type: 'spki', format: 'pem' }))
} else if (cmd === 'issue') {
  const tier = flag('tier')
  const id = flag('id')
  if (tier !== 'full' && tier !== 'subscription') fail('Use --tier full or --tier subscription')
  if (!id || id.length > 64) fail('Give an --id such as an order number (up to 64 characters)')
  if (!existsSync(file)) fail(`No private key at ${file}. Run: node scripts/license.mjs keygen`)
  const days = Number(flag('days') ?? 31)
  if (tier === 'subscription' && !(Number.isInteger(days) && days >= 1 && days <= 400)) {
    fail('--days must be a whole number from 1 to 400')
  }
  const now = new Date()
  const end = new Date(now)
  end.setDate(end.getDate() + days)
  const payload = {
    v: 1,
    tier,
    id,
    issued: iso(now),
    expires: tier === 'subscription' ? iso(end) : null
  }
  const data = Buffer.from(JSON.stringify(payload), 'utf8')
  const sig = sign(null, data, createPrivateKey(readFileSync(file, 'utf8')))
  console.log(`${data.toString('base64url')}.${sig.toString('base64url')}`)
} else {
  fail('Commands: keygen | issue --tier full|subscription --id ORDER [--days 31]')
}
