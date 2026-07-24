import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const thisFile = path.resolve(import.meta.filename)
const ignoredDirectories = new Set(['.git', 'node_modules', 'dist', 'dist-electron', 'release', 'output', 'test-results', 'playwright-report'])
const textExtensions = new Set(['.cjs', '.css', '.html', '.js', '.json', '.md', '.mjs', '.ts', '.tsx', '.txt', '.yml', '.yaml'])
const patterns = [
  { name: 'private key block', value: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS access key', value: /AKIA[0-9A-Z]{16}/ },
  { name: 'GitHub personal access token', value: /(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/ },
  { name: 'GitLab personal access token', value: /glpat-[A-Za-z0-9_-]{20,}/ },
  { name: 'Slack token', value: /xox[baprs]-[A-Za-z0-9-]{20,}/ },
  { name: 'literal credential assignment', value: /(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*['"][A-Za-z0-9_+/.=-]{20,}['"]/i },
]

function sourceFiles(directory) {
  const files = []
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(target))
    else if (entry.isFile() && path.resolve(target) !== thisFile && textExtensions.has(path.extname(entry.name).toLowerCase())) files.push(target)
  }
  return files
}

const findings = []
const files = sourceFiles(root)
for (const file of files) {
  if (fs.statSync(file).size > 2 * 1024 * 1024) continue
  const content = fs.readFileSync(file, 'utf8')
  for (const pattern of patterns) {
    if (pattern.value.test(content)) findings.push({ file: path.relative(root, file).split(path.sep).join('/'), type: pattern.name })
  }
}

if (findings.length) {
  console.error(JSON.stringify({ ok: false, findings }, null, 2))
  process.exitCode = 1
} else {
  console.log(`Source secret scan: ${files.length} text files, no high-confidence credential patterns found.`)
}
