import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, FileText, Image, LoaderCircle, Minus, Play, Plus, Rows3 } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { readStoredValue, writeStoredValue } from '../readingState'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const PDF_WASM_URL = 'qread://assets/wasm/'
const MAX_PDF_IMAGE_PIXELS = 16_000_000
const MAX_PDF_CANVAS_BYTES = 16 * 1024 * 1024
const MAX_PDF_PAGES = 5000
const MAX_RENDER_PIXELS = 12_000_000
const MAX_RENDER_SIDE = 8192
const MAX_TEXT_ITEMS_PER_PAGE = 20_000
const MAX_TEXT_CHARACTERS_PER_PAGE = 500_000
const PDF_INSPECTION_TIMEOUT_MS = 6000

type FitMode = 'width' | 'page' | 'custom'
type AutoReadingMode = 'off' | 'page' | 'scroll'
type PdfKind = 'text' | 'image' | 'mixed' | 'unknown'

type PdfInspection = {
  kind: PdfKind
  sampledPages: number
  textPages: number
  characters: number
}

function savedAutoMode(key: string, legacyKey: string): AutoReadingMode {
  const saved = readStoredValue(key)
  if (saved === 'off' || saved === 'page' || saved === 'scroll') return saved
  return readStoredValue(legacyKey) === 'true' ? 'scroll' : 'off'
}

const savedNumber = (key: string, fallback: number) => {
  const value = Number(readStoredValue(key, String(fallback)))
  return Number.isFinite(value) ? value : fallback
}

async function inspectPdf(document: pdfjs.PDFDocumentProxy): Promise<PdfInspection> {
  const sample = [...new Set([1, Math.ceil(document.numPages / 2), document.numPages])]
  try {
    const inspection = Promise.all(sample.map(async pageNumber => {
      const page = await document.getPage(pageNumber)
      try {
        const content = await page.getTextContent()
        let characters = 0
        for (let index = 0; index < Math.min(content.items.length, MAX_TEXT_ITEMS_PER_PAGE); index += 1) {
          const item = content.items[index]
          if ('str' in item) characters += item.str.trim().length
          if (characters >= MAX_TEXT_CHARACTERS_PER_PAGE) break
        }
        return characters
      } finally {
        page.cleanup()
      }
    }))
    let timer: number | undefined
    const samples = await Promise.race([
      inspection,
      new Promise<never>((_resolve, reject) => { timer = window.setTimeout(() => reject(new Error('PDF 检查超时')), PDF_INSPECTION_TIMEOUT_MS) }),
    ]).finally(() => { if (timer !== undefined) window.clearTimeout(timer) })
    const characters = samples.reduce((total, value) => total + value, 0)
    const textPages = samples.filter(value => value >= 80).length
    const kind: PdfKind = characters < 120 ? 'image' : textPages === sample.length ? 'text' : 'mixed'
    return { kind, sampledPages: sample.length, textPages, characters }
  } catch {
    return { kind: 'unknown', sampledPages: sample.length, textPages: 0, characters: 0 }
  }
}

