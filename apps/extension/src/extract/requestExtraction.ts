/**
 * 向指定分頁要抽取結果。頁面上平常沒有擷取程式，擷取時才載入，
 * 因此安裝或更新擴充功能之前就開著的分頁，不必重新整理也能擷取。
 */
import type { ExtractedContent } from '@hyday-capture/organize-engine'
import type { ExtractMessage, ExtractResponse } from './content'
import { CONTENT_SCRIPT_FILE } from './contentScriptFile'

export class ExtractionError extends Error {
  constructor(
    public code:
      | 'PAGE_DISCONNECTED'
      | 'PAGE_NOT_ALLOWED'
      | 'EXTRACT_FAILED'
      | 'EXTRACT_TIMEOUT'
      | 'EXTRACT_CANCELLED',
    message: string,
  ) {
    super(message)
    this.name = 'ExtractionError'
  }
}

export type ExtractionOptions = {
  /** 只擷取使用者在頁面上選取的內容，而非整頁 */
  selectionOnly?: boolean
  /** content script 沒有完成回覆時的保護上限；主要供測試與特殊入口調整 */
  timeoutMs?: number
  /** popup 關閉或使用者按停止時，中止等待中的抽取 */
  signal?: AbortSignal
}

/** 頁面若沒有回應，popup 不應無限期停留在「擷取中」。 */
export const EXTRACTION_TIMEOUT_MS = 15_000

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error,
  signal?: AbortSignal,
  onAbort?: () => Error,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const finishResolve = (value: T): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }
    const finishReject = (error: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const abort = (): void =>
      finishReject(onAbort?.() ?? new DOMException('Aborted', 'AbortError'))

    timer = setTimeout(() => finishReject(onTimeout()), timeoutMs)
    // 無論 signal 是否已經 aborted，都先接住底層 promise 的 rejection，避免
    // Chrome message port 在取消後晚到的錯誤變成 unhandled rejection。
    promise.then(
      finishResolve,
      (error: unknown) => finishReject(error instanceof Error ? error : new Error(String(error))),
    )

    if (signal) {
      if (signal.aborted) {
        abort()
        return
      }
      signal.addEventListener('abort', abort, { once: true })
    }
  })
}

export function pageNotAllowed(): ExtractionError {
  return new ExtractionError(
    'PAGE_NOT_ALLOWED',
    '無法擷取這個頁面，瀏覽器設定頁、線上應用程式商店與未允許存取的網站都不支援',
  )
}

/** 已經載入過就直接送出，沒有人接收時才載入擷取程式再送一次。停止後不再繼續讀取頁面 */
async function sendToPage(tabId: number, message: ExtractMessage, signal: AbortSignal): Promise<ExtractResponse> {
  try {
    return await chrome.tabs.sendMessage(tabId, message)
  } catch (err) {
    if (!/Receiving end does not exist/.test(String(err))) throw err
  }
  // 沒有存取權時讀不到網址，此時載入程式會一直等待使用者授權
  if (!(await chrome.tabs.get(tabId)).url) throw pageNotAllowed()
  signal.throwIfAborted()
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT_FILE] })
  } catch (err) {
    console.warn('[hyday-capture] 無法在這個頁面載入擷取程式', err)
    if (/cannot access|cannot be scripted/i.test(String(err))) throw pageNotAllowed()
    if (/error page/i.test(String(err))) {
      throw new ExtractionError('PAGE_DISCONNECTED', '頁面沒有成功載入，請確認網址與網路連線後再擷取')
    }
    throw err
  }
  signal.throwIfAborted()
  return chrome.tabs.sendMessage(tabId, message)
}

export async function requestExtraction(
  tabId: number,
  opts?: ExtractionOptions,
): Promise<ExtractedContent> {
  if (opts?.signal?.aborted) {
    throw new ExtractionError('EXTRACT_CANCELLED', '已停止擷取')
  }
  const message: ExtractMessage = opts?.selectionOnly
    ? { type: 'HYDAY_EXTRACT_SELECTION' }
    : { type: 'HYDAY_EXTRACT' }
  const finished = new AbortController()
  let response: ExtractResponse
  try {
    response = await withTimeout(
      sendToPage(tabId, message, finished.signal),
      opts?.timeoutMs ?? EXTRACTION_TIMEOUT_MS,
      () =>
        new ExtractionError(
          'EXTRACT_TIMEOUT',
          '擷取回應逾時，請重新整理目前分頁後再試',
        ),
      opts?.signal,
      () => new ExtractionError('EXTRACT_CANCELLED', '已停止擷取'),
    )
  } catch (err) {
    if (err instanceof ExtractionError) throw err
    // 擷取途中換頁或關閉分頁，連線會中斷
    throw new ExtractionError('PAGE_DISCONNECTED', '擷取途中頁面已變更，請等頁面載入完成後再擷取')
  } finally {
    finished.abort()
  }
  if (!response?.ok) {
    throw new ExtractionError('EXTRACT_FAILED', response?.error ?? '抽取內容失敗')
  }
  return response.data
}
