/**
 * 用 File System Access API 把原料檔寫進 hyday vault 的 clippings 子資料夾。
 * 這是薄薄的瀏覽器 adapter，檔名與 title 改寫等純邏輯在 @hyday-capture/organize-engine。
 */
import { retitleRawClipping, type RawClippingOutput } from '@hyday-capture/organize-engine'

/**
 * 原料檔的固定落點（vault 底下的子資料夾名）。明面資料夾不是隱藏佇列：
 * 使用者在 Finder 與 hyday 的筆記列表都看得到，狀態靠標籤而非位置表達，
 * hyday 也只在這個資料夾裡找該整理的東西（見 hyday v2 的 docs/clippings-line.md）
 */
export const CLIPPINGS_DIR = 'clippings'

export type WriteResult = {
  filename: string
  collided: boolean
}

/** 確認對資料夾有讀寫權限，需要時在使用者手勢下請求 */
export async function ensureReadWritePermission(
  handle: FileSystemDirectoryHandle,
): Promise<boolean> {
  const opts = { mode: 'readwrite' } as const
  if ((await handle.queryPermission(opts)) === 'granted') return true
  return (await handle.requestPermission(opts)) === 'granted'
}

async function fileExists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name)
    return true
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return false
    throw err
  }
}

/**
 * 取得（必要時建立）vault 底下的 clippings 子資料夾。
 * 根目錄的 readwrite 權限涵蓋子孫，所以這裡不需要再請求權限。
 */
export async function ensureClippingsDir(
  vaultDir: FileSystemDirectoryHandle,
): Promise<FileSystemDirectoryHandle> {
  return vaultDir.getDirectoryHandle(CLIPPINGS_DIR, { create: true })
}

/**
 * 收集 vault 內所有 Markdown 的檔名主幹（小寫）。點開頭的資料夾（.hyday、.obsidian 等）略過，
 * 與 Hyday 掃描筆記的範圍一致
 */
export async function collectNoteStems(dir: FileSystemDirectoryHandle, into = new Set<string>()): Promise<Set<string>> {
  const entries = (dir as unknown as { values?: () => AsyncIterable<FileSystemHandle> }).values?.()
  if (!entries) return into
  for await (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (entry.kind === 'directory') {
      await collectNoteStems(entry as FileSystemDirectoryHandle, into)
    } else if (/\.md$/i.test(entry.name)) {
      into.add(entry.name.replace(/\.md$/i, '').toLowerCase())
    }
  }
  return into
}

/**
 * 把原料檔寫進 clippings，絕不覆蓋既有檔案。檔名即標題且整個 vault 內不重複
 * （hyday-source 2026-10-23 拍板）：撞名時改用 `標題 (2)`、`標題 (3)`…，
 * frontmatter 的 title 一併改成同一個字。
 * 傳入的是 vault 根目錄的 handle，子資料夾在這裡解析，呼叫端不必知道落點。
 */
export async function writeClippingToVault(
  vaultDir: FileSystemDirectoryHandle,
  clipping: RawClippingOutput,
): Promise<WriteResult> {
  const dir = await ensureClippingsDir(vaultDir)
  const taken = await collectNoteStems(vaultDir)

  const stem = clipping.filename.replace(/\.md$/i, '')
  let name = stem
  for (let n = 2; taken.has(name.toLowerCase()) || (await fileExists(dir, `${name}.md`)); n += 1) {
    name = `${stem} (${n})`
  }
  const collided = name !== stem
  const markdown = collided ? retitleRawClipping(clipping.markdown, name) : clipping.markdown
  const filename = `${name}.md`

  const fileHandle = await dir.getFileHandle(filename, { create: true })
  const writable = await fileHandle.createWritable()
  try {
    await writable.write(markdown)
  } finally {
    await writable.close()
  }

  return { filename: `${CLIPPINGS_DIR}/${filename}`, collided }
}
