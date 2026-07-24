import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-pdf-remote-'))
const executablePath = process.env.QUIET_SHELF_EXE
fs.mkdirSync(output, { recursive: true })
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
  await page.waitForSelector('.library-page', { timeout: 60000 })
  await page.locator('.search-box input').fill('Vuelvete Imparable')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  const pageControl = page.locator('.pdf-page-control input')
  await pageControl.fill('155')
  await pageControl.press('Enter')
  await page.waitForTimeout(1800)
  const remote = await page.evaluate(() => {
    const root = document.querySelector('.pdf-scroll')
    const page155 = document.querySelector('.pdf-page[data-page="155"]')
    const canvas = page155?.querySelector('canvas')
    return {
      scrollTop: root?.scrollTop,
      input: document.querySelector('.pdf-page-control input')?.value,
      page155Offset: page155?.offsetTop,
      page155Top: page155?.getBoundingClientRect().top,
      canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.style.width, cssHeight: canvas.style.height } : null,
      activePages: [...document.querySelectorAll('.pdf-page canvas')].map(canvas => canvas.closest('.pdf-page')?.dataset.page),
    }
  })
  check('跳到第 155 页后画布真实绘制', Boolean(remote.canvas && remote.canvas.width > 0 && remote.canvas.height > 0), JSON.stringify(remote))
  const shot = path.join(output, 'v5-pdf-remote-page-155.png')
  await page.screenshot({ path: shot })
  report.screenshots.push(shot)
  const scrollChecks = []
  for (const targetPage of [35, 92, 130, 155, 172]) {
    await page.evaluate(pageNumber => {
      document.querySelector(`.pdf-page[data-page="${pageNumber}"]`)?.scrollIntoView({ behavior: 'auto', block: 'start' })
    }, targetPage)
    await page.waitForTimeout(900)
    const state = await page.evaluate(pageNumber => {
      const target = document.querySelector(`.pdf-page[data-page="${pageNumber}"]`)
      const canvas = target?.querySelector('canvas')
      return {
        input: document.querySelector('.pdf-page-control input')?.value,
        canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      }
    }, targetPage)
    scrollChecks.push({ targetPage, ...state })
  }
  check('连续滚动到多个远页后均补绘正文', scrollChecks.every(item => item.input === String(item.targetPage) && item.canvas && item.canvas.width > 0 && item.canvas.height > 0), JSON.stringify(scrollChecks))
  const scrollShot = path.join(output, 'v5-pdf-remote-page-scroll.png')
  await page.screenshot({ path: scrollShot })
  report.screenshots.push(scrollShot)
  check('远页 PDF 无控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v5-pdf-remote-pages-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v5-pdf-remote-pages-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
