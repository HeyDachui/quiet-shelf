import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const executablePath = process.env.QUIET_SHELF_EXE
const userData = path.join(root, 'output', 'qa-userdata-v4-narrow-window')
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(userData, { recursive: true })
const report = { createdAt: new Date().toISOString(), checks: [], screenshots: [], consoleErrors: [] }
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
  const shot = async name => { const target = path.join(output, name); await page.screenshot({ path: target, type: 'png' }); report.screenshots.push(target) }

  await page.waitForSelector('.library-page', { timeout: 60000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(760, 860))
  await page.waitForTimeout(320)
  check('窄窗口书房无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
  await shot('v4-04-narrow-library.png')

  await page.locator('.search-box input').fill('沉思录')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.book-article', { timeout: 30000 })
  check('窄窗口自动收起笔记栏', !(await page.locator('.reader-side').isVisible()))
  check('窄窗口正文无横向溢出', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
  await page.locator('.reader-stage-tools').getByRole('button', { name: '阅读排版和自动阅读' }).click()
  const popoverFits = await page.locator('.format-popover').evaluate(node => {
    const rect = node.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight
  })
  check('窄窗口排版浮层完整可见', popoverFits)
  await shot('v4-05-narrow-reader.png')

  await page.locator('.reader-head .icon-button').first().click()
  await page.waitForSelector('.library-page')
  await page.locator('.search-box input').fill('Vuelvete Imparable')
  await page.locator('.filter-drawer select').first().selectOption('PDF')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-reader', { timeout: 30000 })
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  await page.waitForTimeout(1800)
  const pdfCanvas = await page.locator('.pdf-page canvas').first().evaluate(canvas => ({ width: canvas.width, height: canvas.height, cssWidth: canvas.style.width, cssHeight: canvas.style.height }))
  check('窄窗口 PDF 首屏已经完成绘制', pdfCanvas.width > 0 && pdfCanvas.height > 0, JSON.stringify(pdfCanvas))
  check('窄窗口 PDF 工具栏无横向溢出', await page.locator('.pdf-toolbar').evaluate(node => node.scrollWidth <= node.clientWidth, await page.locator('.pdf-toolbar').evaluate(node => `${node.scrollWidth}/${node.clientWidth}`)))
  await shot('v4-06-narrow-pdf.png')

  check('无控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v4-narrow-window-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v4-narrow-window-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
