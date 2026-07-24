import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const executablePath = process.env.QUIET_SHELF_EXE || path.join(root, 'release', packageVersion, 'win-unpacked', '栖读.exe')
const outputRoot = path.join(root, 'output')
fs.mkdirSync(outputRoot, { recursive: true })
const qaUserData = fs.mkdtempSync(path.join(outputRoot, 'packaged-smoke-'))
const resultFile = path.join(qaUserData, 'packaged-smoke-result.json')
const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
if (!fs.existsSync(executablePath)) throw new Error(`Missing packaged executable: ${executablePath}`)

const child = spawn(executablePath, [`--user-data-dir=${qaUserData}`, '--disable-gpu'], {
  env: { ...cleanEnv, QUIET_SHELF_E2E: '1', QUIET_SHELF_PACKAGED_SMOKE: '1' },
  stdio: 'ignore',
})

const result = await new Promise((resolve, reject) => {
  const deadline = Date.now() + 90_000
  let settled = false
  const finish = (error, value) => {
    if (settled) return
    settled = true
    clearInterval(timer)
    if (error) reject(error)
    else resolve(value)
  }
  child.once('error', error => finish(error))
  const timer = setInterval(() => {
    if (fs.existsSync(resultFile)) {
      try {
        finish(undefined, JSON.parse(fs.readFileSync(resultFile, 'utf8')))
      } catch (error) {
        finish(error)
      }
      return
    }
    if (Date.now() >= deadline) finish(new Error(`Packaged smoke test timed out. Evidence directory: ${qaUserData}`))
    else if (child.exitCode !== null) finish(new Error(`Packaged app exited before writing its result (${child.exitCode}). Evidence directory: ${qaUserData}`))
  }, 200)
})

if (child.exitCode === null) child.kill()
if (!result || typeof result !== 'object' || result.ok !== true) throw new Error(`Packaged self-test failed: ${JSON.stringify(result)}`)
const renderer = result.renderer || {}
const preferences = result.webPreferences || {}
const utilityProcess = result.utilityProcess || {}
const library = result.library || {}
const failures = []
if (result.appIsPackaged !== true) failures.push('appIsPackaged')
if (typeof renderer.title !== 'string' || !renderer.title.startsWith('栖读')) failures.push('title')
if (typeof renderer.url !== 'string' || !renderer.url.startsWith('app://quietshelf/')) failures.push('app protocol')
if (renderer.hasNodeRequire !== false) failures.push('renderer Node isolation')
if (!/^default-src '(?:none|self)'/.test(String(renderer.contentSecurityPolicy || ''))) failures.push('CSP')
if (preferences.sandbox !== true || preferences.contextIsolation !== true || preferences.nodeIntegration !== false) failures.push('webPreferences')
if (result.window?.visible !== true || result.window?.minimized !== false) failures.push('window visibility')
if (library.schemaVersion !== 5 || !Number.isInteger(library.books)) failures.push('library index')
if (!(utilityProcess.runsStarted >= 1) || !(utilityProcess.runsCompleted >= 1)) failures.push('utility process indexer')
if (failures.length) throw new Error(`Packaged self-test assertions failed: ${failures.join(', ')}. Evidence directory: ${qaUserData}`)

console.log(JSON.stringify({ executablePath, evidenceDirectory: qaUserData, resultFile, ...result }))
