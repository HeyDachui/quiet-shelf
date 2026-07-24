import path from 'node:path'
import type { AiConfig, BookRecord, LibrarySnapshot, LibraryView } from '../../src/types'

export type AiProvider = AiConfig['provider']

export interface StoredAiConfig {
  enabled: boolean
  provider: AiProvider
  endpoint: string
  model: string
  encryptedKey?: string
  keyProvider?: AiProvider
  keyOrigin?: string
  approvedProvider?: AiProvider
  approvedOrigin?: string
}

export interface AiConfigUpdate {
  enabled: boolean
  provider: AiProvider
  endpoint: string
  model: string
  clearApiKey?: boolean
}

const OFFICIAL_AI_ORIGINS: Record<AiProvider, ReadonlySet<string>> = {
  openai: new Set([
    'https://api.openai.com',
    'https://api.deepseek.com',
    'https://dashscope.aliyuncs.com',
    'https://open.bigmodel.cn',
    'https://api.moonshot.cn',
  ]),
  anthropic: new Set(['https://api.anthropic.com']),
  gemini: new Set(['https://generativelanguage.googleapis.com']),
}

function isLoopbackHost(hostname: string) {
  const normalized = hostname.toLowerCase()
  return normalized === 'localhost'
    || normalized === '::1'
    || normalized === '[::1]'
    || /^127(?:\.\d{1,3}){3}$/.test(normalized)
}

export function parseAiEndpoint(endpoint: string): URL {
  if (endpoint.length > 2048) throw new Error('AI 接口地址过长。')
  let parsed: URL
  try { parsed = new URL(endpoint) }
  catch { throw new Error('AI 接口地址无效，请在设置中检查。') }
  if (parsed.username || parsed.password) throw new Error('AI 接口地址不能包含用户名或密码。')
  if (parsed.hash) throw new Error('AI 接口地址不能包含片段标识。')
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) {
    throw new Error('AI 地址必须使用 HTTPS，或指向本机服务。')
  }
  return parsed
}

export function endpointOrigin(endpoint: string) {
  try { return parseAiEndpoint(endpoint).origin }
  catch { return undefined }
}

export function isOfficialAiOrigin(provider: AiProvider, origin: string) {
  if (origin.startsWith('http://127.') || origin.startsWith('http://localhost') || origin.startsWith('http://[::1]')) return true
  return OFFICIAL_AI_ORIGINS[provider].has(origin)
}

function bindingMatches(provider: AiProvider, origin: string | undefined, boundProvider?: AiProvider, boundOrigin?: string) {
  return Boolean(origin && boundProvider === provider && boundOrigin === origin)
}

export function updateStoredAiConfig(current: StoredAiConfig, update: AiConfigUpdate, newEncryptedKey?: string): StoredAiConfig {
  const endpoint = update.endpoint.trim()
  const model = update.model.trim()
  const origin = endpointOrigin(endpoint)
  const keyStillBound = bindingMatches(update.provider, origin, current.keyProvider, current.keyOrigin)
  const approvalStillBound = bindingMatches(update.provider, origin, current.approvedProvider, current.approvedOrigin)
  const approved = Boolean(origin && (isOfficialAiOrigin(update.provider, origin) || approvalStillBound))

  const next: StoredAiConfig = {
    enabled: update.enabled,
    provider: update.provider,
    endpoint,
    model,
    encryptedKey: keyStillBound ? current.encryptedKey : undefined,
    keyProvider: keyStillBound ? current.keyProvider : undefined,
    keyOrigin: keyStillBound ? current.keyOrigin : undefined,
    approvedProvider: approvalStillBound ? current.approvedProvider : undefined,
    approvedOrigin: approvalStillBound ? current.approvedOrigin : undefined,
  }

  if (update.clearApiKey) {
    next.encryptedKey = undefined
    next.keyProvider = undefined
    next.keyOrigin = undefined
  }
  if (newEncryptedKey) {
    if (!origin) throw new Error('请先填写有效的 AI 接口地址。')
    if (!approved) throw new Error('请先确认自定义接口将接收密钥和选段。')
    next.encryptedKey = newEncryptedKey
    next.keyProvider = update.provider
    next.keyOrigin = origin
  }
  return next
}

export function approveStoredAiOrigin(current: StoredAiConfig): StoredAiConfig {
  const origin = parseAiEndpoint(current.endpoint).origin
  return { ...current, approvedProvider: current.provider, approvedOrigin: origin }
}

export function publicAiConfig(stored: StoredAiConfig): AiConfig {
  const origin = endpointOrigin(stored.endpoint)
  const hasKey = Boolean(stored.encryptedKey && bindingMatches(stored.provider, origin, stored.keyProvider, stored.keyOrigin))
  const endpointApproved = Boolean(origin && (isOfficialAiOrigin(stored.provider, origin) || bindingMatches(stored.provider, origin, stored.approvedProvider, stored.approvedOrigin)))
  return {
    enabled: stored.enabled,
    provider: stored.provider,
    endpoint: stored.endpoint,
    model: stored.model,
    hasKey,
    endpointApproved,
    keyOrigin: hasKey ? stored.keyOrigin : undefined,
  }
}

