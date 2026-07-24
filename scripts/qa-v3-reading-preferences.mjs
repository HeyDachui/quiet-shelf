import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const executablePath = process.env.QUIET_SHELF_EXE
const userData = path.join(root, 'output', 'qa-userdata-v3-reading-preferences')
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(userData, { recursive: true })
const report = { createdAt: new Date().toISOString(), checks: [], screenshots: [], consoleErrors: [] }
const check = (name, ok, detail = '') => report.checks.push({ name, ok, detail })
let app

try {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({ ...(executablePath ? { executablePath } : { cwd: root }), args: [...(executablePath ? [] : ['.']), `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'], env: cleanEnv, timeout: 30000 })
  const page = await app.firstWindow()
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('pageerror', error => report.consoleErrors.push(error.message))
  const shot = async name => { const target = path.join(output, name); await page.screenshot({ path: target, type: 'png' }); report.screenshots.push(target) }

  await page.waitForSelector('.library-page', { timeout: 60000 })
  check('筛选首屏默认展开', await page.locator('.filter-drawer').isVisible())
  const sortOptions = await page.locator('.sort-control option').allTextContents()
  check('排序包含时间字母大小', ['最近阅读', '文件更新时间', '书名（字母 / 拼音）', '文件大小'].every(item => sortOptions.includes(item)), sortOptions.join(' | '))
  check('书房可选择书库目录', await page.getByRole('button', { name: '选择书库目录' }).isVisible())

  await page.locator('.search-box input').fill('沉思录')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.book-article', { timeout: 30000 })
  await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()
  const ranges = page.locator('.format-popover input[type="range"]')
  await ranges.nth(3).fill('72')
  check('阅读亮度会保存', await page.evaluate(() => localStorage.getItem('qread:reader-brightness') === '72'))
  const autoText = page.locator('.auto-reading-row select')
  await autoText.selectOption('page')
  check('文本自动翻页可开关', await page.evaluate(() => localStorage.getItem('qread:text-auto-mode') === 'page'))
  await autoText.selectOption('off')
  await shot('v3-01-reader-brightness-auto-turn.png')
  await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()

  const article = page.locator('.book-article')
  await article.locator('p').first().dblclick({ position: { x: 80, y: 22 } })
  await page.waitForTimeout(180)
  check('选中工具条会出现', await page.locator('.selection-toolbar').isVisible())
  await page.locator('.reader-title').click()
  await page.waitForTimeout(120)
  check('点击别处后选中工具条自动取消', !(await page.locator('.selection-toolbar').isVisible()))

  await article.evaluate(node => { node.scrollTop = Math.min(node.scrollHeight - node.clientHeight, 900) })
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: '书籍' }).click()
  await page.getByRole('button', { name: '编辑' }).click()
  const personalForm = page.locator('.personal-book-form')
  await personalForm.locator('input').nth(0).fill('沉思录 · 我的版本')
  await personalForm.locator('select').selectOption({ label: '在读' })
  await personalForm.locator('input').nth(2).fill('重点, 重读')
  await personalForm.locator('textarea').fill('验证个人书籍信息会自动保存。')
  await page.getByRole('button', { name: '完成' }).click()
  check('个人书籍信息自动保存', await page.evaluate(() => Object.keys(localStorage)
    .filter(key => key.startsWith('qread:personal-book:'))
    .some(key => JSON.parse(localStorage.getItem(key) || '{}').status === '在读')))
  await shot('v3-02-personal-book-info.png')

  await page.locator('.reader-head .icon-button').first().click()
  await page.waitForSelector('.library-page')
  check('继续阅读可见', await page.locator('.continue-reading').isVisible(), await page.locator('.continue-reading').textContent() || '')

  await page.getByRole('button', { name: '设置' }).click()
  await page.locator('.provider-grid button', { hasText: 'DeepSeek' }).click()
  await page.waitForTimeout(750)
  await page.getByRole('button', { name: '我的书房' }).click()
  await page.getByRole('button', { name: '设置' }).click()
  await page.waitForTimeout(250)
  check('设置切页后不会丢失', await page.locator('.provider-grid button', { hasText: 'DeepSeek' }).evaluate(node => node.classList.contains('active')))
  await page.getByRole('button', { name: '书库整理' }).click()
  check('书库整理可选择目录', await page.getByRole('button', { name: '选择目录' }).isVisible())

  await page.getByRole('button', { name: '我的书房' }).click()
  await page.locator('.search-box input').fill('蛤蟆先生')
  await page.locator('.filter-drawer select').first().selectOption('PDF')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-reader', { timeout: 30000 })
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  const pdfAuto = page.locator('.pdf-auto-mode select')
  check('PDF 自动翻页控件可见', await pdfAuto.isVisible())
  await pdfAuto.selectOption('page')
  check('PDF 自动翻页会保存', await page.evaluate(() => localStorage.getItem('qread:pdf-auto-mode') === 'page'))
  await pdfAuto.selectOption('off')
  await shot('v3-03-pdf-auto-turn.png')

  check('没有新增控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v3-reading-preferences-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v3-reading-preferences-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
}
