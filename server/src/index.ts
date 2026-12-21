import { createServer } from 'node:http'
import { PUBLIC_KEY_PEM } from '../../src/core/licensePublicKey'
import { handleExplain } from './handler'
import { openRouterModel } from './model'
import { UsageStore } from './store'

// The AI service. Settings come from environment variables:
//   OPENROUTER_API_KEY  your OpenRouter key (required)
//   MODEL               the model name exactly as OpenRouter lists it (required)
//   MODEL_URL           only for testing: a different address to send model requests to
//   PORT                default 8787
//   USAGE_DB            where the per-license counts are kept, default ./usage.db
//   MONTHLY_CAP         explanations per subscriber per month, default 200
const apiKey = process.env.OPENROUTER_API_KEY
const model = process.env.MODEL
if (!apiKey || !model) {
  console.error('Set OPENROUTER_API_KEY and MODEL first.')
  process.exit(1)
}

const deps = {
  publicKey: PUBLIC_KEY_PEM,
  store: new UsageStore(process.env.USAGE_DB ?? 'usage.db'),
  model: openRouterModel({ apiKey, model, url: process.env.MODEL_URL }),
  today: (): string => new Date().toISOString().slice(0, 10),
  monthlyCap: Number(process.env.MONTHLY_CAP ?? 200)
}

const send = (res: import('node:http').ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

// Nothing about a request is logged: payment details never reach our disk or logs.
createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true })
  if (req.method !== 'POST' || req.url !== '/v1/explain')
    return send(res, 404, { error: 'not_found' })

  let size = 0
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => {
    size += c.length
    if (size > 8192) {
      send(res, 413, { error: 'too_large' })
      req.destroy()
    } else {
      chunks.push(c)
    }
  })
  req.on('end', () => {
    if (res.writableEnded) return
    let body: unknown
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return send(res, 400, { error: 'bad_request' })
    }
    handleExplain(body, deps).then(
      (r) => send(res, r.status, r.body),
      () => send(res, 500, { error: 'server_error' })
    )
  })
}).listen(Number(process.env.PORT ?? 8787), () => console.log('AI service is running'))
