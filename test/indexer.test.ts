import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildLibraryIndex, type IndexProgress } from '../electron/main/indexer'

const temporaryDirectories: string[] = []

function temporaryDirectory() {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-index-'))
  temporaryDirectories.push(target)
  return target
}

afterEach(() => {
  while (temporaryDirectories.length) fs.rmSync(temporaryDirectories.pop()!, { recursive: true, force: true })
})

describe('portable library indexing', () => {
  it('does not scan an implicit machine-specific directory', () => {
    const snapshot = buildLibraryIndex()
    expect(snapshot.schemaVersion).toBe(5)
    expect(snapshot.books).toEqual([])
    expect(snapshot.roots).toEqual([])
    expect(snapshot.issues.some(issue => issue.title === '尚未添加馆藏目录')).toBe(true)
  })

  it('indexes only an explicitly selected generic root and reports progress', () => {
    const root = temporaryDirectory()
    fs.mkdirSync(path.join(root, '技术'))
    fs.writeFileSync(path.join(root, '技术', 'example.txt'), 'example text')
    fs.writeFileSync(path.join(root, 'example.pdf'), '%PDF-1.7\n')
    fs.writeFileSync(path.join(root, 'ignored.epub'), 'not enabled')
    const progress: IndexProgress[] = []

    const snapshot = buildLibraryIndex({ roots: [root], onProgress: value => progress.push(value) })

    expect(snapshot.books.map(book => book.format).sort()).toEqual(['PDF', 'TXT'])
    expect(snapshot.roots).toEqual([path.resolve(root)])
    expect(snapshot.structuredCatalogRoot).toBeUndefined()
    expect(snapshot.issues.some(issue => issue.detail.includes('.epub × 1'))).toBe(true)
    expect(progress.at(-1)?.phase).toBe('complete')
  })

  it('loads the optional structured catalog only when its root is supplied', () => {
    const root = temporaryDirectory()
    const registry = path.join(root, '01_MATERIAL_REGISTRY')
    const inbox = path.join(root, '00_INBOX_MATERIALS')
    const book = path.join(root, 'book.pdf')
    fs.mkdirSync(registry)
    fs.mkdirSync(inbox)
    fs.writeFileSync(book, '%PDF-1.7\n')
    fs.writeFileSync(path.join(registry, 'library-catalog.json'), JSON.stringify({
      records: [{ catalog_id: 'catalog-1', title: 'Portable catalog book', local_path: book, tags: ['技术'] }],
    }))

    const snapshot = buildLibraryIndex({ structuredCatalogRoot: root })

    expect(snapshot.books.some(item => item.id === 'catalog-1' && item.readable)).toBe(true)
    expect(snapshot.structuredCatalogRoot).toBe(path.resolve(root))
    expect(snapshot.roots).toEqual([path.resolve(root)])
  })
})
