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
//
//   node scripts/license.mjs check "PASTE THE KEY HERE"
//       Says whether the app will accept a key, and if not, why. Use this when the app says
//       "key not recognised".
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'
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
} else if (cmd === 'check') {
  const key = rest[0]
  if (!key) fail('Usage: node scripts/license.mjs check "PASTE THE KEY HERE" (keep the quotes)')
  const src = readFileSync('src/core/licensePublicKey.ts', 'utf8')
  const m = /-----BEGIN PUBLIC KEY-----[\s\S]*?-----END PUBLIC KEY-----/.exec(src)
  if (!m) {
    fail(
      'FOUND THE PROBLEM: src/core/licensePublicKey.ts has no public key in it.\nPaste the key that "keygen" printed (the BEGIN and END lines too) between the backticks, save, then restart the app.'
    )
  }
  let pub
  try {
    pub = createPublicKey(m[0])
  } catch {
    fail(
      'FOUND THE PROBLEM: the public key in src/core/licensePublicKey.ts is not a valid key.\nIt is probably missing a character or a line. Copy it again from the keygen output, or print it with:\n  node scripts/license.mjs showpub'
    )
  }
  const parts = key.replace(/\s+/g, '').split('.')
  if (parts.length !== 2) {
    fail(
      `FOUND THE PROBLEM: the key should be one line with a single dot in the middle, but this one has ${parts.length - 1} dots.\nCopy the whole line, and nothing before or after it (no "PS C:\\..." text).`
    )
  }
  let ok = false
  try {
    ok = verify(null, Buffer.from(parts[0], 'base64url'), pub, Buffer.from(parts[1], 'base64url'))
  } catch {
    ok = false
  }
  if (!ok) {
    let why =
      'The key was probably cut short or changed when it was copied. Copy the whole line again.'
    if (existsSync(file)) {
      const mine = createPublicKey(createPrivateKey(readFileSync(file, 'utf8'))).export({
        type: 'spki',
        format: 'pem'
      })
      const norm = (t) => String(t).replace(/\s+/g, '')
      if (norm(mine) !== norm(m[0])) {
        why =
          'FOUND THE PROBLEM: the public key in the app is NOT the pair of your private key (keys/license-private.pem).\nRun "node scripts/license.mjs showpub", paste that into src/core/licensePublicKey.ts, save, restart the app, and make a new key.'
      }
    }
    fail(`The app will NOT accept this key.\n${why}`)
  }
  try {
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    console.log('This key is genuine and the app will accept it.')
    console.log(`Type: ${p.tier}, id: ${p.id}, issued: ${p.issued}, ends: ${p.expires ?? 'never'}`)
    console.log(
      'If the app still says "not recognised", the app is running with an old copy of the public key: stop it with Ctrl+C and run npm run dev again.'
    )
  } catch {
    fail('The signature is fine but the key contents are unreadable. Make a new key.')
  }
} else if (cmd === 'showpub') {
  if (!existsSync(file)) fail(`No private key at ${file}.`)
  console.log(
    createPublicKey(createPrivateKey(readFileSync(file, 'utf8'))).export({
      type: 'spki',
      format: 'pem'
    })
  )
} else {
  fail(
    'Commands: keygen | issue --tier full|subscription --id ORDER [--days 31] | check "KEY" | showpub'
  )
}