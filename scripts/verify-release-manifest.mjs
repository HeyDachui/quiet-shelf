import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const releaseRoot = path.join(root, 'release', pkg.version)
const manifestFile = path.join(releaseRoot, 'release-manifest.json')
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
if (manifest.schemaVersion !== 1 || manifest.version !== pkg.version || !Array.isArray(manifest.files)) throw new Error('Release manifest metadata is invalid.')

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex').toUpperCase()
}

for (const entry of manifest.files) {
  if (!entry || typeof entry.path !== 'string' || !Number.isSafeInteger(entry.bytes) || !/^[A-F0-9]{64}$/.test(entry.sha256)) throw new Error('Release manifest entry is invalid.')
  const target = path.resolve(releaseRoot, entry.path)
  const relative = path.relative(releaseRoot, target)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Release manifest path escapes the release directory: ${entry.path}`)
  const stat = fs.statSync(target)
  if (!stat.isFile() || stat.size !== entry.bytes) throw new Error(`Release file size mismatch: ${entry.path}`)
  const actual = await hashFile(target)
  if (actual !== entry.sha256) throw new Error(`Release file hash mismatch: ${entry.path}`)
}

console.log(`Release manifest verified: ${manifest.files.length} files.`)
