import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-stability-'))
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-userdata-'))
fs.mkdirSync(output, { recursive: true })

const report = { createdAt: new Date().toISOString(), fixture, checks: [], screenshots: [], consoleErrors: [] }
const check = (name, ok, detail = '') => report.checks.push({ name, ok, detail })
let app

try {
  for (let index = 1; index <= 12; index++) {
    fs.writeFileSync(path.join(fixture, `稳定审计 ${String(index).padStart(2, '0')}.txt`), `第 ${index} 本稳定审计文本\n\n这是一段用于连续切换阅读器的普通正文。\n\n打开下一本书前，上一本文本请求必须已经被安全释放。\n`, 'utf8')
  }
  const largePath = path.join(fixture, '超大文本稳定审计.txt')
  const descriptor = fs.openSync(largePath, 'w')
  const chunk = Buffer.from('超大文本压力段落：读取器必须只取安全前段，不能将整个文件一次性送入主进程或阅读器布局。\n\n', 'utf8')
  try {
    for (let index = 0; index < 260000; index++) fs.writeSync(descriptor, chunk)
  } finally { fs.closeSync(descriptor) }
  fs.writeFileSync(path.join(userData, 'library-roots.json'), JSON.stringify([fixture]), 'utf8')

  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({
    args: ['.', `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'],
    cwd: root,
    env: { ...cleanEnv, QUIET_SHELF_E2E: '1' },
    timeout: 30000,
  })
  const page = await app.firstWindow()
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('pageerror', error => report.consoleErrors.push(error.message))
  const shot = async name => { const target = path.join(output, name); await page.screenshot({ path: target, type: 'png' }); report.screenshots.push(target) }

  await page.waitForSelector('.library-page', { timeout: 60000 })
  await page.evaluate(() => window.quietShelf.reportDiagnostic({ kind: 'qa-diagnostic', detail: 'renderer diagnostic bridge check' }))
  await page.waitForTimeout(80)
  const diagnostics = fs.existsSync(path.join(userData, 'runtime-events.jsonl')) ? fs.readFileSync(path.join(userData, 'runtime-events.jsonl'), 'utf8') : ''
  check('渲染异常记录通道可用', diagnostics.includes('renderer-qa-diagnostic'))
  const search = page.locator('.search-box input')
  const openByTitle = async title => {
    await search.fill(title)
    await page.locator('.book-tile').first().click()
    await page.waitForSelector('.book-article', { timeout: 30000 })
  }
  const returnToLibrary = async () => {
    await page.locator('.reader-head .icon-button').first().click()
    await page.waitForSelector('.library-page', { timeout: 10000 })
  }

  await openByTitle('超大文本稳定审计')
  await page.waitForTimeout(500)
  const largeText = page.locator('.book-article')
  const largeLength = (await largeText.textContent() || '').length
  const largeBlocks = await page.locator('.book-article p').count()
  check('超大 TXT 受控加载', largeLength > 100000 && largeLength < 2500000, String(largeLength))
  check('超大 TXT 正文节点受控', largeBlocks > 1 && largeBlocks < 700, String(largeBlocks))
  await shot('v5-01-large-text-stability.png')
  await returnToLibrary()

  for (let index = 1; index <= 12; index++) {
    await openByTitle(`稳定审计 ${String(index).padStart(2, '0')}`)
    const text = await page.locator('.book-article').textContent()
    check(`连续打开文本 ${index}`, Boolean(text?.includes(`第 ${index} 本稳定审计文本`)), text?.slice(0, 80) || '')
    await returnToLibrary()
  }

  await search.fill('Vuelvete Imparable')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  check('第一本 PDF 已稳定打开', await page.locator('.pdf-page canvas').count() > 0)
  check('第一本 PDF 画布数量受控', await page.locator('.pdf-page canvas').count() <= 5, String(await page.locator('.pdf-page canvas').count()))
  await returnToLibrary()
  await search.fill('蛤蟆先生')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  check('切换后的第二本 PDF 已稳定打开', await page.locator('.pdf-page canvas').count() > 0)
  await shot('v5-02-pdf-to-pdf-stability.png')
  await returnToLibrary()

  await openByTitle('稳定审计 01')
  check('超大文本后仍可打开普通 TXT', (await page.locator('.book-article').textContent() || '').includes('第 1 本稳定审计文本'))
  await page.getByRole('button', { name: '画笔' }).click()
  const ink = page.locator('.ink-wrap canvas')
  await ink.waitFor({ state: 'visible', timeout: 10000 })
  const box = await ink.boundingBox()
  if (!box) throw new Error('画笔画布没有可用尺寸')
  await page.mouse.move(box.x + 40, box.y + 40)
  await page.mouse.down()
  for (let index = 0; index < 180; index++) await page.mouse.move(box.x + 40 + index * 1.4, box.y + 42 + Math.sin(index / 8) * 20)
  await page.mouse.up()
  await page.waitForTimeout(700)
  check('画笔连续输入后仍可保存', await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('qread:ink:') && (localStorage.getItem(key) || '').includes('"points"'))))
  await shot('v5-03-after-multiple-books.png')
  check('桌面壳未在连续切书后关闭', !page.isClosed())
  check('无渲染器控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v5-stability-stress-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v5-stability-stress-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
