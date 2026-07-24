import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
const executablePath = process.env.QUIET_SHELF_EXE || path.join(root, 'release', packageVersion, 'win-unpacked', '栖读.exe')
const outputRoot = path.join(root, 'output')
fs.mkdirSync(outputRoot, { recursive: true })
const userData = fs.mkdtempSync(path.join(outputRoot, 'single-instance-'))
const readyFile = path.join(userData, 'single-instance-ready.json')
const resultFile = path.join(userData, 'single-instance-result.json')
const args = [`--user-data-dir=${userData}`, '--disable-gpu']
const { ELECTRON_RUN_AS_NODE: _ignored, ...cleanEnv } = process.env
const env = { ...cleanEnv, QUIET_SHELF_PACKAGED_SINGLE_INSTANCE_SMOKE: '1' }
if (!fs.existsSync(executablePath)) throw new Error(`Missing packaged executable: ${executablePath}`)

const waitForFile = (file, timeout) => new Promise((resolve, reject) => {
  const deadline = Date.now() + timeout
  const timer = setInterval(() => {
    if (fs.existsSync(file)) {
      clearInterval(timer)
      try { resolve(JSON.parse(fs.readFileSync(file, 'utf8'))) }
      catch (error) { reject(error) }
    } else if (Date.now() >= deadline) {
      clearInterval(timer)
      reject(new Error(`Timed out waiting for ${file}`))
    }
  }, 150)
})

const first = spawn(executablePath, args, { env, stdio: 'ignore' })
let second
try {
  const ready = await waitForFile(readyFile, 60_000)
  if (ready.ready !== true || ready.minimized !== true) throw new Error(`Primary instance was not ready and minimized: ${JSON.stringify(ready)}`)
  second = spawn(executablePath, args, { env, stdio: 'ignore' })
  const result = await waitForFile(resultFile, 15_000)
  if (result.ok !== true || result.window?.count !== 1 || result.window?.visible !== true || result.window?.minimized !== false) {
    throw new Error(`Single-instance assertions failed: ${JSON.stringify(result)}`)
  }
  console.log(JSON.stringify({ executablePath, evidenceDirectory: userData, ...result }))
} finally {
  if (second?.exitCode === null) second.kill()
  if (first.exitCode === null) first.kill()
}
