import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export interface PdfFileGrant {
  token: string
  sourcePath: string
  realPath: string
  expiresAt: number
  dev: number
  ino: number
  size: number
  mtimeMs: number
}

function comparable(value: string) {
  return process.platform === 'win32' ? value.toLocaleLowerCase() : value
}

export function isPathInsideRoot(target: string, root: string) {
  const relation = path.relative(comparable(root), comparable(target))
  return relation === '' || (!relation.startsWith('..') && !path.isAbsolute(relation))
}

export function createPdfFileGrant(sourcePath: string, allowedRoots: string[], now = Date.now(), ttlMs = 2 * 60 * 60 * 1000): PdfFileGrant {
  if (path.extname(sourcePath).toLowerCase() !== '.pdf') throw new Error('原始文件流只对 PDF 阅读器开放。')
  const linkInfo = fs.lstatSync(sourcePath)
  if (linkInfo.isSymbolicLink() || !linkInfo.isFile()) throw new Error('PDF 文件类型不受信任。')
  const realPath = fs.realpathSync.native(sourcePath)
  const realRoots = allowedRoots.flatMap(root => {
    try { return [fs.realpathSync.native(root)] }
    catch { return [] }
  })
  if (!realRoots.some(root => isPathInsideRoot(realPath, root))) throw new Error('PDF 不在已授权书库中。')
  const stat = fs.statSync(realPath)
  return {
    token: randomBytes(32).toString('base64url'),
    sourcePath,
    realPath,
    expiresAt: now + ttlMs,
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  }
}

export function verifyPdfFileGrant(grant: PdfFileGrant, now = Date.now()) {
  if (now > grant.expiresAt) throw new Error('PDF 读取授权已过期。')
  const linkInfo = fs.lstatSync(grant.sourcePath)
  if (linkInfo.isSymbolicLink() || !linkInfo.isFile()) throw new Error('PDF 文件已被替换。')
  const realPath = fs.realpathSync.native(grant.sourcePath)
  if (comparable(realPath) !== comparable(grant.realPath)) throw new Error('PDF 文件路径已变化。')
  const stat = fs.statSync(realPath)
  if (stat.dev !== grant.dev || stat.ino !== grant.ino || stat.size !== grant.size || stat.mtimeMs !== grant.mtimeMs) {
    throw new Error('PDF 文件在授权后发生变化。')
  }
  return realPath
}

export function pdfGrantUrl(token: string) {
  if (!/^[A-Za-z0-9_-]{40,}$/.test(token)) throw new Error('PDF 读取令牌无效。')
  return `qread://book/${token}`
}
