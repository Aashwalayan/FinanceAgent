import type { ExplainFacts } from '../../src/core/insightFacts'

export const SYSTEM_PROMPT = `You explain one flagged payment to the owner of a small business in India, in plain English.
You are given only numbers and labels. Rules in the app already decided the payment is unusual: you do not decide that, you do not judge whether anyone did anything wrong, and you never say or suggest fraud or theft.
Say in one or two short sentences what is unusual, using the figures exactly as given (amounts are in rupees; ratio means how many times the typical amount). Never invent, round, convert or calculate any figure.
Then give up to 3 short, concrete things the owner could check (for example: look for the invoice, ask the payee, check whether it was meant to be paid twice).
If payeeNamed is false, the bank statement did not show who was paid, so say so and suggest finding out.
Answer with JSON only, in this exact shape and nothing else: {"summary": string, "checks": string[]}`

export type Model = (facts: ExplainFacts) => Promise<string>

interface Options {
  apiKey: string
  model: string // the model name exactly as the provider lists it
  url?: string
  fetchImpl?: typeof fetch
}

// OpenRouter's chat completions API. Returns the model's raw text; the handler checks it.
export function openRouterModel(o: Options): Model {
  const url = o.url ?? 'https://openrouter.ai/api/v1/chat/completions'
  const doFetch = o.fetchImpl ?? fetch
  return async (facts) => {
    const res = await doFetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: o.model,
        max_tokens: 350,
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(facts) }
        ]
      }),
      signal: AbortSignal.timeout(25_000)
    })
    if (!res.ok) throw new Error(`model service answered ${res.status}`)
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] }
    const text = data.choices?.[0]?.message?.content
    if (typeof text !== 'string') throw new Error('model service gave no text')
    return text
  }
}
