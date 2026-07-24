import { buildLibraryIndex, type BuildLibraryIndexOptions } from './indexer'

type WorkerPayload = Pick<BuildLibraryIndexOptions, 'roots' | 'structuredCatalogRoot'>

function parsePayload(): WorkerPayload {
  const encoded = process.argv.at(-1)
  if (!encoded) throw new Error('索引进程缺少启动参数。')
  const parsed: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('索引进程参数无效。')
  const value = parsed as Record<string, unknown>
  const roots = Array.isArray(value.roots)
    ? value.roots.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 32_768).slice(0, 32)
    : []
  const structuredCatalogRoot = typeof value.structuredCatalogRoot === 'string' && value.structuredCatalogRoot.length <= 32_768
    ? value.structuredCatalogRoot
    : undefined
  return { roots, structuredCatalogRoot }
}

async function main() {
  if (!process.parentPort) throw new Error('索引进程没有父进程通信端口。')
  const payload = parsePayload()
  const testHold = Number(process.env.QUIET_SHELF_E2E_INDEX_HOLD_MS || 0)
  if (Number.isFinite(testHold) && testHold > 0) await new Promise(resolve => setTimeout(resolve, Math.min(testHold, 5000)))
  const snapshot = buildLibraryIndex({
    ...payload,
    onProgress: progress => process.parentPort?.postMessage({ type: 'progress', progress }),
  })
  process.parentPort.postMessage({ type: 'result', snapshot })
}

void main()
  .then(() => setTimeout(() => process.exit(0), 0))
  .catch(reason => {
    const message = reason instanceof Error ? reason.message : String(reason)
    process.parentPort?.postMessage({ type: 'error', message: message.slice(0, 2000) })
    setTimeout(() => process.exit(1), 0)
  })
