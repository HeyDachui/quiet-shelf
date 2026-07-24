import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const source = process.env.QUIET_SHELF_INDEX || path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'quiet-shelf', 'library-index.json')
const root = path.resolve(import.meta.dirname, '..')
const targetDir = path.join(root, 'sample-data')
const target = path.join(targetDir, 'library-index.sample.json')
const index = JSON.parse(fs.readFileSync(source, 'utf8'))
const readable = index.books.filter(book => book.readable).slice(0, 80)
const analyzed = index.books.filter(book => /已分析|已研读|完成/.test(book.analysisStatus)).slice(0, 20)
const unavailable = index.books.filter(book => /缺失|重找/.test(book.fileStatus)).slice(0, 20)
const candidate = index.books.filter(book => !book.readable && book.knowledgeStatus === '候选').slice(0, 30)
const records = [...new Map([...readable, ...analyzed, ...unavailable, ...candidate].map(book => [book.id, book])).values()]
fs.mkdirSync(targetDir, { recursive: true })
fs.writeFileSync(target, JSON.stringify({
  generatedAt: new Date().toISOString(),
  sourceScope: 'local library index sample; original files remain read-only',
  fullIndexStats: index.stats,
  roots: index.roots,
  recordCount: records.length,
  records,
}, null, 2), 'utf8')
console.log(target)
