import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { parse } from 'csv-parse/sync'
import type { BookContent, BookFormat, BookRecord, IndexIssue, LibrarySnapshot } from '../../src/types'

const SUPPORTED = new Set(['.pdf', '.txt', '.md', '.markdown', '.html', '.htm'])
const MAX_TOTAL_BOOKS = 100_000
// Keep a single reader request bounded. Text is transferred across Electron IPC and then laid out in the renderer.
const TEXT_READER_LIMIT = 2 * 1024 * 1024
const MARKUP_READER_LIMIT = 1024 * 1024

export interface IndexProgress {
  phase: 'structured-catalog' | 'files' | 'complete'
  scanned: number
  inspected: number
  rootName?: string
}

export interface BuildLibraryIndexOptions {
  roots?: string[]
  structuredCatalogRoot?: string
  onProgress?: (progress: IndexProgress) => void
}

const slug = (value: string) => crypto.createHash('sha1').update(value).digest('hex').slice(0, 14)
const cleanTitle = (value: string) => value
  .replace(/\.(pdf|txt|md|markdown|html|htm)$/i, '')
  .replace(/^(BGR|RA)-\d+[-_]?/i, '')
  .replace(/^NB-[A-Z]+-\d+[-_]?/i, '')
  .replace(/^\d{3,4}[-_]+/, '')
  .replace(/_preprocessed_\d{8}$/i, '')
  .replace(/^library_[a-z0-9_]+?_(?=[^_]+$)/i, '')
  .replace(/^\[(?:article|book|ebook|管理|论文|书籍)\]\s*/i, '')
  .replace(/^\s*[—–-]+\s*/, '')
  .replace(/\s+\.(?:pdf|txt|md|html)$/i, '')
  .replace(/[_]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

function formatOf(filePath?: string): BookFormat {
  const ext = path.extname(filePath || '').toLowerCase()
  if (ext === '.pdf') return 'PDF'
  if (ext === '.txt') return 'TXT'
  if (ext === '.md' || ext === '.markdown') return 'MARKDOWN'
  if (ext === '.html' || ext === '.htm') return 'HTML'
  return 'META'
}

function readCsv(filePath: string, issues: IndexIssue[]): Record<string, string>[] {
  if (!fs.existsSync(filePath)) return []
  try {
    return parse(fs.readFileSync(filePath, 'utf8'), { columns: true, skip_empty_lines: true, bom: true, relax_quotes: true })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    issues.push({ level: 'error', title: '登记表无法解析', detail, path: filePath })
    return []
  }
}

function safeFileStat(filePath: string, issues?: IndexIssue[]) {
  try {
    const stat = fs.statSync(filePath)
    return stat.isFile() ? stat : undefined
  } catch (error) {
    if (issues) {
      const detail = error instanceof Error ? error.message : String(error)
      issues.push({ level: 'warning', title: '文件读取时发生变化', detail: `本次索引跳过该文件：${detail}`, path: filePath })
    }
    return undefined
  }
}

function baseRecord(input: Partial<BookRecord> & Pick<BookRecord, 'id' | 'title'>): BookRecord {
  return {
    id: input.id,
    title: cleanTitle(input.title),
    altTitle: input.altTitle || '',
    author: input.author || '',
    publisher: input.publisher || '',
    isbn: input.isbn || '',
    year: input.year || '',
    category: input.category || '未分类',
    language: input.language || '未标注',
    format: input.format || 'META',
    filePath: input.filePath,
    parts: input.parts,
    fileSize: input.fileSize || 0,
    readable: Boolean(input.readable),
    arrivalStatus: input.arrivalStatus || '未标注',
    analysisStatus: input.analysisStatus || '未分析',
    knowledgeStatus: input.knowledgeStatus || '未进入知识状态',
    fileStatus: input.fileStatus || '无文件',
    sourceQuality: input.sourceQuality || '未复核',
    splitStatus: input.splitStatus || '未拆书',
    priority: input.priority || '未排序',
    sourceLabel: input.sourceLabel || '本地索引',
    sourceRecord: input.sourceRecord,
    relatedPaths: input.relatedPaths || [],
    tags: input.tags || [],
    restriction: input.restriction || '',
  }
}

function addQueueRecords(books: Map<string, BookRecord>, issues: IndexIssue[], registry: string) {
  const queuePath = path.join(registry, 'reacquisition-and-review-queue.csv')
  const rows = readCsv(queuePath, issues)
  for (const row of rows) {
    if (books.size >= MAX_TOTAL_BOOKS) break
    const filePath = row.library_path || ''
    const exists = Boolean(filePath && fs.existsSync(filePath))
    const fileStats = exists ? safeFileStat(filePath, issues) : undefined
    const format = formatOf(filePath || row.delivered_filename)
    const supported = SUPPORTED.has(path.extname(filePath || row.delivered_filename || '').toLowerCase())
    const id = row.record_id || `queue-${slug(row.requested_title + filePath)}`
    const needsReacquire = row.supplier_reacquire === 'yes' || /重找|reacquire/i.test(`${row.prominent_label} ${row.status}`)
    const sourceQuality = /pass/i.test(row.format_gate || '') ? '格式门通过，内容待复核' : '待质量复核'
    books.set(id, baseRecord({
      id,
      title: row.requested_title || cleanTitle(row.delivered_filename || id),
      format,
      filePath: fileStats && supported ? filePath : undefined,
      fileSize: fileStats?.size || Number(row.bad_or_duplicate_bytes || 0),
      fileModified: fileStats?.mtimeMs,
      readable: Boolean(fileStats && supported),
      category: row.classification || '馆藏到货',
      arrivalStatus: exists ? '已到货' : '缺失',
      analysisStatus: '未分析',
      knowledgeStatus: row.formal_knowledge === 'true' ? '正式' : '候选',
      fileStatus: fileStats ? (supported ? '可读取' : '格式未接入') : (needsReacquire ? '待重找' : '缺失'),
      sourceQuality,
      splitStatus: '未拆书',
      priority: row.priority || '未排序',
      sourceLabel: '馆藏重找与质量门队列',
      sourceRecord: queuePath,
      restriction: row.note || '',
      tags: [row.classification, row.status].filter(Boolean),
    }))
    if (!fileStats) issues.push({ level: 'warning', title: `${row.requested_title || id} 未进入阅读区`, detail: needsReacquire ? '登记为待重找，当前没有可读文件。' : '登记路径不存在或文件已变化。', path: filePath })
    else if (!supported) issues.push({ level: 'info', title: `${row.requested_title || id} 格式未接入`, detail: `${path.extname(filePath)} 不进入当前书架。`, path: filePath })
  }
}

function addLegacyCatalog(books: Map<string, BookRecord>, issues: IndexIssue[], registry: string) {
  const catalogPath = path.join(registry, 'library-catalog.json')
  if (!fs.existsSync(catalogPath)) return
  try {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8').replace(/^\uFEFF/, '')) as { records?: Array<Record<string, unknown>> }
    for (const item of catalog.records || []) {
      if (books.size >= MAX_TOTAL_BOOKS) break
      const id = String(item.catalog_id || `legacy-${slug(String(item.title || ''))}`)
      if (books.has(id)) continue
      const filePath = String(item.local_path || '')
      const exists = Boolean(filePath && fs.existsSync(filePath))
      const fileStats = exists ? safeFileStat(filePath, issues) : undefined
      const format = formatOf(filePath)
      const supported = SUPPORTED.has(path.extname(filePath).toLowerCase())
      const status = String(item.library_status || '未研读')
      const translatedTitle = String(item.chinese_title || '')
      const originalTitle = String(item.title || '')
      const primaryTitle = (translatedTitle.match(/\?/g) || []).length > Math.max(2, translatedTitle.length * .3) ? originalTitle : (translatedTitle || originalTitle)
      books.set(id, baseRecord({
        id,
        title: primaryTitle || id,
        altTitle: primaryTitle === originalTitle ? '' : originalTitle,
        category: Array.isArray(item.tags) ? String(item.tags[0] || '基础馆藏') : '基础馆藏',
        language: /[\u4e00-\u9fff]/.test(String(item.title || '')) ? '中文' : '外文',
        format,
        filePath: fileStats && supported ? filePath : undefined,
        fileSize: fileStats?.size || 0,
        fileModified: fileStats?.mtimeMs,
        readable: Boolean(fileStats && supported),
        arrivalStatus: fileStats ? '已到货' : '登记但路径缺失',
        analysisStatus: /未研读/.test(status) ? '未分析' : '已分析',
        knowledgeStatus: Number(item.cards_count || 0) > 0 ? '候选' : '参考',
        fileStatus: fileStats ? (supported ? '可读取' : '格式未接入') : '缺失',
        sourceQuality: String(item.source_status || '未复核'),
        splitStatus: Number(item.cards_count || 0) > 0 ? '已拆书' : '未拆书',
        priority: String(item.priority || '未排序').toUpperCase(),
        sourceLabel: String(item.package || '既有馆藏目录'),
        sourceRecord: catalogPath,
        restriction: String(item.note || ''),
        tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
      }))
    }
  } catch (error) {
    issues.push({ level: 'error', title: '旧馆藏目录解析失败', detail: error instanceof Error ? error.message : String(error), path: catalogPath })
  }
}

function addLegacyReacquireList(books: Map<string, BookRecord>, issues: IndexIssue[], inbox: string) {
  const filePath = path.join(inbox, 'received-but-unusable-reacquire.csv')
  const rows = readCsv(filePath, issues)
  const knownTitles = new Set([...books.values()].map(book => normalTitle(book.title)))
  let added = 0
  for (const row of rows) {
    if (books.size >= MAX_TOTAL_BOOKS) break
    if (!row.title || knownTitles.has(normalTitle(row.title))) continue
    const id = `reacquire-${slug(row.title)}`
    books.set(id, baseRecord({
      id,
      title: row.title,
      author: row.author_or_editor || '',
      category: row.domain || '待重找',
      format: 'META',
      readable: false,
      arrivalStatus: '曾到货但不可用',
      analysisStatus: '暂缓',
      knowledgeStatus: '参考',
      fileStatus: '待重找',
      sourceQuality: row.collection_reason || '不可用或仅 OCR',
      splitStatus: '未拆书',
      priority: row.priority || '未排序',
      sourceLabel: '高价值重找清单',
      sourceRecord: filePath,
      restriction: row.gap_to_fill || '',
      tags: [row.expected_output, row.suggested_action].filter(Boolean),
    }))
    knownTitles.add(normalTitle(row.title)); added++
  }
  if (added) issues.push({ level: 'warning', title: `${added} 本旧记录仍处于待重找`, detail: '它们只进入状态索引，不进入可读书架。', path: filePath })
}

function normalTitle(value: string) {
  return cleanTitle(value).normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

function addProcurementPool(books: Map<string, BookRecord>, issues: IndexIssue[], registry: string) {
  const poolPath = path.join(registry, 'procurement-research-candidate-pool.csv')
  const rows = readCsv(poolPath, issues)
  for (const row of rows) {
    if (books.size >= MAX_TOTAL_BOOKS) break
    const id = row.request_id || `candidate-${slug(row.core_title || row.original_title)}`
    if (books.has(id)) continue
    books.set(id, baseRecord({
      id,
      title: row.core_title || row.original_title || id,
      altTitle: row.original_title || '',
      author: row.author || '',
      publisher: row.publisher || '',
      isbn: row.isbn === 'supplier_to_complete' ? '' : row.isbn,
      year: row.edition_year === 'supplier_to_complete' ? '' : row.edition_year,
      category: row.domain || row.subdomain || '采购候选',
      language: row.language_region || '未标注',
      format: 'META',
      readable: false,
      arrivalStatus: row.supplier_actual_arrival_status || '未到货',
      analysisStatus: row.analysis_status === 'not_analyzed' ? '未分析' : (row.analysis_status || '未分析'),
      knowledgeStatus: '候选',
      fileStatus: '仅书目候选',
      sourceQuality: row.bibliographic_verification_status || '书目待补全',
      splitStatus: '未拆书',
      priority: row.priority || '未排序',
      sourceLabel: '采购研究候选池',
      sourceRecord: poolPath,
      restriction: row.do_not_find || '',
      tags: [row.subdomain, row.practical_category, row.demand_status].filter(Boolean),
    }))
  }
  issues.push({ level: 'info', title: `采购候选池已登记 ${rows.length} 条`, detail: '这些记录没有本地正文，只进入候选视图，不进入默认可读书架。', path: poolPath })
}

function addTextCollections(books: Map<string, BookRecord>, issues: IndexIssue[], inbox: string) {
  if (!fs.existsSync(inbox)) return
  let dirs: fs.Dirent[] = []
  try {
    dirs = fs.readdirSync(inbox, { withFileTypes: true }).filter(entry => entry.isDirectory())
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    issues.push({ level: 'warning', title: '文本目录无法读取', detail, path: inbox })
    return
  }
  for (const dir of dirs) {
    if (books.size >= MAX_TOTAL_BOOKS) break
    const dirPath = path.join(inbox, dir.name)
    let direct: fs.Dirent[] = []
    try { direct = fs.readdirSync(dirPath, { withFileTypes: true }) } catch { continue }
    const txtParts = direct
      .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.txt'))
      .map(entry => path.join(dirPath, entry.name))
      .sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'zh-CN', { numeric: true }))
    if (txtParts.length < 2) continue
    const title = cleanTitle(dir.name)
    const id = `text-group-${slug(dirPath)}`
    books.set(id, baseRecord({
      id,
      title,
      format: 'TXT',
      filePath: txtParts[0],
      parts: txtParts,
      fileSize: txtParts.reduce((sum, file) => sum + (safeFileStat(file, issues)?.size || 0), 0),
      readable: true,
      category: '预处理文本',
      language: /[\u4e00-\u9fff]/.test(title) ? '中文' : '外文',
      arrivalStatus: '已到货',
      analysisStatus: '处理状态待关联',
      knowledgeStatus: '参考',
      fileStatus: `可读取 · ${txtParts.length} 个分段`,
      sourceQuality: '预处理文本，需回看原书',
      splitStatus: '已拆分文本',
      priority: '未排序',
      sourceLabel: '本地预处理目录',
      sourceRecord: dirPath,
      restriction: '这是预处理文本集合，引用事实时应回查原书或质量报告。',
      tags: ['TXT', '预处理'],
    }))
  }
  if (!dirs.length) issues.push({ level: 'warning', title: '未发现文本集合', detail: '结构化资料库的文本目录为空或不可访问。', path: inbox })
}