function PdfPage({ document, pageNumber, width, height, fit, zoom, active, onLayoutReady, onRenderProblem }: {
  document: pdfjs.PDFDocumentProxy; pageNumber: number; width: number; height: number; fit: FitMode; zoom: number; active: boolean; onLayoutReady: (pageNumber: number) => void; onRenderProblem: (pageNumber: number, reason: unknown) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState(1.414)
  const [renderError, setRenderError] = useState('')

  useEffect(() => {
    if (!active || !canvasRef.current || !textRef.current) return
    let cancelled = false
    let renderTask: pdfjs.RenderTask | undefined
    let textLayer: pdfjs.TextLayer | undefined
    let pageProxy: pdfjs.PDFPageProxy | undefined
    const canvas = canvasRef.current
    const textHost = textRef.current
    setRenderError('')
    document.getPage(pageNumber).then(async pdfPage => {
      pageProxy = pdfPage
      if (cancelled) { pdfPage.cleanup(); return }
      const base = pdfPage.getViewport({ scale: 1 })
      if (![base.width, base.height].every(value => Number.isFinite(value) && value > 0)) throw new Error('PDF 页面尺寸无效。')
      const availableWidth = Math.max(280, width - 54)
      const availableHeight = Math.max(320, height - 98)
      const requestedScale = fit === 'width' ? availableWidth / base.width : fit === 'page' ? Math.min(availableWidth / base.width, availableHeight / base.height) : zoom
      const pixelRatio = Math.min(1.35, window.devicePixelRatio || 1)
      const scaleBySide = Math.min(MAX_RENDER_SIDE / base.width, MAX_RENDER_SIDE / base.height)
      const scaleByPixels = Math.sqrt(MAX_RENDER_PIXELS / (base.width * base.height * pixelRatio * pixelRatio))
      const scale = Math.max(0.05, Math.min(requestedScale, scaleBySide, scaleByPixels))
      if (!Number.isFinite(scale)) throw new Error('PDF 页面缩放比例无效。')
      const viewport = pdfPage.getViewport({ scale })
      setRatio(viewport.height / viewport.width)
      canvas.width = Math.floor(viewport.width * pixelRatio)
      canvas.height = Math.floor(viewport.height * pixelRatio)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      onLayoutReady(pageNumber)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('当前页面无法建立绘制画布。')
      renderTask = pdfPage.render({ canvas, canvasContext: context, viewport, transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0] })
      await renderTask.promise
      if (cancelled) return
      textHost.replaceChildren()
      textHost.style.width = `${viewport.width}px`
      textHost.style.height = `${viewport.height}px`
      const textContent = await pdfPage.getTextContent()
      if (cancelled) return
      let textCharacters = 0
      for (let index = 0; index < Math.min(textContent.items.length, MAX_TEXT_ITEMS_PER_PAGE + 1); index += 1) {
        const item = textContent.items[index]
        if ('str' in item) textCharacters += item.str.length
        if (textCharacters > MAX_TEXT_CHARACTERS_PER_PAGE) break
      }
      if (textContent.items.length > MAX_TEXT_ITEMS_PER_PAGE || textCharacters > MAX_TEXT_CHARACTERS_PER_PAGE) return
      textLayer = new pdfjs.TextLayer({ textContentSource: textContent, container: textHost, viewport })
      await textLayer.render()
    }).catch(reason => {
      if (cancelled || reason?.name === 'RenderingCancelledException') return
      setRenderError('这一页包含无法稳定解析的图像，已停止重复尝试。')
      onRenderProblem(pageNumber, reason)
    })
    return () => {
      cancelled = true
      renderTask?.cancel()
      textLayer?.cancel()
      pageProxy?.cleanup()
      textHost.replaceChildren()
      canvas.width = 0
      canvas.height = 0
    }
  }, [document, pageNumber, width, height, fit, zoom, active, onLayoutReady, onRenderProblem])

  const estimatedWidth = fit === 'page' ? Math.min(width - 54, (height - 98) / ratio) : fit === 'custom' ? Math.min(width - 54, 612 * zoom) : width - 54
  return <section className="pdf-page" data-page={pageNumber} ref={hostRef} style={{ minHeight: Math.max(360, estimatedWidth * ratio) }}>
    {active && <div className="pdf-paper"><canvas ref={canvasRef}/><div className="pdf-text-layer" ref={textRef}/>{renderError && <div className="pdf-page-problem"><AlertTriangle/><span>{renderError}</span></div>}</div>}<span className="pdf-page-number">{pageNumber}</span>
  </section>
}

