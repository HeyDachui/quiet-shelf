import { afterEach, describe, expect, it } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { LibrarySnapshot } from '../src/types'
import {
  approveStoredAiOrigin,
  fetchTextWithPolicy,
  isTrustedIpcInvocation,
  isTrustedRendererUrl,
  publicAiConfig,
  resolveAppAsset,
  toLibraryView,
  updateStoredAiConfig,
  validateAiRequestConfig,
  type StoredAiConfig,
} from '../electron/main/security'

const baseConfig: StoredAiConfig = {
  enabled: true,
  provider: 'openai',
  endpoint: 'https://api.openai.com/v1/chat/completions',
  model: 'example-model',
  encryptedKey: 'ciphertext',
  keyProvider: 'openai',
  keyOrigin: 'https://api.openai.com',
}

const servers: http.Server[] = []

afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))))
})

async function listen(handler: http.RequestListener) {
  const server = http.createServer(handler)
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return new URL(`http://127.0.0.1:${port}`)
}

describe('AI trust binding', () => {
  it('invalidates a saved key when the provider changes', () => {
    const changed = updateStoredAiConfig(baseConfig, {
      enabled: true,
      provider: 'anthropic',
      endpoint: 'https://api.anthropic.com/v1/messages',
      model: 'claude-example',
    })
    expect(changed.encryptedKey).toBeUndefined()
    expect(publicAiConfig(changed).hasKey).toBe(false)
  })

  it('preserves a key only when provider and Origin remain identical', () => {
    const changed = updateStoredAiConfig(baseConfig, {
      enabled: true,
      provider: 'openai',
      endpoint: 'https://api.openai.com/v2/another-path',
      model: 'example-model',
    })
    expect(changed.encryptedKey).toBe('ciphertext')
    expect(publicAiConfig(changed).hasKey).toBe(true)
  })

  it('invalidates a key when only the endpoint Origin changes', () => {
    const changed = updateStoredAiConfig(baseConfig, {
      enabled: true,
      provider: 'openai',
      endpoint: 'https://attacker.invalid/v1/chat/completions',
      model: 'example-model',
    })
    expect(changed.encryptedKey).toBeUndefined()
    expect(publicAiConfig(changed).endpointApproved).toBe(false)
  })

  it('requires explicit custom-Origin approval before binding a new key', () => {
    const custom = updateStoredAiConfig(baseConfig, {
      enabled: true,
      provider: 'openai',
      endpoint: 'https://custom.example/v1/chat/completions',
      model: 'example-model',
    })
    expect(() => updateStoredAiConfig(custom, {
      enabled: true,
      provider: 'openai',
      endpoint: custom.endpoint,
      model: custom.model,
    }, 'new-ciphertext')).toThrow(/确认自定义接口/)
    const approved = approveStoredAiOrigin(custom)
    const bound = updateStoredAiConfig(approved, {
      enabled: true,
      provider: 'openai',
      endpoint: approved.endpoint,
      model: approved.model,
    }, 'new-ciphertext')
    expect(publicAiConfig(bound)).toMatchObject({ hasKey: true, endpointApproved: true })
    expect(validateAiRequestConfig(bound).origin).toBe('https://custom.example')
  })

  it('does not silently adopt a legacy unbound encrypted key', () => {
    const legacy = { ...baseConfig, keyProvider: undefined, keyOrigin: undefined }
    expect(publicAiConfig(legacy).hasKey).toBe(false)
    expect(() => validateAiRequestConfig(legacy)).toThrow(/重新输入 API 密钥/)
  })

  it('removes the encrypted key on explicit deletion', () => {
    const cleared = updateStoredAiConfig(baseConfig, {
      enabled: true,
      provider: 'openai',
      endpoint: baseConfig.endpoint,
      model: baseConfig.model,
      clearApiKey: true,
    })
    expect(cleared.encryptedKey).toBeUndefined()
    expect(JSON.stringify(cleared)).not.toContain('encryptedKey')
    expect(publicAiConfig(cleared).hasKey).toBe(false)
  })
})