function addGenericRoot(root: string, books: Map<string, BookRecord>, issues: IndexIssue[], onProgress?: (progress: IndexProgress) => void) {
  if (!fs.existsSync(root)) {
    issues.push({ level: 'error', title: '自定义馆藏目录不存在', detail: '该目录暂时不可访问，已保留配置。', path: root })
    return
  }
  const knownPaths = new Set([...books.values()].flatMap(book => [book.filePath, ...(book.parts || [])]).filter(Boolean).map(item => path.resolve(item as string).toLocaleLowerCase()))
  const stack = [root]
  const visitedDirectories = new Set<string>()
  const unsupported = new Map<string, number>()
  let scanned = 0
  let inspected = 0
  const entryLimit = 50000
  while (stack.length && scanned < 20000 && inspected < entryLimit && books.size < MAX_TOTAL_BOOKS) {
    const current = stack.pop()!
    let canonical: string
    try { canonical = fs.realpathSync.native(current).toLocaleLowerCase() }
    catch (error) { issues.push({ level: 'warning', title: '目录无法读取', detail: error instanceof Error ? error.message : String(error), path: current }); continue }
    if (visitedDirectories.has(canonical)) continue
    visitedDirectories.add(canonical)
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(current, { withFileTypes: true }) }
    catch (error) { issues.push({ level: 'warning', title: '目录无法读取', detail: error instanceof Error ? error.message : String(error), path: current }); continue }
    for (const entry of entries) {
      inspected++
      if (inspected % 250 === 0) onProgress?.({ phase: 'files', scanned, inspected, rootName: path.basename(root) || '书库' })
      if (inspected > entryLimit) break
      if (entry.name.startsWith('.') || ['node_modules', '__pycache__', 'rendered_pages'].includes(entry.name)) continue
      const target = path.join(current, entry.name)
      if (entry.isDirectory()) { stack.push(target); continue }
      if (!entry.isFile()) continue
      scanned++
      const ext = path.extname(entry.name).toLowerCase()
      if (!SUPPORTED.has(ext)) { if (ext) unsupported.set(ext, (unsupported.get(ext) || 0) + 1); continue }
      const resolved = path.resolve(target).toLocaleLowerCase()
      if (knownPaths.has(resolved)) continue
      const relative = path.relative(root, current)
      const category = relative && relative !== '.' ? relative.split(path.sep)[0] : path.basename(root)
      const title = cleanTitle(entry.name)
      const id = `local-${slug(resolved)}`
      const fileStats = safeFileStat(target, issues)
      if (!fileStats) continue
      books.set(id, baseRecord({
        id,
        title,
        format: formatOf(target),
        filePath: target,
        fileSize: fileStats.size,
        fileModified: fileStats.mtimeMs,
        readable: true,
        category,
        language: /[\u4e00-\u9fff]/.test(title) ? '中文' : '未标注',
        arrivalStatus: '本地存在',
        analysisStatus: '未分析',
        knowledgeStatus: '个人馆藏',
        fileStatus: '可读取',
        sourceQuality: '用户本地文件，未复核',
        splitStatus: '未拆书',
        priority: '未排序',
        sourceLabel: `自定义馆藏 · ${path.basename(root)}`,
        sourceRecord: root,
        tags: [category, formatOf(target)],
      }))
      knownPaths.add(resolved)
    }
  }
  if (scanned >= 20000) issues.push({ level: 'warning', title: '单目录扫描达到 20,000 文件上限', detail: '为避免误扫超大目录，本轮已停止继续深入。可把馆藏拆成更精确的子目录。', path: root })
  else if (inspected >= entryLimit) issues.push({ level: 'warning', title: '单目录扫描达到 50,000 项上限', detail: '为避免遍历过深或过大的目录树，本轮已停止继续深入。请把馆藏拆成更精确的子目录。', path: root })
  if (unsupported.size) issues.push({ level: 'info', title: '自定义目录中有未接入格式', detail: [...unsupported.entries()].sort((a,b) => b[1] - a[1]).slice(0, 12).map(([ext, count]) => `${ext} × ${count}`).join('，'), path: root })
  onProgress?.({ phase: 'files', scanned, inspected, rootName: path.basename(root) || '书库' })
}