export default function PdfReader({ bookId, onProgress, onStatus, onCancel }: { bookId: string; onProgress: (page: number, total: number) => void; onStatus: (value: string) => void; onCancel: () => void }) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [document, setDocument] = useState<pdfjs.PDFDocumentProxy | null>(null)
  const documentRef = useRef<pdfjs.PDFDocumentProxy | null>(null)
  const [page, setPage] = useState(() => savedNumber(`qread:pdf:${bookId}`, 1))
  const [pageInput, setPageInput] = useState(String(page))
  const [fit, setFit] = useState<FitMode>((readStoredValue('qread:pdf-fit') as FitMode) || 'width')
  const [zoom, setZoom] = useState(savedNumber('qread:pdf-zoom', 1))
  const [size, setSize] = useState({ width: 900, height: 700 })
  const [renderSize, setRenderSize] = useState({ width: 900, height: 700 })
  const [autoMode, setAutoMode] = useState<AutoReadingMode>(() => savedAutoMode('qread:pdf-auto-mode', 'qread:pdf-auto-turn'))
  const [autoTurnSeconds, setAutoTurnSeconds] = useState(savedNumber('qread:auto-turn-seconds', 30))
  const [error, setError] = useState('')
  const [pageProblem, setPageProblem] = useState('')
  const [inspection, setInspection] = useState<PdfInspection | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const currentPageRef = useRef(page)
  const scrollFrameRef = useRef<number | null>(null)
  const requestedPageRef = useRef<number | null>(null)
  const alignmentFrameRef = useRef<number | null>(null)
  const alignmentTimerRef = useRef<number | null>(null)
  const pages = useMemo(() => document ? Array.from({ length: document.numPages }, (_, index) => index + 1) : [], [document])
  const alignRequestedPage = useCallback(() => {
    if (alignmentFrameRef.current !== null) return
    alignmentFrameRef.current = window.requestAnimationFrame(() => {
      alignmentFrameRef.current = null
      const requested = requestedPageRef.current
      if (!requested) return
      scrollerRef.current?.querySelector<HTMLElement>(`[data-page="${requested}"]`)?.scrollIntoView({ behavior: 'auto', block: 'start' })
    })
  }, [])
  const requestPageAlignment = useCallback((next: number) => {
    requestedPageRef.current = next
    if (alignmentTimerRef.current !== null) window.clearTimeout(alignmentTimerRef.current)
    alignRequestedPage()
    alignmentTimerRef.current = window.setTimeout(() => {
      if (requestedPageRef.current === next) {
        alignRequestedPage()
        requestedPageRef.current = null
      }
    }, 2200)
  }, [alignRequestedPage])
  const handlePageLayoutReady = useCallback((pageNumber: number) => {
    const requested = requestedPageRef.current
    if (!requested || Math.abs(pageNumber - requested) > 2) return
    alignRequestedPage()
    if (pageNumber === requested) {
      if (alignmentTimerRef.current !== null) window.clearTimeout(alignmentTimerRef.current)
      alignmentTimerRef.current = window.setTimeout(() => {
        if (requestedPageRef.current === pageNumber) {
          alignRequestedPage()
          requestedPageRef.current = null
        }
      }, 450)
    }
  }, [alignRequestedPage])
  const handlePageRenderProblem = useCallback((pageNumber: number, reason: unknown) => {
    const detail = reason instanceof Error ? reason.message : String(reason)
    setPageProblem(`第 ${pageNumber} 页未能完整绘制：${detail.slice(0, 150)}`)
  }, [])

  useEffect(() => {
    let active = true
    let loadingTask: pdfjs.PDFDocumentLoadingTask | null = null
    const previous = documentRef.current
    documentRef.current = null
    if (previous) void previous.destroy().catch(() => {})
    const saved = savedNumber(`qread:pdf:${bookId}`, 1)
    currentPageRef.current = saved
    setPage(saved); setPageInput(String(saved)); setDocument(null); setError(''); setPageProblem(''); setInspection(null); setConfirmed(false); onStatus('')
    window.quietShelf.bookUrl(bookId).then(url => {
      if (!active) return null
      loadingTask = pdfjs.getDocument({
        url,
        wasmUrl: PDF_WASM_URL,
        useWorkerFetch: true,
        useWasm: true,
        disableStream: true,
        disableAutoFetch: true,
        rangeChunkSize: 512 * 1024,
        maxImageSize: MAX_PDF_IMAGE_PIXELS,
        canvasMaxAreaInBytes: MAX_PDF_CANVAS_BYTES,
        isOffscreenCanvasSupported: false,
        isImageDecoderSupported: false,
        enableHWA: false,
        verbosity: pdfjs.VerbosityLevel.ERRORS,
      })
      return loadingTask.promise
    }).then(async pdf => {
      if (!pdf) return
      if (!active) { void pdf.destroy().catch(() => {}); return }
      if (!Number.isSafeInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > MAX_PDF_PAGES) {
        await pdf.destroy().catch(() => {})
        throw new Error(`PDF 页数超出安全上限（最多 ${MAX_PDF_PAGES} 页）。`)
      }
      const nextInspection = await inspectPdf(pdf)
      if (!active) { void pdf.destroy().catch(() => {}); return }
      const safePage = Math.max(1, Math.min(pdf.numPages, currentPageRef.current))
      currentPageRef.current = safePage
      setPage(safePage)
      setPageInput(String(safePage))
      writeStoredValue(`qread:pdf:${bookId}`, String(safePage))
      documentRef.current = pdf
      setInspection(nextInspection)
      setDocument(pdf)
      onStatus('已识别，等待确认')
    }).catch(reason => {
      if (active && reason?.name !== 'AbortException') {
        setError(reason instanceof Error ? reason.message : String(reason))
        onStatus('PDF 加载失败')
      }
    })
    return () => {
      active = false
      if (loadingTask) void loadingTask.destroy().catch(() => {})
      const current = documentRef.current
      documentRef.current = null
      if (current) void current.destroy().catch(() => {})
    }
  }, [bookId])
  useEffect(() => {
    if (!document || !confirmed || !scrollerRef.current) return
    const observer = new ResizeObserver(entries => { const rect = entries[0].contentRect; setSize({ width: rect.width, height: rect.height }) })
    observer.observe(scrollerRef.current)
    return () => observer.disconnect()
  }, [document, confirmed])
  useEffect(() => {
    const timer = window.setTimeout(() => setRenderSize(size), 160)
    return () => window.clearTimeout(timer)
  }, [size])
  useEffect(() => { currentPageRef.current = page }, [page])
  useEffect(() => {
    if (!document || !confirmed) return
    onProgress(Math.max(1, Math.min(document.numPages, page)), document.numPages)
  }, [document, page, onProgress, confirmed])
  useEffect(() => {
    if (!document || !confirmed || !scrollerRef.current) return
    const saved = Math.max(1, Math.min(document.numPages, currentPageRef.current))
    requestAnimationFrame(() => {
      requestPageAlignment(saved)
    })
  }, [document, confirmed, requestPageAlignment])
  useEffect(() => { writeStoredValue('qread:pdf-fit', fit); writeStoredValue('qread:pdf-zoom', String(zoom)) }, [fit, zoom])
  useEffect(() => {
    writeStoredValue('qread:pdf-auto-mode', autoMode)
    writeStoredValue('qread:pdf-auto-turn', String(autoMode !== 'off'))
    writeStoredValue('qread:auto-turn-seconds', String(autoTurnSeconds))
  }, [autoMode, autoTurnSeconds])

  const setCurrentPage = useCallback((next: number) => {
    if (!document || next === currentPageRef.current) return
    const safe = Math.max(1, Math.min(document.numPages, next))
    currentPageRef.current = safe
    setPage(safe); setPageInput(String(safe)); writeStoredValue(`qread:pdf:${bookId}`, String(safe)); onProgress(safe, document.numPages)
  }, [bookId, document, onProgress])
  const goToPage = useCallback((value: number) => {
    if (!document) return
    const next = Math.max(1, Math.min(document.numPages, value))
    requestPageAlignment(next)
    setCurrentPage(next)
  }, [document, requestPageAlignment, setCurrentPage])
  useEffect(() => () => {
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current)
    if (alignmentFrameRef.current !== null) window.cancelAnimationFrame(alignmentFrameRef.current)
    if (alignmentTimerRef.current !== null) window.clearTimeout(alignmentTimerRef.current)
  }, [])
  const syncPageFromScroll = useCallback(() => {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null
      const root = scrollerRef.current
      if (!root) return
      const rootRect = root.getBoundingClientRect()
      const requested = requestedPageRef.current
      if (requested) {
        setCurrentPage(requested)
        return
      }
      const probeY = Math.min(rootRect.bottom - 24, rootRect.top + Math.min(root.clientHeight * .35, 420))
      const probeX = rootRect.left + Math.min(80, Math.max(24, rootRect.width / 2))
      const target = window.document.elementFromPoint(probeX, probeY)?.closest<HTMLElement>('.pdf-page')
      const next = Number(target?.dataset.page)
      if (next) setCurrentPage(next)
    })
  }, [setCurrentPage])
  useEffect(() => {
    if (autoMode !== 'scroll' || !document || !confirmed) return
    let frame = 0
    let last = performance.now()
    const scroll = (now: number) => {
      const root = scrollerRef.current
      if (!root) return
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) { setAutoMode('off'); return }
      const pixelsPerMs = Math.max(1, root.clientHeight) / (Math.max(3, autoTurnSeconds) * 1000)
      root.scrollTop += Math.min(36, (now - last) * pixelsPerMs)
      last = now
      frame = window.requestAnimationFrame(scroll)
    }
    frame = window.requestAnimationFrame(scroll)
    return () => window.cancelAnimationFrame(frame)
  }, [autoMode, autoTurnSeconds, document, confirmed])
  useEffect(() => {
    if (autoMode !== 'page' || !document || !confirmed) return
    const timer = window.setInterval(() => {
      const next = currentPageRef.current + 1
      if (next > document.numPages) { setAutoMode('off'); return }
      goToPage(next)
    }, Math.max(3, autoTurnSeconds) * 1000)
    return () => window.clearInterval(timer)
  }, [autoMode, autoTurnSeconds, document, confirmed])
  useEffect(() => {
    const root = scrollerRef.current
    if (!root || !document || !confirmed) return
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        setFit('custom')
        setZoom(value => Math.max(.55, Math.min(2.5, value + (event.deltaY < 0 ? .1 : -.1))))
        return
      }
      setAutoMode('off')
    }
    root.addEventListener('wheel', handleWheel, { passive: false })
    return () => root.removeEventListener('wheel', handleWheel)
  }, [document, confirmed])

  if (error) return <div className="reader-empty"><strong>PDF 加载失败</strong><span>{error}</span><button className="text-button" onClick={onCancel}>返回书房</button></div>
  if (!document) return <div className="reader-empty"><LoaderCircle className="spin"/><span>正在打开本地 PDF…</span></div>
  if (!confirmed || !inspection) {
    const detail = inspection?.kind === 'text'
      ? `抽样检查 ${inspection.sampledPages} 页，均有可选择文字。适合搜索、复制与摘录。`
      : inspection?.kind === 'image'
        ? `抽样检查 ${inspection.sampledPages} 页，几乎没有可提取文字。阅读将以页面图像为主，缩放与滚动会更占资源。`
        : inspection?.kind === 'mixed'
          ? `抽样检查 ${inspection.sampledPages} 页，其中 ${inspection.textPages} 页有可选择文字。可能同时包含扫描页和文字页。`
          : '无法可靠判断文字层；仍可按页面图像方式尝试打开。'
    const isImage = inspection?.kind === 'image' || inspection?.kind === 'unknown'
    return <div className="pdf-open-confirm" role="dialog" aria-modal="true" aria-label="确认打开 PDF">
      <div className="pdf-open-confirm-icon">{isImage ? <Image/> : <FileText/>}</div>
      <div className="panel-kicker">PDF 阅读确认</div>
      <h2>{isImage ? '扫描／图片型 PDF' : inspection?.kind === 'mixed' ? '混合型 PDF' : '文字型 PDF'}</h2>
      <p>{detail}</p>
      <div className="pdf-open-confirm-note">仅完成结构识别，尚未开始绘制页面；原始文件不会被修改。</div>
      <div className="pdf-open-confirm-actions"><button className="minor-button" onClick={onCancel}>暂不打开</button><button className="primary-button" onClick={() => { onStatus('正在打开页面…'); setConfirmed(true) }}>打开阅读</button></div>
    </div>
  }

  return <div className="pdf-reader" onKeyDown={event => { if (event.key === 'PageDown' || event.key === 'ArrowRight') { event.preventDefault(); goToPage(page + 1) } if (event.key === 'PageUp' || event.key === 'ArrowLeft') { event.preventDefault(); goToPage(page - 1) } }} tabIndex={0}>
    <div className="pdf-toolbar">
      <div className="pdf-page-control"><button onClick={() => goToPage(page - 1)} disabled={page <= 1} title="上一页"><ChevronLeft/></button><span><input value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => goToPage(Number(pageInput) || page)} onKeyDown={event => { if (event.key === 'Enter') goToPage(Number(pageInput) || page) }}/> / {document.numPages}</span><button onClick={() => goToPage(page + 1)} disabled={page >= document.numPages} title="下一页"><ChevronRight/></button></div>
      <div className="continuous-label"><Rows3/>连续滚动</div><i/>
      <label className="pdf-auto-mode"><Play/><span>自动阅读</span><select aria-label="自动阅读方式" value={autoMode} onChange={event => setAutoMode(event.target.value as AutoReadingMode)}><option value="off">关闭</option><option value="page">自动翻页</option><option value="scroll">自动滑动</option></select></label><label className="pdf-auto-turn"><input aria-label="自动阅读秒数" type="number" min="3" max="3600" step="1" value={autoTurnSeconds} disabled={autoMode === 'off'} onChange={event => setAutoTurnSeconds(Math.min(3600, Math.max(3, Number(event.target.value) || 3)))}/><span>秒 / 屏</span></label>
      <label className="pdf-fit"><select value={fit} onChange={event => setFit(event.target.value as FitMode)}><option value="width">适合宽度</option><option value="page">适合整页</option><option value="custom">自定义大小</option></select></label>
      <button onClick={() => { setFit('custom'); setZoom(value => Math.max(.55, value - .1)) }} title="缩小"><Minus/></button><span className="zoom-value">{fit === 'width' ? '宽度' : fit === 'page' ? '整页' : `${Math.round(zoom * 100)}%`}</span><button onClick={() => { setFit('custom'); setZoom(value => Math.min(2.5, value + .1)) }} title="放大"><Plus/></button>
    </div>
    {pageProblem && <div className="pdf-problem-banner"><AlertTriangle/><span>{pageProblem}</span></div>}
    <div className="pdf-scroll" ref={scrollerRef} onScroll={syncPageFromScroll}>{pages.map(item => <PdfPage key={item} document={document} pageNumber={item} width={renderSize.width} height={renderSize.height} fit={fit} zoom={zoom} active={Math.abs(item - page) <= 1} onLayoutReady={handlePageLayoutReady} onRenderProblem={handlePageRenderProblem}/>)}</div>
  </div>
}