describe('AI network policy', () => {
  it('does not forward a POST body across a 307 redirect', async () => {
    let redirectTargetHit = false
    const target = await listen((_request, response) => { redirectTargetHit = true; response.end('unexpected') })
    const redirector = await listen((_request, response) => {
      response.writeHead(307, { Location: target.toString() })
      response.end()
    })
    await expect(fetchTextWithPolicy(redirector, { method: 'POST', headers: { 'x-api-key': 'test-only' }, body: '{"private":"selection"}' }, { timeoutMs: 1000 })).rejects.toThrow()
    expect(redirectTargetHit).toBe(false)
  })

  it('keeps the timeout active while the response body is streaming', async () => {
    const endpoint = await listen((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.flushHeaders()
      setTimeout(() => response.end('{"ok":true}'), 120)
    })
    await expect(fetchTextWithPolicy(endpoint, { method: 'POST', body: '{}' }, { timeoutMs: 30 })).rejects.toThrow(/超过 1 秒/)
  })

  it('rejects a response that exceeds the byte limit', async () => {
    const fakeFetch = async () => new Response(new Uint8Array(64), { headers: { 'Content-Length': '64' } })
    await expect(fetchTextWithPolicy(new URL('https://example.test'), {}, { maxBytes: 32, fetchImpl: fakeFetch as typeof fetch })).rejects.toThrow(/32 字节上限/)
  })
})

describe('renderer and data boundaries', () => {
  it('accepts only the app main origin in production', () => {
    expect(isTrustedRendererUrl('app://quietshelf/index.html')).toBe(true)
    expect(isTrustedRendererUrl('app://attacker/index.html')).toBe(false)
    expect(isTrustedRendererUrl('file:///C:/app/index.html')).toBe(false)
    expect(isTrustedRendererUrl('https://example.test')).toBe(false)
  })

  it('rejects IPC from child frames, other windows, and unknown origins', () => {
    expect(isTrustedIpcInvocation({ senderMatchesWindow: true, isMainFrame: true, frameUrl: 'app://quietshelf/index.html' })).toBe(true)
    expect(isTrustedIpcInvocation({ senderMatchesWindow: true, isMainFrame: false, frameUrl: 'app://quietshelf/index.html' })).toBe(false)
    expect(isTrustedIpcInvocation({ senderMatchesWindow: false, isMainFrame: true, frameUrl: 'app://quietshelf/index.html' })).toBe(false)
    expect(isTrustedIpcInvocation({ senderMatchesWindow: true, isMainFrame: true, frameUrl: 'https://attacker.invalid' })).toBe(false)
  })

  it('keeps app protocol paths inside the packaged renderer directory', () => {
    const root = 'C:\\Program Files\\QuietShelf\\resources\\app\\dist'
    expect(resolveAppAsset(root, 'app://quietshelf/assets/index.js')).toBe('C:\\Program Files\\QuietShelf\\resources\\app\\dist\\assets\\index.js')
    expect(resolveAppAsset(root, 'app://quietshelf/%2e%2e%5csecret.txt')).toBeUndefined()
  })

  it('removes absolute paths and internal source records from the renderer snapshot', () => {
    const snapshot = {
      schemaVersion: 4,
      books: [{
        id: 'book-1', title: 'Example', category: 'Test', language: '中文', format: 'PDF', readable: true,
        arrivalStatus: '已到货', analysisStatus: '未分析', knowledgeStatus: '未登记', fileStatus: '可用', sourceQuality: 'unknown', splitStatus: '未拆分', priority: 'normal', sourceLabel: 'local', tags: [],
        filePath: 'C:\\Users\\Alice\\Secret\\book.pdf', parts: ['C:\\Users\\Alice\\Secret\\part.pdf'], sourceRecord: 'C:\\private.csv', relatedPaths: ['C:\\report.md'],
      }],
      stats: { total: 1, readable: 1, analyzed: 0, unanalyzed: 1, candidate: 0, reference: 0, deferred: 0, missing: 0, reacquire: 0 },
      issues: [{ level: 'warning', title: 'Example issue', detail: 'Failed at C:\\Users\\Alice\\Secret\\book.pdf', path: 'C:\\Users\\Alice\\Secret\\book.pdf' }],
      indexedAt: new Date(0).toISOString(),
      roots: ['C:\\Users\\Alice\\Secret'],
    } as LibrarySnapshot
    const view = toLibraryView(snapshot)
    expect(JSON.stringify(view)).not.toContain('C:\\Users\\Alice')
    expect(view.books[0]).not.toHaveProperty('filePath')
    expect(view.roots[0]).toMatchObject({ name: 'Secret', kind: 'custom' })
  })
})
