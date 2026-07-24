import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const outputDirectory = path.join(root, 'release', pkg.version)
const output = path.join(outputDirectory, 'sbom.cdx.json')
const npmCli = process.env.npm_execpath
if (!npmCli) throw new Error('npm CLI path is unavailable; run this script through npm run sbom.')
const result = spawnSync(process.execPath, [npmCli, 'sbom', '--package-lock-only', '--sbom-format=cyclonedx', '--sbom-type=application'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
})

if (result.error || result.status !== 0) throw new Error(`SBOM generation failed: ${result.error?.message || (result.stderr || result.stdout || '').trim()}`)
const document = JSON.parse(result.stdout)
if (document.bomFormat !== 'CycloneDX' || !Array.isArray(document.components)) throw new Error('npm returned an invalid CycloneDX SBOM.')
fs.mkdirSync(outputDirectory, { recursive: true })
const temporary = `${output}.${process.pid}.tmp`
fs.writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
fs.renameSync(temporary, output)
console.log(`SBOM: ${path.relative(root, output)} (${document.components.length} components)`)
