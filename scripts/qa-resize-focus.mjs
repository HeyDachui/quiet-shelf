import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const executablePath = process.env.QUIET_SHELF_EXE
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-resize-focus-'))
fs.mkdirSync(output, { recursive: true })

const checks = []
const check = (name, ok, detail = '') => checks.push({ name, ok, detail })
let app

try {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
  app = await electron.launch({
    ...(executablePath ? { executablePath } : { cwd: root }),
    args: [...(executablePath ? [] : ['.']), `--user-data-dir=${userData}`, '--disable-gpu', '--disable-gpu-compositing', '--in-process-gpu'],
    env: cleanEnv,
    timeout: 30000,
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.library-page', { timeout: 60000 })
  await page.evaluate(() => localStorage.setItem('qread:side-width', '390'))
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.reader-workspace', { timeout: 30000 })

  const handle = page.locator('.resize-handle.side')
  const box = await handle.boundingBox()
  if (!box) throw new Error('未找到右侧分隔条')

  const startX = box.x + box.width / 2
  const startY = box.y + Math.min(180, box.height / 2)
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX - 70, startY, { steps: 4 })
  check('拖动中状态已建立', await page.locator('body').evaluate(node => node.classList.contains('is-resizing')))

  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForTimeout(250)
  check('窗口失焦立即结束拖动', !(await page.locator('body').evaluate(node => node.classList.contains('is-resizing'))))

  await page.mouse.up()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(150)
  const recoveredWidth = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  await page.mouse.move(startX - 180, startY, { steps: 4 })
  const afterLooseMove = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  check('返回后的普通移动不再拖栏', Math.abs(afterLooseMove - recoveredWidth) < 1, `${recoveredWidth} -> ${afterLooseMove}`)

  const detailTab = page.locator('.reader-side nav button').first()
  await detailTab.click()
  check('返回后其他界面可以操作', await detailTab.evaluate(node => node.classList.contains('active')))

  const freshBox = await handle.boundingBox()
  if (!freshBox) throw new Error('恢复后未找到右侧分隔条')
  const normalBefore = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  await page.mouse.move(freshBox.x + freshBox.width / 2, freshBox.y + Math.min(180, freshBox.height / 2))
  await page.mouse.down()
  await page.mouse.move(freshBox.x - 60, freshBox.y + Math.min(180, freshBox.height / 2), { steps: 4 })
  await page.mouse.up()
  const normalAfter = await page.locator('.reader-side').evaluate(node => node.getBoundingClientRect().width)
  check('恢复后正常拖动仍可使用', normalAfter > normalBefore + 30, `${normalBefore} -> ${normalAfter}`)

  const screenshot = path.join(output, 'v2-08-resize-focus-recovery.png')
  await page.screenshot({ path: screenshot, type: 'png' })
  const report = { createdAt: new Date().toISOString(), checks, screenshot }
  fs.writeFileSync(path.join(output, 'resize-focus-report.json'), JSON.stringify(report, null, 2))
  if (checks.some(item => !item.ok)) process.exitCode = 1
  console.log(JSON.stringify(report, null, 2))
} finally {
  if (app) await app.close()
}
