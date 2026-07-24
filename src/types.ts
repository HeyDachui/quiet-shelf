export type BookFormat = 'PDF' | 'TXT' | 'MARKDOWN' | 'HTML' | 'META'

export interface BookRecord {
  id: string
  title: string
  altTitle?: string
  author?: string
  publisher?: string
  isbn?: string
  year?: string
  category: string
  language: string
  format: BookFormat
  filePath?: string
  parts?: string[]
  fileSize?: number
  fileModified?: number
  readable: boolean
  arrivalStatus: string
  analysisStatus: string
  knowledgeStatus: string
  fileStatus: string
  sourceQuality: string
  splitStatus: string
  priority: string
  sourceLabel: string
  sourceRecord?: string
  relatedPaths?: string[]
  tags: string[]
  restriction?: string
}

export interface IndexIssue {
  level: 'info' | 'warning' | 'error'
  title: string
  detail: string
  path?: string
}

export interface LibraryStats {
  total: number
  readable: number
  analyzed: number
  unanalyzed: number
  candidate: number
  reference: number
  deferred: number
  missing: number
  reacquire: number
}

export interface LibrarySnapshot {
  schemaVersion: number
  books: BookRecord[]
  stats: LibraryStats
  issues: IndexIssue[]
  indexedAt: string
  structuredCatalogRoot?: string
  roots: string[]
}

export type LibraryBookView = Omit<BookRecord, 'filePath' | 'parts' | 'sourceRecord' | 'relatedPaths'>

export interface LibraryRootView {
  id: string
  name: string
  kind: 'structured' | 'custom'
}

export interface LibraryView extends Omit<LibrarySnapshot, 'books' | 'roots' | 'structuredCatalogRoot'> {
  books: LibraryBookView[]
  roots: LibraryRootView[]
}

export interface IndexProgress {
  phase: 'structured-catalog' | 'files' | 'complete'
  scanned: number
  inspected: number
  rootName?: string
}

export interface BookContent {
  kind: 'text' | 'markdown' | 'html'
  content: string
  outline: Array<{ id: string; title: string; level: number }>
  truncated: boolean
}

export interface AiConfig {
  enabled: boolean
  provider: 'openai' | 'anthropic' | 'gemini'
  endpoint: string
  model: string
  hasKey: boolean
  endpointApproved: boolean
  keyOrigin?: string
}