export function validateAiRequestConfig(stored: StoredAiConfig) {
  if (!stored.enabled || !stored.endpoint || !stored.model) throw new Error('AI 助读尚未启用或配置不完整。')
  const endpoint = parseAiEndpoint(stored.endpoint)
  const origin = endpoint.origin
  if (!isOfficialAiOrigin(stored.provider, origin) && !bindingMatches(stored.provider, origin, stored.approvedProvider, stored.approvedOrigin)) {
    throw new Error('自定义 AI 接口尚未确认，请先在设置中核对接收方。')
  }
  if (stored.encryptedKey && !bindingMatches(stored.provider, origin, stored.keyProvider, stored.keyOrigin)) {
    throw new Error('服务商或接口地址已变化，请重新输入 API 密钥。')
  }
  return endpoint
}

export async function readResponseTextLimited(response: Response, signal: AbortSignal, maxBytes: number) {
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error(`AI 响应超过 ${maxBytes} 字节上限。`)
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let total = 0
  let result = ''
  try {
    while (true) {
      if (signal.aborted) throw new Error('AI 响应读取已超时。')
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel('response limit exceeded').catch(() => {})
        throw new Error(`AI 响应超过 ${maxBytes} 字节上限。`)
      }
      result += decoder.decode(value, { stream: true })
    }
    result += decoder.decode()
    return result
  } finally {
    reader.releaseLock()
  }
}

export async function fetchTextWithPolicy(
  endpoint: URL,
  init: Omit<RequestInit, 'redirect' | 'signal'>,
  options: { timeoutMs?: number; maxBytes?: number; fetchImpl?: typeof fetch } = {},
) {
  const timeoutMs = options.timeoutMs ?? 90_000
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024
  const fetchImpl = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(endpoint, { ...init, redirect: 'error', signal: controller.signal })
    const text = await readResponseTextLimited(response, controller.signal, maxBytes)
    return { response, text }
  } catch (reason) {
    if (controller.signal.aborted) throw new Error(`AI 服务等待超过 ${Math.ceil(timeoutMs / 1000)} 秒，已停止本次请求。`)
    throw reason
  } finally {
    clearTimeout(timer)
  }
}

export function isTrustedRendererUrl(urlValue: string, devServerUrl?: string) {
  try {
    const url = new URL(urlValue)
    if (devServerUrl) return url.origin === new URL(devServerUrl).origin
    return url.protocol === 'app:' && url.hostname === 'quietshelf'
  } catch {
    return false
  }
}

export function isTrustedIpcInvocation(input: { senderMatchesWindow: boolean; isMainFrame: boolean; frameUrl: string; devServerUrl?: string }) {
  return input.senderMatchesWindow && input.isMainFrame && isTrustedRendererUrl(input.frameUrl, input.devServerUrl)
}

export function resolveAppAsset(root: string, requestUrl: string) {
  const url = new URL(requestUrl)
  if (url.protocol !== 'app:' || url.hostname !== 'quietshelf') return undefined
  let pathname: string
  try { pathname = decodeURIComponent(url.pathname) }
  catch { return undefined }
  if (pathname.includes('\0')) return undefined
  const relative = pathname.replace(/^[/\\]+/, '') || 'index.html'
  const target = path.resolve(root, relative)
  const relation = path.relative(root, target)
  if (!relation || relation.startsWith('..') || path.isAbsolute(relation)) return undefined
  return target
}

export function redactDiagnosticText(value: unknown) {
  const text = value instanceof Error ? `${value.message}\n${value.stack || ''}` : typeof value === 'string' ? value : JSON.stringify(value)
  return text
    .replace(/https?:\/\/[^\s"']+/gi, match => {
      try { const url = new URL(match); return `${url.origin}${url.pathname}` }
      catch { return '<url>' }
    })
    .replace(/\b[A-Za-z]:\\[^\r\n"']+/g, '<local-path>')
    .slice(0, 4000)
}

function publicBook(book: BookRecord) {
  const { filePath, parts, sourceRecord, relatedPaths, ...safe } = book
  void filePath; void parts; void sourceRecord; void relatedPaths
  return safe
}

export function libraryRootId(root: string) {
  let hash = 2166136261
  for (const character of root.toLocaleLowerCase()) {
    hash ^= character.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return `root-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export function toLibraryView(snapshot: LibrarySnapshot): LibraryView {
  const structuredRoot = snapshot.structuredCatalogRoot ? path.resolve(snapshot.structuredCatalogRoot).toLocaleLowerCase() : undefined
  return {
    schemaVersion: snapshot.schemaVersion,
    books: snapshot.books.map(publicBook),
    stats: snapshot.stats,
    issues: snapshot.issues.map(issue => ({ level: issue.level, title: issue.title, detail: redactDiagnosticText(issue.detail) })),
    indexedAt: snapshot.indexedAt,
    roots: snapshot.roots.map(root => ({
      id: libraryRootId(root),
      name: path.basename(root) || '书库',
      kind: path.resolve(root).toLocaleLowerCase() === structuredRoot ? 'structured' : 'custom',
    })),
  }
}
