import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const executablePath = process.env.QUIET_SHELF_EXE
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-heavy-cycle-'))
fs.mkdirSync(output, { recursive: true })
const report = { createdAt: new Date().toISOString(), checks: [], steps: [], consoleErrors: [], memory: [] }
const check = (name, ok, detail = '') => report.checks.push({ name, ok, detail })
let app

try {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({ ...(executablePath ? { executablePath } : { cwd: root }), args: [...(executablePath ? [] : ['.']), `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'], env: { ...cleanEnv, QUIET_SHELF_E2E: '1' }, timeout: 30000 })
  const page = await app.firstWindow()
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('pageerror', error => report.consoleErrors.push(error.message))
  await page.waitForSelector('.library-page', { timeout: 60000 })
  const memory = async label => {
    const metrics = await app.evaluate(({ app }) => app.getAppMetrics().map(item => ({ type: item.type, pid: item.pid, workingSetSize: item.memory?.workingSetSize || 0, privateBytes: item.memory?.privateBytes || 0 })))
    report.memory.push({ label, metrics })
    return metrics
  }
  const search = page.locator('.search-box input')
  const openPdf = async title => {
    await search.fill(title)
    await page.locator('.book-tile').first().click()
    await page.waitForSelector('.pdf-open-confirm', { timeout: 45000 })
    await page.getByRole('button', { name: '打开阅读' }).click()
    await page.waitForSelector('.pdf-page canvas', { timeout: 45000 })
    await page.waitForTimeout(650)
    const canvasCount = await page.locator('.pdf-page canvas').count()
    report.steps.push({ title, canvasCount, alive: !page.isClosed() })
    await page.locator('.reader-head .icon-button').first().click()
    await page.waitForSelector('.library-page', { timeout: 10000 })
  }

  const baseline = await memory('start')
  const titles = ['城市规划原理 第4版', 'Deconstructing Product Design', 'Vuelvete Imparable']
  for (let cycle = 1; cycle <= 5; cycle++) {
    for (const title of titles) await openPdf(title)
    await memory(`cycle-${cycle}`)
  }
  const finalMemory = report.memory.at(-1)?.metrics || []
  const baselineRenderer = baseline.filter(item => item.type === 'Renderer' || item.type === 'Tab').reduce((total, item) => total + item.privateBytes, 0)
  const finalRenderer = finalMemory.filter(item => item.type === 'Renderer' || item.type === 'Tab').reduce((total, item) => total + item.privateBytes, 0)
  check('重型 PDF 循环切换后窗口仍存活', !page.isClosed() && report.steps.length === 15 && report.steps.every(item => item.canvasCount > 0), JSON.stringify(report.steps))
  check('循环后渲染进程内存没有失控增长', finalRenderer - baselineRenderer < 300 * 1024, `${baselineRenderer} KB -> ${finalRenderer} KB`)
  check('循环期间无渲染器控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  const diagnosticsPath = path.join(userData, 'runtime-events.jsonl')
  const diagnostics = fs.existsSync(diagnosticsPath) ? fs.readFileSync(diagnosticsPath, 'utf8') : ''
  check('循环期间无 PDF 解码初始化错误', !/wasmUrl|JBig2 failed to initialize|nulljbig2/i.test(diagnostics), diagnostics.slice(-1000))
  const screenshot = path.join(output, 'v6-heavy-reading-cycle.png')
  await page.screenshot({ path: screenshot, type: 'png' })
  report.screenshot = screenshot
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v6-heavy-reading-cycle-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v6-heavy-reading-cycle-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
