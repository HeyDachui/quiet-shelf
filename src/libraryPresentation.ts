import type { BookRecord } from './types'

/** Keep the language choices small and understandable for everyday browsing. */
export function languageGroup(book: Pick<BookRecord, 'language' | 'title' | 'altTitle'>): '中文' | '英语' | '其他语言' {
  const stated = `${book.language || ''}`.trim().toLocaleLowerCase()
  if (/中文|汉语|chinese|mandarin/.test(stated)) return '中文'
  if (/英语|英文|english/.test(stated)) return '英语'
  if (stated) return '其他语言'

  const title = `${book.title || ''} ${book.altTitle || ''}`.trim()
  if (/[\u4e00-\u9fff]/.test(title)) return '中文'
  if (/[a-z]/i.test(title)) return '英语'
  return '其他语言'
}
