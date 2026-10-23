import { describe, expect, it } from 'vitest'
import { writeClippingToVault } from './writeNote'

type MemoryFile = { content: string }

function directory(
  initialNames: string[],
  vaultEntries: { kind: 'file' | 'directory'; name: string }[] = [],
): {
  handle: FileSystemDirectoryHandle
  files: Map<string, MemoryFile>
} {
  const files = new Map(initialNames.map((name) => [name, { content: 'existing' }]))
  const handle = {
    getDirectoryHandle: async () => handle,
    // vault 根目錄的列舉：clippings 資料夾裡的檔案以名稱列出，外加其他資料夾的檔案
    values: async function* () {
      for (const name of files.keys()) yield { kind: 'file', name }
      for (const entry of vaultEntries) yield entry
    },
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!files.has(name) && !options?.create) throw new DOMException('missing', 'NotFoundError')
      const file = files.get(name) ?? { content: '' }
      files.set(name, file)
      return {
        createWritable: async () => ({
          write: async (content: string) => {
            file.content = content
          },
          close: async () => undefined,
        }),
      }
    },
  } as unknown as FileSystemDirectoryHandle
  return { handle, files }
}

describe('writeClippingToVault', () => {
  it('同名檔案已存在時改用 (2)、(3)…，title 跟著改，不覆寫任何既有檔案', async () => {
    const { handle, files } = directory(['A.md', 'A (2).md'])
    const result = await writeClippingToVault(handle, {
      filename: 'A.md',
      markdown: '---\ntitle: A\n---\n\nnew content\n',
    })

    expect(result).toEqual({ filename: 'clippings/A (3).md', collided: true })
    expect(files.get('A.md')?.content).toBe('existing')
    expect(files.get('A (2).md')?.content).toBe('existing')
    expect(files.get('A (3).md')?.content).toBe('---\ntitle: A (3)\n---\n\nnew content\n')
  })

  it('別的資料夾有同名筆記時也改名', async () => {
    const { handle, files } = directory([], [{ kind: 'file', name: 'b.md' }])
    const result = await writeClippingToVault(handle, { filename: 'B.md', markdown: '---\ntitle: B\n---\n' })

    expect(result.filename).toBe('clippings/B (2).md')
    expect(files.get('B (2).md')?.content).toBe('---\ntitle: B (2)\n---\n')
  })
})
