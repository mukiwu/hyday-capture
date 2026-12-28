import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExtractionError, requestExtraction } from './requestExtraction'

afterEach(() => {
  delete (globalThis as { chrome?: unknown }).chrome
})

describe('requestExtraction', () => {
  it('收到取消 signal 時立即結束 pending request，不必等逾時', async () => {
    const sendMessage = vi.fn(() => new Promise<never>(() => undefined))
    ;(globalThis as { chrome?: unknown }).chrome = { tabs: { sendMessage } }
    const controller = new AbortController()

    const resultPromise = Promise.race([
      requestExtraction(42, { signal: controller.signal, timeoutMs: 1_000 }).then(
        () => ({ kind: 'resolved' as const }),
        (error: unknown) => ({ kind: 'rejected' as const, error }),
      ),
      // 現有實作沒有取消能力時，讓 pending 在測試內轉成明確失敗。
      new Promise<{ kind: 'pending' }>((resolve) =>
        setTimeout(() => resolve({ kind: 'pending' }), 100),
      ),
    ])
    controller.abort()

    const result = await resultPromise
    if (result.kind !== 'rejected') throw new Error(`expected cancellation, got ${result.kind}`)
    expect(result.error).toBeInstanceOf(ExtractionError)
    expect(result.error).toMatchObject({ code: 'EXTRACT_CANCELLED' })
  })

  it('content script 沒有回應時在逾時後結束，不讓 popup 永遠停在擷取中', async () => {
    const sendMessage = vi.fn(() => new Promise<never>(() => undefined))
    ;(globalThis as { chrome?: unknown }).chrome = { tabs: { sendMessage } }

    const resultPromise = Promise.race([
      requestExtraction(42, { timeoutMs: 20 }).then(
        () => ({ kind: 'resolved' as const }),
        (error: unknown) => ({ kind: 'rejected' as const, error }),
      ),
      // 讓現有的「永遠 pending」實作在測試裡變成明確失敗，而不是卡住 test runner。
      new Promise<{ kind: 'pending' }>((resolve) =>
        setTimeout(() => resolve({ kind: 'pending' }), 100),
      ),
    ])

    const result = await resultPromise

    if (result.kind !== 'rejected') throw new Error(`expected rejection, got ${result.kind}`)
    expect(result.error).toBeInstanceOf(ExtractionError)
    expect(result.error).toMatchObject({ code: 'EXTRACT_TIMEOUT' })
    expect(sendMessage).toHaveBeenCalledWith(42, { type: 'HYDAY_EXTRACT' })
  })

  it('擷取途中換頁時不改抓新頁面', async () => {
    const executeScript = vi.fn()
    ;(globalThis as { chrome?: unknown }).chrome = {
      tabs: {
        sendMessage: async () => {
          throw new Error('A listener indicated an asynchronous response, but the message channel closed')
        },
        get: async () => ({ url: 'https://example.com/' }),
      },
      scripting: { executeScript },
    }
    await expect(requestExtraction(42)).rejects.toMatchObject({ code: 'PAGE_DISCONNECTED' })
    expect(executeScript).not.toHaveBeenCalled()
  })

  it('載入擷取程式期間按停止，載入後不再讀取頁面', async () => {
    let loaded = () => {}
    const sendMessage = vi.fn(async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.')
    })
    const executeScript = vi.fn(() => new Promise<void>((resolve) => (loaded = resolve)))
    ;(globalThis as { chrome?: unknown }).chrome = {
      tabs: { sendMessage, get: async () => ({ url: 'https://example.com/' }) },
      scripting: { executeScript },
    }
    const controller = new AbortController()
    const result = requestExtraction(42, { signal: controller.signal })
    await vi.waitFor(() => expect(executeScript).toHaveBeenCalled())
    controller.abort()
    await expect(result).rejects.toMatchObject({ code: 'EXTRACT_CANCELLED' })
    loaded()
    await new Promise((resolve) => setTimeout(resolve))
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })
})
