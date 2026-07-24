import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test, _electron as electron } from '@playwright/test'

const root = path.resolve(import.meta.dirname, '..', '..')

function createTwoPagePdf() {
  const streams = [
    'BT /F1 18 Tf 72 720 Td (QuietShelf PDF regression page 1) Tj ET',
    'BT /F1 18 Tf 72 720 Td (QuietShelf PDF regression page 2) Tj ET',
  ]
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(streams[0])} >>\nstream\n${streams[0]}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>',
    `<< /Length ${Buffer.byteLength(streams[1])} >>\nstream\n${streams[1]}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let content = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(content))
    content += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xrefOffset = Buffer.byteLength(content)
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  content += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(content, 'ascii')
}

test('desktop shell opens the usable library and settings', async () => {
  test.setTimeout(90000)
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-e2e-'))
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'],
    cwd: root,
    env: { ...cleanEnv, QUIET_SHELF_E2E: '1', QUIET_SHELF_E2E_INDEX_HOLD_MS: '1200' },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.library-page', { timeout: 60000 })
    await expect(page).toHaveTitle(/栖读/)
    const rendererSecurity = await page.evaluate(async () => {
      const library = await window.quietShelf.getLibrary()
      const pdf = library.books.find(book => book.format === 'PDF' && book.readable)
      const pdfUrl = pdf ? await window.quietShelf.bookUrl(pdf.id) : ''
      return {
        url: window.location.href,
        library: JSON.stringify(library),
        pdfUrl,
        hasArbitraryPathApi: 'openPath' in window.quietShelf,
        csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') || '',
      }
    })
    expect(rendererSecurity.url).toMatch(/^app:\/\/quietshelf\//)
    expect(rendererSecurity.hasArbitraryPathApi).toBe(false)
    expect(rendererSecurity.library).not.toMatch(/[A-Za-z]:\\/)
    if (rendererSecurity.pdfUrl) expect(rendererSecurity.pdfUrl).toMatch(/^qread:\/\/book\/[A-Za-z0-9_-]{40,}$/)
    expect(rendererSecurity.csp).not.toContain("script-src 'self' 'unsafe-inline'")
    const webPreferences = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences())
    expect(webPreferences.sandbox).toBe(true)
    expect(webPreferences.nodeIntegration).toBe(false)
    const geolocationPermission = await page.evaluate(async () => (await navigator.permissions.query({ name: 'geolocation' })).state)
    expect(geolocationPermission).toBe('denied')
    await expect(page.locator('.filter-drawer')).toBeVisible()
    await page.getByRole('button', { name: '设置' }).click()
    await expect(page.getByRole('heading', { name: '阅读与连接' })).toBeVisible()
    await page.getByRole('button', { name: '书库整理' }).click()
    await page.getByRole('button', { name: '重新扫描书库' }).click()
    await expect(page.getByRole('button', { name: '停止扫描' })).toBeVisible()
    await expect.poll(() => app.evaluate(({ app }) => app.getAppMetrics().some(metric => metric.name === 'QuietShelf Library Indexer'))).toBe(true)
    await page.getByRole('button', { name: '设置' }).click()
    await expect(page.getByRole('heading', { name: '阅读与连接' })).toBeVisible()
    await page.getByRole('button', { name: '书库整理' }).click()
    await page.getByRole('button', { name: '停止扫描' }).click()
    await expect(page.getByRole('button', { name: '重新扫描书库' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('reader regressions preserve recency, report failed saves, and resume PDF auto-scroll', async () => {
  test.setTimeout(120000)
  const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-reader-regression-'))
  const userData = path.join(testRoot, 'profile')
  const libraryRoot = path.join(testRoot, 'library')
  fs.mkdirSync(userData, { recursive: true })
  fs.mkdirSync(libraryRoot, { recursive: true })
  fs.writeFileSync(path.join(libraryRoot, 'Regression Text.txt'), 'QuietShelf regression text.\n\n'.repeat(800), 'utf8')
  fs.writeFileSync(path.join(libraryRoot, 'Regression PDF.pdf'), createTwoPagePdf())
  fs.writeFileSync(path.join(userData, 'library-roots.json'), JSON.stringify([libraryRoot]), 'utf8')

  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'],
    cwd: root,
    env: { ...cleanEnv, QUIET_SHELF_E2E: '1' },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.library-page', { timeout: 60000 })
    const library = await page.evaluate(() => window.quietShelf.getLibrary())
    const textBook = library.books.find(book => book.title === 'Regression Text')
    const pdfBook = library.books.find(book => book.title === 'Regression PDF')
    expect(textBook).toBeTruthy()
    expect(pdfBook).toBeTruthy()

    const seededTimestamp = 1000
    await page.evaluate(({ book, updatedAt }) => {
      localStorage.setItem(`qread:reading-state:${book.id}`, JSON.stringify({
        bookId: book.id,
        title: book.title,
        author: book.author,
        format: book.format,
        updatedAt,
      }))
      localStorage.setItem('qread:font-size', '20')
      localStorage.setItem('qread:line-height', '1.85')
      localStorage.removeItem('qread:text-layout-version')
    }, { book: textBook!, updatedAt: seededTimestamp })
    await page.locator('.search-box input').fill(textBook!.title)
    await page.locator('.book-tile').first().click()
    await page.waitForSelector('.book-article', { timeout: 30000 })
    const comfortableLayout = await page.locator('.book-article').evaluate(node => {
      const article = node as HTMLElement
      const firstParagraph = article.querySelector('p')
      return {
        layout: article.dataset.layout,
        indentEnabled: article.dataset.firstLineIndent,
        fontSize: article.style.fontSize,
        lineHeight: article.style.lineHeight,
        width: Math.round(article.getBoundingClientRect().width),
        paragraphCount: article.querySelectorAll('p').length,
        firstLineIndent: firstParagraph ? getComputedStyle(firstParagraph).textIndent : '',
      }
    })
    expect(comfortableLayout).toMatchObject({
      layout: 'smart',
      indentEnabled: 'true',
      fontSize: '18px',
      lineHeight: '1.7',
      width: 740,
      firstLineIndent: '36px',
    })
    expect(comfortableLayout.paragraphCount).toBeLessThan(800)
    await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()
    await expect(page.getByText('智能排版会合并正文中的硬换行')).toBeVisible()
    await expect(page.getByRole('button', { name: '智能', exact: true })).toHaveClass(/active/)
    await expect(page.getByRole('checkbox')).toBeChecked()
    await page.getByRole('button', { name: '两端', exact: true }).click()
    await expect.poll(() => page.locator('.book-article p').first().evaluate(node => getComputedStyle(node).textAlign)).toBe('justify')
    await page.getByRole('button', { name: '原文', exact: true }).click()
    await expect(page.locator('.book-article')).toHaveAttribute('data-layout', 'original')
    await expect.poll(() => page.locator('.book-article p.preformatted').count()).toBeGreaterThan(0)
    await expect.poll(() => page.locator('.book-article p').first().evaluate(node => ({
      whiteSpace: getComputedStyle(node).whiteSpace,
      keepsBlankLines: Boolean(node.textContent?.includes('\n\n')),
    }))).toEqual({ whiteSpace: 'pre-wrap', keepsBlankLines: true })
    await page.getByRole('button', { name: '恢复舒适默认' }).click()
    await expect(page.locator('.book-article')).toHaveAttribute('data-layout', 'smart')
    await expect.poll(() => page.locator('.book-article p.preformatted').count()).toBe(0)
    await expect.poll(() => page.evaluate(() => ({
      version: localStorage.getItem('qread:text-layout-version'),
      width: localStorage.getItem('qread:text-reading-width'),
      alignment: localStorage.getItem('qread:text-alignment'),
    }))).toEqual({ version: '3', width: '740', alignment: 'left' })
    if (process.env.QUIET_SHELF_E2E_EVIDENCE_DIR) {
      fs.mkdirSync(process.env.QUIET_SHELF_E2E_EVIDENCE_DIR, { recursive: true })
      await page.screenshot({ path: path.join(process.env.QUIET_SHELF_E2E_EVIDENCE_DIR, 'txt-comfortable-layout.png') })
    }
    await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()
    const refreshedTimestamp = await page.evaluate((bookId) => {
      return JSON.parse(localStorage.getItem(`qread:reading-state:${bookId}`) || '{}').updatedAt
    }, textBook!.id)
    expect(refreshedTimestamp).toBeGreaterThan(seededTimestamp)

    await page.evaluate(() => {
      const paragraph = document.querySelector('.book-article p')
      const text = paragraph?.firstChild
      if (!text) throw new Error('Regression text paragraph was not rendered.')
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, Math.min(27, text.textContent?.length || 0))
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
    await expect(page.locator('.selection-toolbar')).toBeVisible()
    await page.getByRole('button', { name: 'AI', exact: true }).click()
    const lockedSelection = page.getByLabel('已锁定选段')
    await expect(lockedSelection).toContainText('QuietShelf regression text')
    await expect.poll(() => page.evaluate(() => {
      const registry = (CSS as unknown as { highlights?: { has(name: string): boolean } }).highlights
      return registry?.has('quietshelf-ai-selection') || false
    })).toBe(true)
    const questionInput = page.getByRole('textbox', { name: '你的问题' })
    await page.getByRole('button', { name: /核心观点/ }).click()
    await expect(questionInput).toHaveValue('这段文字的核心观点是什么？请用简洁的语言概括，并说明判断依据。')
    await page.getByRole('button', { name: /写作技巧/ }).click()
    await expect(questionInput).toHaveValue('这段文字使用了哪些表达或写作技巧？请结合原文说明它们的作用。')
    await expect(page.getByRole('button', { name: /延伸关联/ })).toBeEnabled()
    await expect(page.getByRole('button', { name: /相似书籍/ })).toBeEnabled()
    if (process.env.QUIET_SHELF_E2E_EVIDENCE_DIR) {
      fs.mkdirSync(process.env.QUIET_SHELF_E2E_EVIDENCE_DIR, { recursive: true })
      await page.screenshot({ path: path.join(process.env.QUIET_SHELF_E2E_EVIDENCE_DIR, 'ai-selection-context.png') })
    }
    await page.getByTitle('清除当前选段').click()
    await expect(page.locator('.selection-empty')).toBeVisible()
    await expect.poll(() => page.evaluate(() => {
      const registry = (CSS as unknown as { highlights?: { has(name: string): boolean } }).highlights
      return registry?.has('quietshelf-ai-selection') || false
    })).toBe(false)

    await page.getByRole('button', { name: '笔记', exact: true }).click()
    await page.evaluate(() => {
      const testWindow = window as typeof window & { __quietShelfOriginalSetItem?: Storage['setItem'] }
      testWindow.__quietShelfOriginalSetItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith('qread:notes:')) throw new DOMException('Quota exceeded', 'QuotaExceededError')
        return testWindow.__quietShelfOriginalSetItem!.call(this, key, value)
      }
    })
    const notes = page.locator('.notes-sheet textarea')
    await notes.fill('This note must not be reported as saved.')
    await expect(page.locator('.notes-save-state')).toContainText('保存失败')

    await page.evaluate(() => {
      const testWindow = window as typeof window & { __quietShelfOriginalSetItem?: Storage['setItem'] }
      if (testWindow.__quietShelfOriginalSetItem) Storage.prototype.setItem = testWindow.__quietShelfOriginalSetItem
      delete testWindow.__quietShelfOriginalSetItem
    })
    await notes.fill('This note is safely persisted.')
    await expect(page.locator('.notes-save-state')).toContainText('已自动保存')
    await expect.poll(() => page.evaluate((bookId) => localStorage.getItem(`qread:notes:${bookId}`), textBook!.id)).toBe('This note is safely persisted.')

    await page.getByTitle('返回书房').click()
    await page.waitForSelector('.library-page')
    await page.evaluate((bookId) => {
      localStorage.setItem('qread:pdf-auto-mode', 'scroll')
      localStorage.setItem('qread:auto-turn-seconds', '3')
      localStorage.setItem(`qread:pdf:${bookId}`, '1')
    }, pdfBook!.id)
    await page.locator('.search-box input').fill(pdfBook!.title)
    await page.locator('.book-tile').first().click()
    await page.getByRole('button', { name: '打开阅读' }).waitFor({ timeout: 30000 })
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: '打开阅读' }).click()
    const scroll = page.locator('.pdf-scroll')
    await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
    await page.waitForSelector('.pdf-text-layer span', { timeout: 30000 })
    await expect(page.locator('.reader-progress')).toContainText('/ 2 页')
    const selectedPdfText = await page.evaluate(() => {
      const span = [...document.querySelectorAll('.pdf-text-layer span')].find(node => node.textContent?.includes('QuietShelf'))
      const text = span?.firstChild
      if (!text) throw new Error('PDF text layer was not rendered.')
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, Math.min(20, text.textContent?.length || 0))
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      return selection?.toString().trim() || ''
    })
    await expect(page.locator('.selection-toolbar')).toBeVisible()
    await page.getByRole('button', { name: 'AI', exact: true }).click()
    await expect(page.getByLabel('已锁定选段')).toContainText(selectedPdfText)
    await expect.poll(() => page.evaluate(() => CSS.highlights.has('quietshelf-ai-selection'))).toBe(true)
    await page.getByTitle('清除当前选段').click()
    await expect.poll(() => page.evaluate(() => CSS.highlights.has('quietshelf-ai-selection'))).toBe(false)
    await expect.poll(() => scroll.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(true)
    const before = await scroll.evaluate(node => node.scrollTop)
    await page.waitForTimeout(1200)
    const after = await scroll.evaluate(node => node.scrollTop)
    expect(after).toBeGreaterThan(before + 20)

    await page.getByTitle('返回书房').click()
    await page.waitForSelector('.library-page')
    await page.evaluate((bookId) => {
      localStorage.setItem('qread:pdf-auto-mode', 'page')
      localStorage.setItem('qread:auto-turn-seconds', '3')
      localStorage.setItem(`qread:pdf:${bookId}`, '1')
    }, pdfBook!.id)
    await page.locator('.search-box input').fill(pdfBook!.title)
    await page.locator('.book-tile').first().click()
    await page.getByRole('button', { name: '打开阅读' }).waitFor({ timeout: 30000 })
    await page.waitForTimeout(3300)
    await page.getByRole('button', { name: '打开阅读' }).click()
    const pageInput = page.locator('.pdf-page-control input')
    await expect(pageInput).toHaveValue('1')
    await expect.poll(() => pageInput.inputValue(), { timeout: 4500 }).toBe('2')
  } finally {
    await app.close()
    fs.rmSync(testRoot, { recursive: true, force: true })
  }
})
