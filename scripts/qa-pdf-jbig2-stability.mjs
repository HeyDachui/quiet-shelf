import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-jbig2-'))
const executablePath = process.env.QUIET_SHELF_EXE
fs.mkdirSync(output, { recursive: true })
const report = { createdAt: new Date().toISOString(), checks: [], consoleErrors: [], confirmationScreenshot: '', screenshot: '' }
const check = (name, ok, detail = '') => report.checks.push({ name, ok, detail })
let app

try {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({
    ...(executablePath ? { executablePath } : { cwd: root }),
    args: [...(executablePath ? [] : ['.']), `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'],
    env: { ...cleanEnv, QUIET_SHELF_E2E: '1' },
    timeout: 30000,
  })
  const page = await app.firstWindow()
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('pageerror', error => report.consoleErrors.push(error.message))
  await page.waitForSelector('.library-page', { timeout: 60000 })

  const wasm = await page.evaluate(async () => {
    const response = await fetch('qread://assets/wasm/jbig2.wasm')
    return { status: response.status, type: response.headers.get('content-type'), bytes: (await response.arrayBuffer()).byteLength }
  })
  check('JBIG2 离线解码资源可读取', wasm.status === 200 && wasm.type?.includes('application/wasm') && wasm.bytes > 100000, JSON.stringify(wasm))

  const range = await page.evaluate(async () => {
    const library = await window.quietShelf.getLibrary()
    const book = library.books.find(item => item.title.includes('城市规划原理 第4版'))
    if (!book) return { missing: true }
    const url = await window.quietShelf.bookUrl(book.id)
    const response = await fetch(url, { headers: { Range: 'bytes=0-1023' } })
    return { status: response.status, range: response.headers.get('content-range'), bytes: (await response.arrayBuffer()).byteLength }
  })
  check('本地 PDF 按需字节范围读取', range.status === 206 && range.bytes === 1024 && /^bytes 0-1023\//.test(range.range || ''), JSON.stringify(range))

  const suffixRange = await page.evaluate(async () => {
    const library = await window.quietShelf.getLibrary()
    const book = library.books.find(item => item.title.includes('城市规划原理 第4版'))
    if (!book) return { missing: true }
    const url = await window.quietShelf.bookUrl(book.id)
    const response = await fetch(url, { headers: { Range: 'bytes=-512' } })
    return { status: response.status, range: response.headers.get('content-range'), bytes: (await response.arrayBuffer()).byteLength }
  })
  check('本地 PDF 末尾字节范围读取', suffixRange.status === 206 && suffixRange.bytes === 512 && /^bytes \d+-\d+\//.test(suffixRange.range || ''), JSON.stringify(suffixRange))

  await page.locator('.search-box input').fill('城市规划原理 第4版')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  const confirmation = await page.locator('.pdf-open-confirm').innerText()
  check('PDF 类型识别后需要确认打开', /扫描／图片型 PDF|文字型 PDF|混合型 PDF/.test(confirmation) && confirmation.includes('打开阅读'), confirmation)
  const confirmationScreenshot = path.join(output, 'v6-pdf-type-confirmation.png')
  await page.screenshot({ path: confirmationScreenshot, type: 'png' })
  report.confirmationScreenshot = confirmationScreenshot
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  const pageControl = page.locator('.pdf-page-control input')
  await pageControl.fill('2')
  await pageControl.press('Enter')
  await page.waitForTimeout(2500)
  const pdf = await page.evaluate(() => ({
    page: document.querySelector('.pdf-page-control input')?.value,
    canvases: [...document.querySelectorAll('.pdf-page canvas')].map(canvas => ({ width: canvas.width, height: canvas.height })),
    problem: document.querySelector('.pdf-problem-banner')?.textContent || '',
  }))
  check('真实 JBIG2 PDF 可连续绘制', pdf.page === '2' && pdf.canvases.some(canvas => canvas.width > 0 && canvas.height > 0) && !pdf.problem, JSON.stringify(pdf))
  const diagnostics = fs.existsSync(path.join(userData, 'runtime-events.jsonl')) ? fs.readFileSync(path.join(userData, 'runtime-events.jsonl'), 'utf8') : ''
  check('无缺失 wasm 或 JBIG2 初始化错误', !/wasmUrl|JBig2 failed to initialize|nulljbig2/i.test(diagnostics), diagnostics.slice(-1000))
  check('无渲染器控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  const screenshot = path.join(output, 'v6-pdf-jbig2-stability.png')
  await page.screenshot({ path: screenshot, type: 'png' })
  report.screenshot = screenshot
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v6-pdf-jbig2-stability-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v6-pdf-jbig2-stability-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
