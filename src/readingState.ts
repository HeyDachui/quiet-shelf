import type { BookRecord } from './types'

export type PersonalReadingStatus = '未标记' | '想读' | '在读' | '读完' | '搁置'

export interface ReadingState {
  bookId: string
  title: string
  author?: string
  format: BookRecord['format']
  updatedAt: number
  percent?: number
  page?: number
  totalPages?: number
}

export interface PersonalBookInfo {
  customTitle: string
  customAuthor: string
  status: PersonalReadingStatus
  tags: string
  note: string
}

const readingKey = (bookId: string) => `qread:reading-state:${bookId}`
const personalKey = (bookId: string) => `qread:personal-book:${bookId}`
const emptyPersonal: PersonalBookInfo = { customTitle: '', customAuthor: '', status: '未标记', tags: '', note: '' }

export function readStoredValue(key: string, fallback = '') {
  try { return localStorage.getItem(key) ?? fallback } catch { return fallback }
}

export function writeStoredValue(key: string, value: string) {
  try { localStorage.setItem(key, value); return true } catch { return false }
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const value = readStoredValue(key)
    if (!value) return fallback
    const parsed = JSON.parse(value)
    return fallback && typeof fallback === 'object' && parsed && typeof parsed === 'object'
      ? { ...fallback, ...parsed } as T
      : parsed as T
  } catch { return fallback }
}

export function readReadingState(bookId: string): ReadingState | null {
  return readJson<ReadingState | null>(readingKey(bookId), null)
}

export function writeReadingState(book: BookRecord, patch: Partial<ReadingState> = {}) {
  const previous = readReadingState(book.id)
  const next: ReadingState = {
    ...previous,
    ...patch,
    bookId: book.id,
    title: book.title,
    author: book.author,
    format: book.format,
    updatedAt: Date.now(),
  }
  writeStoredValue(readingKey(book.id), JSON.stringify(next))
  writeStoredValue('qread:last-reading-book', book.id)
  return next
}

export function readPersonalBookInfo(bookId: string): PersonalBookInfo {
  return readJson(personalKey(bookId), emptyPersonal)
}

export function writePersonalBookInfo(bookId: string, value: PersonalBookInfo) {
  return writeStoredValue(personalKey(bookId), JSON.stringify(value))
}

export function readingLabel(state: ReadingState) {
  if (state.page && state.totalPages) return `第 ${state.page} / ${state.totalPages} 页`
  if (typeof state.percent === 'number') return `${state.percent}%`
  return '从上次位置继续'
}