export function buildLibraryIndex(options: BuildLibraryIndexOptions = {}): LibrarySnapshot {
  const books = new Map<string, BookRecord>()
  const issues: IndexIssue[] = []
  const structuredRoot = options.structuredCatalogRoot ? path.resolve(options.structuredCatalogRoot) : undefined
  const structuredAvailable = Boolean(structuredRoot && fs.existsSync(structuredRoot))
  if (structuredRoot && structuredAvailable) {
    const registry = path.join(structuredRoot, '01_MATERIAL_REGISTRY')
    const inbox = path.join(structuredRoot, '00_INBOX_MATERIALS')
    options.onProgress?.({ phase: 'structured-catalog', scanned: 0, inspected: 0, rootName: path.basename(structuredRoot) || '结构化资料库' })
    addQueueRecords(books, issues, registry)
    addLegacyCatalog(books, issues, registry)
    addLegacyReacquireList(books, issues, inbox)
    addTextCollections(books, issues, inbox)
    addProcurementPool(books, issues, registry)
  } else if (structuredRoot) {
    issues.push({ level: 'warning', title: '结构化资料库暂不可用', detail: '已保留配置；目录重新可用后可再次扫描。', path: structuredRoot })
  }
  const structuredKey = structuredRoot?.toLocaleLowerCase()
  const uniqueRoots = [...new Set((options.roots || []).map(root => path.resolve(root)))]
    .filter(root => root.toLocaleLowerCase() !== structuredKey)
    .slice(0, 32)
  for (const root of uniqueRoots) {
    if (books.size >= MAX_TOTAL_BOOKS) break
    addGenericRoot(root, books, issues, options.onProgress)
  }
  if (books.size >= MAX_TOTAL_BOOKS) issues.push({ level: 'warning', title: '书库索引达到 100,000 本上限', detail: '为控制内存占用，本轮已停止继续加入记录。请缩小所选目录范围。' })
  if (!structuredAvailable && !uniqueRoots.length) issues.push({ level: 'warning', title: '尚未添加馆藏目录', detail: '前往设置添加包含 PDF、TXT、Markdown 或 HTML 的本地文件夹。' })
  const list = [...books.values()].sort((a, b) => Number(b.readable) - Number(a.readable) || a.title.localeCompare(b.title, 'zh-CN'))
  const stats = {
    total: list.length,
    readable: list.filter(book => book.readable).length,
    analyzed: list.filter(book => /已分析|已研读|完成/.test(book.analysisStatus)).length,
    unanalyzed: list.filter(book => /未分析|未研读/.test(book.analysisStatus)).length,
    candidate: list.filter(book => book.knowledgeStatus === '候选').length,
    reference: list.filter(book => book.knowledgeStatus === '参考').length,
    deferred: list.filter(book => /暂缓|hold/i.test(`${book.analysisStatus} ${book.fileStatus}`)).length,
    missing: list.filter(book => /缺失/.test(book.fileStatus)).length,
    reacquire: list.filter(book => /重找/.test(book.fileStatus)).length,
  }
  options.onProgress?.({ phase: 'complete', scanned: list.filter(book => book.readable).length, inspected: list.length })
  return {
    schemaVersion: 5,
    books: list,
    stats,
    issues,
    indexedAt: new Date().toISOString(),
    structuredCatalogRoot: structuredRoot,
    roots: [...(structuredRoot ? [structuredRoot] : []), ...uniqueRoots],
  }
}

