import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const releaseRoot = path.join(root, 'release', pkg.version)
const output = path.join(releaseRoot, 'release-manifest.json')

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex').toUpperCase()
}

function listFiles(directory) {
  const result = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...listFiles(target))
    else if (entry.isFile() && path.resolve(target) !== path.resolve(output)) result.push(target)
  }
  return result
}

if (!fs.existsSync(releaseRoot)) throw new Error(`Release directory does not exist: ${releaseRoot}`)
const files = []
for (const filePath of listFiles(releaseRoot).sort()) {
  const stat = fs.statSync(filePath)
  files.push({
    path: path.relative(releaseRoot, filePath).split(path.sep).join('/'),
    bytes: stat.size,
    sha256: await hashFile(filePath),
  })
}
const manifest = {
  schemaVersion: 1,
  product: pkg.name,
  version: pkg.version,
  generatedAt: new Date().toISOString(),
  sourceRevision: process.env.GITHUB_SHA || null,
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  files,
}
const temporary = `${output}.${process.pid}.tmp`
fs.writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
fs.renameSync(temporary, output)
console.log(`Release manifest: ${path.relative(root, output)} (${files.length} files)`)
