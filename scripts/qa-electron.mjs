import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const executablePath = process.env.QUIET_SHELF_EXE
fs.mkdirSync(output, { recursive: true })
const qaUserData = path.join(root, 'output', 'qa-userdata-v2')
fs.mkdirSync(qaUserData, { recursive: true })
const report = { startedAt: new Date().toISOString(), checks: [], consoleErrors: [], screenshots: [] }
const check = (name, ok, detail = '') => report.checks.push({ name, ok, detail })

let app
try {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({ ...(executablePath ? { executablePath } : { cwd: root }), args: [...(executablePath ? [] : ['.']), `--user-data-dir=${qaUserData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'], env: cleanEnv, timeout: 30000 })
  const page = await app.firstWindow()
  page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()) })
  page.on('pageerror', error => report.consoleErrors.push(error.message))
  await page.waitForSelector('.library-page', { timeout: 60000 })
  await page.waitForTimeout(800)
  await page.evaluate(() => {
    localStorage.setItem('qread:side-width', '390')
    localStorage.setItem('qread:outline-width', '230')
    localStorage.setItem('qread:text-auto-mode', 'off')
    localStorage.setItem('qread:pdf-auto-mode', 'off')
    localStorage.setItem('qread:text-auto-turn', 'false')
    localStorage.setItem('qread:pdf-auto-turn', 'false')
    for (const key of Object.keys(localStorage)) if (key.startsWith('qread:pdf:')) localStorage.removeItem(key)
  })
  const shot = async name => { const target = path.join(output, name); await page.screenshot({ path: target, type: 'png' }); report.screenshots.push(target) }

  const initial = await page.evaluate(() => ({ title: document.title, width: innerWidth, x: document.documentElement.scrollWidth > document.documentElement.clientWidth, categories: [...document.querySelectorAll('.category-rail button')].map(node => node.textContent) }))
  check('独立窗口标题', initial.title.includes('栖读'), initial.title)
  check('书店式分类可见', initial.categories.length >= 10 && initial.categories.some(value => value?.includes('文学小说')), initial.categories.join(' | '))
  check('首页无项目内部状态词', !(await page.locator('.library-page').textContent()).includes('候选'), '')
  check('初始无横向溢出', !initial.x, JSON.stringify(initial))
  await shot('v2-01-reading-room.png')

  const search = page.locator('.search-box input')
  await search.fill('蛤蟆先生')
  await page.waitForTimeout(300)
  const result = page.locator('.book-tile').first()
  await result.hover(); await page.waitForTimeout(200)
  check('真实书目搜索', await result.count() === 1, await result.textContent() || '')
  check('悬浮信息卡清晰可见', await result.locator('.hover-card').isVisible(), '')
  await shot('v2-02-search-hover.png')

  const filterToggle = page.getByRole('button', { name: '筛选', exact: true })
  const filterDrawer = page.locator('.filter-drawer')
  check('筛选默认展开', await filterDrawer.isVisible(), '')
  if (!await filterDrawer.isVisible()) await filterToggle.click()
  await page.locator('.filter-drawer select').first().selectOption('PDF')
  check('PDF 筛选可用', Number((await page.locator('.results-heading span').textContent())?.match(/\d+/)?.[0] || 0) > 0, await page.locator('.results-heading span').textContent() || '')
  await result.click()
  await page.waitForSelector('.pdf-open-confirm', { timeout: 30000 })
  await page.getByRole('button', { name: '打开阅读' }).click()
  await page.waitForSelector('.pdf-reader', { timeout: 30000 })
  await page.waitForSelector('.pdf-page canvas', { timeout: 30000 })
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some(node => node.width > 300 && node.height > 300), null, { timeout: 30000 })
  await page.waitForTimeout(350)
  await page.waitForFunction(() => document.querySelectorAll('.pdf-text-layer span').length > 0, null, { timeout: 30000 })
  check('PDF 连续页已建立', await page.locator('.pdf-page').count() > 20, String(await page.locator('.pdf-page').count()))
  check('PDF 默认适合宽度', await page.locator('.pdf-fit select').inputValue() === 'width', '')
  check('PDF 页面真实渲染', await page.locator('.pdf-page canvas').evaluateAll(nodes => nodes.some(node => node.width > 300 && node.height > 300)), '')
  check('PDF 文字层已建立', await page.locator('.pdf-text-layer span').count() > 0, String(await page.locator('.pdf-text-layer span').count()))
  await shot('v2-03-pdf-continuous.png')

  const sideBefore = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  const handle = page.locator('.resize-handle.side')
  const handleBox = await handle.boundingBox()
  if (handleBox) { await page.mouse.move(handleBox.x + 3, handleBox.y + 200); await page.mouse.down(); await page.mouse.move(handleBox.x - 130, handleBox.y + 200, { steps: 8 }); await page.mouse.up() }
  const sideAfter = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  check('右侧笔记栏可拖宽', sideAfter > sideBefore + 80, `${sideBefore} -> ${sideAfter}`)

  await page.locator('.reader-head .icon-button').first().click()
  await page.waitForSelector('.library-page')
  await page.locator('.search-box input').fill('沉思录')
  await page.waitForTimeout(300)
  const textBook = page.locator('.book-tile').first()
  check('真实 TXT 可搜索', await textBook.count() === 1, await textBook.textContent() || '')
  await textBook.click()
  await page.waitForSelector('.book-article', { timeout: 30000 })
  check('TXT 正文已加载', (await page.locator('.book-article').textContent() || '').length > 500, '')
  await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()
  await page.getByRole('button', { name: '黑体' }).click()
  const weight = page.locator('.format-popover input[type="range"]').nth(1)
  await weight.fill('600')
  check('字体和字重可调', await page.locator('.book-article').getAttribute('data-font') === 'sans' && (await page.locator('.book-article').getAttribute('style') || '').includes('600'), await page.locator('.book-article').getAttribute('style') || '')
  await weight.fill('500')
  await page.getByRole('button', { name: '阅读排版和自动阅读' }).click()

  const paragraph = page.locator('.book-article p').filter({ hasText: /\S+/ }).first()
  await paragraph.dblclick({ position: { x: 80, y: 24 } })
  await page.waitForTimeout(250)
  check('选文操作条明显可见', await page.locator('.selection-toolbar').isVisible(), '')
  await shot('v2-04a-selection-toolbar.png')
  if (await page.locator('.selection-toolbar').isVisible()) await page.getByRole('button', { name: '摘录到笔记' }).click()
  const notes = page.locator('.notes-sheet textarea')
  check('选文可摘录到笔记', (await notes.inputValue()).includes('> '), (await notes.inputValue()).slice(-100))
  await notes.fill(`${await notes.inputValue()}\n\n阅读测试：重点核对作者的论证前提。`)
  await shot('v2-04-text-notes-wide.png')

  await page.locator('.reader-head .icon-button').first().click()
  await page.getByRole('button', { name: '设置' }).click()
  check('四套主题完整', await page.locator('.theme-options button').count() === 4, String(await page.locator('.theme-options button').count()))
  await page.locator('.theme-options button').filter({ hasText: '护眼' }).click(); await page.waitForTimeout(250)
  check('护眼主题已切换', await page.evaluate(() => document.documentElement.dataset.theme === 'eye'), '')
  check('主流 AI 预设完整', await page.locator('.provider-grid button').count() === 8, await page.locator('.provider-grid').textContent() || '')
  await shot('v2-05-eye-settings.png')

  await page.getByRole('button', { name: '我的书房' }).click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 720))
  await page.waitForTimeout(400)
  const narrow = await page.evaluate(() => ({ width: innerWidth, x: document.documentElement.scrollWidth > document.documentElement.clientWidth, search: Boolean(document.querySelector('.search-box')), categories: Boolean(document.querySelector('.category-rail')) }))
  check('窄窗口主要控件可见', narrow.search && narrow.categories, JSON.stringify(narrow))
  check('窄窗口无页面级横向溢出', !narrow.x, JSON.stringify(narrow))
  await shot('v2-06-narrow.png')

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 840))
  await page.getByRole('button', { name: '书库整理' }).click()
  check('书库整理使用普通语言', await page.getByText('可以直接阅读').isVisible() && await page.getByText('需要留意的问题').isVisible(), '')
  await shot('v2-07-library-care.png')

  check('无未处理控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
} catch (error) {
  report.fatal = error?.stack || String(error)
  process.exitCode = 1
} finally {
  report.finishedAt = new Date().toISOString()
  report.ok = !report.fatal && report.checks.every(item => item.ok)
  if (!report.ok) process.exitCode = 1
  fs.writeFileSync(path.join(output, 'qa-report-v2.json'), JSON.stringify(report, null, 2), 'utf8')
  if (app) await app.close().catch(() => {})
  console.log(JSON.stringify(report, null, 2))
}
