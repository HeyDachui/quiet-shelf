import { describe, it, expect } from 'vitest'
import { languageGroup } from '../src/libraryPresentation'

describe('languageGroup', () => {
  it('keeps the browsing choices to Chinese, English, and other languages', () => {
    expect(languageGroup({ language: '中文', title: '沉思录', altTitle: '' })).toBe('中文')
    expect(languageGroup({ language: '', title: 'The Design of Everyday Things', altTitle: '' })).toBe('英语')
    expect(languageGroup({ language: 'Español', title: 'Vuelvete Imparable', altTitle: '' })).toBe('其他语言')
  })
})
