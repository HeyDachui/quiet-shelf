import { _electron as electron } from 'playwright'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'output', 'playwright')
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-shelf-ai-context-'))
const userData = path.join(testRoot, 'profile')
const libraryRoot = path.join(testRoot, 'library')
const executablePath = process.env.QUIET_SHELF_EXE
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(libraryRoot, { recursive: true })
fs.writeFileSync(path.join(libraryRoot, '沉思录.txt'), '我们听到的一切都是一个观点，不是事实。我们看见的一切都是一个视角，不是真相。\n\n阅读让人重新检查自己的判断。'.repeat(20), 'utf8')
fs.writeFileSync(path.join(userData, 'library-roots.json'), JSON.stringify([libraryRoot]), 'utf8')
const report = { createdAt: new Date().toISOString(), checks: [], consoleErrors: [], screenshot: '' }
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
  await page.getByRole('button', { name: '设置' }).click()
  await page.locator('.provider-grid button', { hasText: '本机模型' }).click()
  await page.getByLabel('接口地址').fill('http://127.0.0.1:1/v1/chat/completions')
  await page.locator('.toggle-line').click()
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: '我的书房' }).click()
  await page.locator('.search-box input').fill('沉思录')
  await page.locator('.book-tile').first().click()
  await page.waitForSelector('.book-article p', { timeout: 30000 })

  const selected = await page.locator('.book-article p').first().evaluate(node => {
    const text = node.firstChild
    if (!text) return ''
    const value = text.textContent || ''
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(value.length, 24))
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
    return value.slice(0, 24).trim()
  })
  await page.waitForSelector('.selection-toolbar', { timeout: 30000 })
  await page.getByRole('button', { name: 'AI', exact: true }).click()
  const question = page.getByRole('textbox', { name: '你的问题' })
  const highlightLocked = await page.evaluate(() => {
    const registry = CSS.highlights
    return registry.has('quietshelf-ai-selection')
  })
  await page.getByRole('button', { name: /写作技巧/ }).click()
  const quickQuestion = await question.inputValue()
  check('切换到右侧后正文高亮仍锁定', highlightLocked, '')
  check('快捷问题可直接填入', quickQuestion === '这段文字使用了哪些表达或写作技巧？请结合原文说明它们的作用。', quickQuestion)
  await question.fill('请解释这一段的核心观点。')
  await page.waitForTimeout(180)
  const context = await page.locator('.selection-box').innerText()
  check('切换到 AI 面板后保留选段', Boolean(selected) && context.includes(selected), JSON.stringify({ selected, context }))
  check('输入问题后选段仍保留', context.includes(selected) && await question.inputValue() === '请解释这一段的核心观点。', JSON.stringify({ context, question: await question.inputValue() }))
  const sendButton = page.getByRole('button', { name: '发送选段并讨论' })
  check('配置完成时可发送讨论请求', await sendButton.isEnabled(), '')
  await sendButton.click()
  await page.waitForSelector('.ai-answer', { timeout: 10000 })
  const answer = await page.locator('.ai-answer').innerText()
  check('本机 AI 不可达时会显示错误并恢复操作', /无法连接 AI 服务/.test(answer) && await sendButton.isEnabled(), answer)
  check('无渲染器控制台错误', report.consoleErrors.length === 0, report.consoleErrors.join('\n'))
  const screenshot = path.join(output, 'v8-ai-selection-context.png')
  await page.screenshot({ path: screenshot, type: 'png' })
  report.screenshot = screenshot
  await page.getByTitle('清除当前选段').click()
  check('主动清除会移除选段和高亮', await page.locator('.selection-empty').isVisible() && !await page.evaluate(() => CSS.highlights.has('quietshelf-ai-selection')), '')
  report.ok = report.checks.every(item => item.ok)
  fs.writeFileSync(path.join(output, 'v8-ai-selection-context-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exitCode = 1
} catch (error) {
  report.fatal = error?.stack || String(error)
  fs.writeFileSync(path.join(output, 'v8-ai-selection-context-report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = 1
} finally {
  if (app) await app.close().catch(() => {})
  fs.rmSync(testRoot, { recursive: true, force: true })
}