function decodeText(buffer: Buffer) {
  const utf8 = buffer.toString('utf8')
  const bad = (utf8.match(/�/g) || []).length
  if (bad <= Math.max(2, utf8.length * 0.001)) return utf8
  try { return new TextDecoder('gb18030').decode(buffer) } catch { return utf8 }
}

async function readFilePrefix(filePath: string, bytes: number) {
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const buffer = Buffer.allocUnsafe(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

export async function readBookContent(book: BookRecord): Promise<BookContent> {
  if (!book.readable || !book.filePath || book.format === 'PDF' || book.format === 'META') throw new Error('这本书没有可由文本阅读器打开的正文。')
  const files = book.parts?.length ? book.parts : [book.filePath]
  const limit = book.format === 'TXT' ? TEXT_READER_LIMIT : MARKUP_READER_LIMIT
  let used = 0
  let truncated = false
  const chunks: string[] = []
  for (const file of files) {
    try {
      const size = fs.statSync(file).size
      const remain = limit - used
      if (remain <= 0) { truncated = true; break }
      const bytesToRead = Math.min(remain, size)
      if (!bytesToRead) continue
      const data = await readFilePrefix(file, bytesToRead)
      chunks.push(decodeText(data))
      used += data.length
      if (data.length < size) {
        truncated = true
        break
      }
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : String(reason)
      throw new Error(`无法读取正文文件“${path.basename(file)}”：${detail}`)
    }
  }
  const content = chunks.join('\n\n')
  const outline: BookContent['outline'] = []
  // The input is already bounded above; this keeps outline work separate from the DOM rendering path.
  const blocks = content.split(/\n{2,}/)
  for (let i = 0; i < blocks.length && outline.length < 160; i++) {
    const line = blocks[i].split(/\r?\n/, 1)[0]
    const md = line.match(/^(#{1,4})\s+(.{2,100})$/)
    const numbered = line.match(/^\s*(第[一二三四五六七八九十百零0-9]+[章节部篇]|\d{1,3}[.、])\s*(.{2,80})$/)
    if (md) outline.push({ id: `line-${i}`, title: md[2].trim(), level: md[1].length })
    else if (numbered) outline.push({ id: `line-${i}`, title: `${numbered[1]} ${numbered[2]}`.trim(), level: 2 })
  }
  return { kind: book.format === 'MARKDOWN' ? 'markdown' : book.format === 'HTML' ? 'html' : 'text', content, outline, truncated }
}
