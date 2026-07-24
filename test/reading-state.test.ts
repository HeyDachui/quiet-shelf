import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readReadingState, writePersonalBookInfo, writeReadingState, writeStoredValue } from '../src/readingState'
import type { BookRecord } from '../src/types'

class MemoryStorage {
  private values = new Map<string, string>()

  get length() { return this.values.size }
  clear() { this.values.clear() }
  getItem(key: string) { return this.values.get(key) ?? null }
  key(index: number) { return [...this.values.keys()][index] ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) { this.values.set(String(key), String(value)) }
}

const book = {
  id: 'book-reading-state',
  title: '当前书名',
  author: '当前作者',
  category: '文学小说',
  language: '中文',
  format: 'TXT',
  readable: true,
  arrivalStatus: '本地存在',
  analysisStatus: '未分析',
  knowledgeStatus: '个人馆藏',
  fileStatus: '可读取',
  sourceQuality: '本地测试',
  splitStatus: '未拆书',
  priority: '未排序',
  sourceLabel: '回归测试',
  tags: [],
} satisfies BookRecord

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: new MemoryStorage(),
    configurable: true,
  })
  vi.restoreAllMocks()
})

describe('reading state persistence', () => {
  it('refreshes recency and current metadata instead of restoring stale values', () => {
    localStorage.setItem(`qread:reading-state:${book.id}`, JSON.stringify({
      bookId: book.id,
      title: '旧书名',
      author: '旧作者',
      format: 'TXT',
      updatedAt: 1000,
      percent: 12,
    }))
    vi.spyOn(Date, 'now').mockReturnValue(2_000_000)

    const next = writeReadingState(book, { percent: 42 })

    expect(next).toMatchObject({
      title: '当前书名',
      author: '当前作者',
      updatedAt: 2_000_000,
      percent: 42,
    })
    expect(readReadingState(book.id)).toEqual(next)
  })

  it('does not allow a patch to overwrite the current access time or book identity', () => {
    vi.spyOn(Date, 'now').mockReturnValue(3_000_000)

    const next = writeReadingState(book, {
      bookId: 'wrong-book',
      title: '错误书名',
      updatedAt: 5,
      page: 8,
      totalPages: 20,
    })

    expect(next).toMatchObject({
      bookId: book.id,
      title: book.title,
      updatedAt: 3_000_000,
      page: 8,
      totalPages: 20,
    })
  })

  it('reports storage failures to callers instead of claiming success', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => null,
        setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError') },
      },
      configurable: true,
    })

    expect(writeStoredValue('qread:notes:test', 'important note')).toBe(false)
    expect(writePersonalBookInfo('test', {
      customTitle: '',
      customAuthor: '',
      status: '在读',
      tags: '',
      note: 'important',
    })).toBe(false)
  })
})
