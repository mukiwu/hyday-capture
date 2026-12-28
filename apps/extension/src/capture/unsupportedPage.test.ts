import { Window } from 'happy-dom'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractFromPage, packageExtension, removePackage, type Packaged } from '../extract/packagedContentScript'
import { getVaultDirHandle } from '../storage/dirHandle'
import { BACKGROUND_STATUS_KEY, type BackgroundCaptureStatus } from './backgroundStatus'
import { CAPTURE_PAGE_COMMAND, MENU_IDS } from './plan'

/**
 * 從每個擷取入口走到寫入資料夾的完整流程：背景與 popup 跑原始碼，
 * 頁面端跑打包後的 content script，只有 Chrome API、IndexedDB 與資料夾是替身
 */
vi.mock('../storage/dirHandle', () => ({ getVaultDirHandle: vi.fn() }))

let packaged: Packaged
beforeAll(async () => {
  packaged = await packageExtension()
}, 60_000)
afterAll(() => removePackage(packaged))

const PLAYLIST = 'https://www.youtube.com/playlist?list=PLdemo'
const LIVE = 'https://www.youtube.com/@demo/live'
const VIDEO_IN_LIST = 'https://www.youtube.com/watch?v=aR97E7aKEgg&list=PLdemo&index=2'
const PLAYLIST_MESSAGE = '不支援擷取整份播放清單，請開啟單支影片後再擷取'
const LIVE_MESSAGE = '不支援擷取頻道直播，請開啟單支影片後再擷取'

const html = `<html><head><title>示範頁面 - YouTube</title></head><body>
  <p id="text">示範文字</p><img src="https://i.ytimg.com/vi/aR97E7aKEgg/hq720.jpg"></body></html>`

let files: string[]
let fetched: string[]
let openedTabs: string[]
let popupWindow: Window | undefined
let session: Record<string, unknown>
type Listener = (...args: never[]) => unknown
let on: Record<'menu' | 'command', Listener>

function vault(): FileSystemDirectoryHandle {
  const handle = {
    queryPermission: async () => 'granted',
    getDirectoryHandle: async () => handle,
    values: async function* () {},
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError')
      files.push(name)
      return { createWritable: async () => ({ write: async () => {}, close: async () => {} }) }
    },
  }
  return handle as unknown as FileSystemDirectoryHandle
}

/** 分頁 1 是使用者正在看的頁面，右鍵擷取連結會開出分頁 2 */
function installChrome(activeUrl: string): void {
  const tabs = new Map([[1, activeUrl]])
  const event = (key?: 'menu' | 'command') => ({
    addListener: (fn: Listener) => key && (on[key] = fn),
    removeListener: () => {},
  })
  vi.stubGlobal('chrome', {
    runtime: { id: 'demo', getURL: () => 'chrome-extension://demo/', openOptionsPage: () => {}, onInstalled: event(), onMessage: event() },
    contextMenus: { onClicked: event('menu') },
    commands: { onCommand: event('command') },
    action: { openPopup: async () => {}, setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    storage: {
      session: {
        set: async (value: object) => void Object.assign(session, value),
        get: async () => session,
        remove: async () => {},
        onChanged: event(),
      },
    },
    tabs: {
      query: async () => [{ id: 1, url: activeUrl }],
      create: async ({ url }: { url: string }) => {
        openedTabs.push(url)
        tabs.set(2, url)
        return { id: 2 }
      },
      get: async () => ({ status: 'complete' }),
      remove: async () => {},
      onUpdated: event(),
      sendMessage: (id: number, message: never) =>
        extractFromPage(packaged, {
          url: tabs.get(id)!,
          html,
          message,
          fetch: async (url) => {
            fetched.push(url)
            return new Response('{}', { status: 500 })
          },
          prepare: (window) => window.getSelection()!.selectAllChildren(window.document.getElementById('text')!),
        }),
    },
  })
}

async function backgroundResult(): Promise<BackgroundCaptureStatus> {
  return vi.waitFor(
    () => {
      const status = session[BACKGROUND_STATUS_KEY] as BackgroundCaptureStatus | undefined
      if (!status || status.state === 'running') throw new Error('擷取尚未結束')
      return status
    },
    { timeout: 5_000 },
  )
}

const menu = (menuItemId: string, linkUrl?: string) => () =>
  on.menu({ menuItemId, linkUrl } as never, { id: 1 } as never)

/** 每個入口擷取指定網址，回傳使用者看到的錯誤說明；成功時回 undefined */
const entries: Record<string, (url: string) => Promise<string | undefined>> = {
  工具列圖示: async (url) => {
    installChrome(url)
    popupWindow = new Window({ url: 'chrome-extension://demo/popup.html' })
    popupWindow.document.body.innerHTML = '<div id="status"></div>'
    vi.stubGlobal('document', popupWindow.document)
    vi.stubGlobal('window', popupWindow)
    await import('../popup/main')
    const status = popupWindow.document.getElementById('status')!
    await vi.waitFor(() => expect(status.className).toMatch(/^(ok|warn|err)$/), { timeout: 5_000 })
    return status.className === 'err' ? status.textContent : undefined
  },
  快捷鍵: (url) => background(url, () => on.command(CAPTURE_PAGE_COMMAND as never, { id: 1 } as never)),
  右鍵擷取頁面: (url) => background(url, menu(MENU_IDS.page)),
  右鍵擷取選取內容: (url) => background(url, menu(MENU_IDS.selection)),
  右鍵擷取連結: (url) => background('https://example.com/', menu(MENU_IDS.link, url)),
}

async function background(url: string, trigger: () => void): Promise<string | undefined> {
  installChrome(url)
  await import('../background/index')
  trigger()
  const status = await backgroundResult()
  return status.state === 'error' ? status.message : undefined
}

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  files = []
  fetched = []
  openedTabs = []
  session = {}
  on = {} as typeof on
  vi.mocked(getVaultDirHandle).mockResolvedValue(vault())
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await popupWindow?.happyDOM.close()
  popupWindow = undefined
})

describe.each(Object.entries(entries))('從%s擷取', (_name, capture) => {
  it('整份播放清單頁擋下並說明，不寫筆記也不連線', async () => {
    expect(await capture(PLAYLIST)).toContain(PLAYLIST_MESSAGE)
    expect(files).toEqual([])
    expect(fetched).toEqual([])
  })

  it('頻道直播頁擋下並說明，不寫筆記也不連線', async () => {
    expect(await capture(LIVE)).toContain(LIVE_MESSAGE)
    expect(files).toEqual([])
    expect(fetched).toEqual([])
  })

  it('從清單裡打開的單支影片照常存成筆記', async () => {
    expect(await capture(VIDEO_IN_LIST)).toBeUndefined()
    expect(files).toHaveLength(1)
  })
})

it('右鍵擷取播放清單連結時不另開分頁', async () => {
  await entries['右鍵擷取連結']!(PLAYLIST)
  expect(openedTabs).toEqual([])
})
