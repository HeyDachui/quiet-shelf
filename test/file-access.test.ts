import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPdfFileGrant, pdfGrantUrl, verifyPdfFileGrant } from '../electron/main/file-access'

const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    const resolved = path.resolve(root)
    if (resolved.startsWith(path.resolve(os.tmpdir()) + path.sep)) fs.rmSync(resolved, { recursive: true, force: true })
  }
})

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-security-'))
  temporaryRoots.push(root)
  const file = path.join(root, 'book.pdf')
  fs.writeFileSync(file, '%PDF-test')
  return { root, file }
}

describe('opaque PDF file grants', () => {
  it('creates a high-entropy URL without exposing the absolute path', () => {
    const { root, file } = fixture()
    const grant = createPdfFileGrant(file, [root], 1000, 60_000)
    const url = pdfGrantUrl(grant.token)
    expect(url).toMatch(/^qread:\/\/book\/[A-Za-z0-9_-]{40,}$/)
    expect(url).not.toContain(encodeURIComponent(file))
    expect(verifyPdfFileGrant(grant, 2000)).toBe(fs.realpathSync.native(file))
  })

  it('refuses a PDF outside the authorized roots', () => {
    const first = fixture()
    const second = fixture()
    expect(() => createPdfFileGrant(second.file, [first.root])).toThrow(/不在已授权书库/)
  })

  it('revokes a grant if the file changes after authorization', () => {
    const { root, file } = fixture()
    const grant = createPdfFileGrant(file, [root])
    fs.writeFileSync(file, '%PDF-replaced-with-different-size')
    expect(() => verifyPdfFileGrant(grant)).toThrow(/发生变化/)
  })

  it('rejects non-PDF files even when they are indexed under an allowed root', () => {
    const { root } = fixture()
    const textFile = path.join(root, 'book.txt')
    fs.writeFileSync(textFile, 'private text')
    expect(() => createPdfFileGrant(textFile, [root])).toThrow(/只对 PDF/)
  })
})
