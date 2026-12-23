// A small client for Telegram's Bot API (https://core.telegram.org/bots/api). Each client makes
// their own bot, so their messages go straight between their PC and Telegram, never through us.

export class TelegramError extends Error {
  constructor(
    public code: number,
    message: string
  ) {
    super(message)
    this.name = 'TelegramError'
  }
}

export interface TgUpdate {
  update_id: number
  message?: { message_id: number; text?: string; chat: { id: number; type: string } }
  callback_query?: {
    id: string
    data?: string
    from: { id: number }
    message?: { message_id: number; chat: { id: number; type: string } }
  }
}

export interface Button {
  text: string
  data: string // sent back to us when pressed, at most 64 bytes
}

export interface TgApi {
  getMe(): Promise<{ username: string }>
  deleteWebhook(): Promise<void>
  getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TgUpdate[]>
  sendMessage(chatId: number, text: string, buttons?: Button[][]): Promise<void>
  answerCallback(callbackId: string, text: string): Promise<void>
  clearButtons(chatId: number, messageId: number): Promise<void>
}

export function telegramApi(token: string, fetchImpl: typeof fetch = fetch): TgApi {
  async function call<T>(
    method: string,
    body: unknown,
    timeoutMs = 15_000,
    signal?: AbortSignal
  ): Promise<T> {
    const limit = AbortSignal.timeout(timeoutMs)
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, limit]) : limit
    })
    const json = (await res.json().catch(() => null)) as {
      ok?: boolean
      result?: T
      error_code?: number
      description?: string
    } | null
    if (!json || json.ok !== true) {
      throw new TelegramError(
        json?.error_code ?? res.status,
        json?.description ?? `HTTP ${res.status}`
      )
    }
    return json.result as T
  }

  return {
    getMe: () => call<{ username: string }>('getMe', {}),
    deleteWebhook: async () => {
      await call('deleteWebhook', {})
    },
    getUpdates: (offset, timeoutSec, signal) =>
      call<TgUpdate[]>(
        'getUpdates',
        { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query'] },
        (timeoutSec + 10) * 1000,
        signal
      ),
    sendMessage: async (chatId, text, buttons) => {
      await call('sendMessage', {
        chat_id: chatId,
        text,
        ...(buttons
          ? {
              reply_markup: {
                inline_keyboard: buttons.map((row) =>
                  row.map((b) => ({ text: b.text, callback_data: b.data }))
                )
              }
            }
          : {})
      })
    },
    answerCallback: async (callbackId, text) => {
      await call('answerCallbackQuery', { callback_query_id: callbackId, text })
    },
    clearButtons: async (chatId, messageId) => {
      await call('editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: messageId,
        reply_markup: { inline_keyboard: [] }
      })
    }
  }
}
