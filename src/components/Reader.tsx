import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import {
  Bot, BookOpenText, CaseSensitive, Check, ChevronLeft, Copy, FileText, FolderOpen, Highlighter,
  Maximize2, MessageSquareText, PanelLeftClose, PanelRightClose, PenLine, Quote, Tags, X,
} from 'lucide-react'
import type { AiConfig, BookContent, LibraryBookView } from '../types'
import InkCanvas from './InkCanvas'
import { readPersonalBookInfo, readStoredValue, writePersonalBookInfo, writeReadingState, writeStoredValue, type PersonalBookInfo } from '../readingState'
import { languageGroup } from '../libraryPresentation'
import { textBlocksForDisplay, type TextLayoutMode } from '../textLayout'

type SideTab = 'detail' | 'notes' | 'ink' | 'ai'
type FontFamily = 'serif' | 'sans' | 'rounded'
type AutoReadingMode = 'off' | 'page' | 'scroll'
type TextAlignment = 'left' | 'justify'

const PdfReader = lazy(() => import('./PdfReader'))

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const textKey = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase()
const TEXT_LAYOUT_VERSION = '3'
const AI_SELECTION_HIGHLIGHT = 'quietshelf-ai-selection'
const AI_QUICK_QUESTIONS = [
  {
    id: 'main-idea',
    label: '核心观点',
    hint: '概括主旨与依据',
    prompt: '这段文字的核心观点是什么？请用简洁的语言概括，并说明判断依据。',
  },
  {
    id: 'writing',
    label: '写作技巧',
    hint: '分析表达方式',
    prompt: '这段文字使用了哪些表达或写作技巧？请结合原文说明它们的作用。',
  },
  {
    id: 'connections',
    label: '延伸关联',
    hint: '联系观点与主题',
    prompt: '这段文字可以联系到哪些观点、作者或主题？请说明它们之间的关联。',
  },
  {
    id: 'books',
    label: '相似书籍',
    hint: '推荐延伸阅读',
    prompt: '基于这段文字的主题与观点，推荐 3 本相似或可延伸阅读的书，并分别说明理由。',
  },
] as const
type HighlightRegistry = {
  set(name: string, highlight: unknown): void
  delete(name: string): boolean
}
let aiSelectionStyleSheet: CSSStyleSheet | null = null
const setAiSelectionHighlight = (range: Range | null) => {
  const registry = (CSS as unknown as { highlights?: HighlightRegistry }).highlights
  const HighlightConstructor = (window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!registry) return
  registry.delete(AI_SELECTION_HIGHLIGHT)
  if (range && HighlightConstructor) {
    if (!aiSelectionStyleSheet) {
      aiSelectionStyleSheet = new CSSStyleSheet()
      aiSelectionStyleSheet.replaceSync(`::highlight(${AI_SELECTION_HIGHLIGHT}){background:color-mix(in srgb,var(--accent) 24%,#e5bb67 34%);text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--accent) 72%,transparent)}`)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, aiSelectionStyleSheet]
    }
    registry.set(AI_SELECTION_HIGHLIGHT, new HighlightConstructor(range.cloneRange()))
  }
}
const savedNumber = (key: string, fallback: number) => {
  const value = Number(readStoredValue(key, String(fallback)))
  return Number.isFinite(value) ? value : fallback
}
const savedAutoMode = (key: string, legacyKey: string): AutoReadingMode => {
  const saved = readStoredValue(key)
  if (saved === 'off' || saved === 'page' || saved === 'scroll') return saved
  return readStoredValue(legacyKey) === 'true' ? 'scroll' : 'off'
}
const savedTextLayoutMode = (): TextLayoutMode => readStoredValue('qread:text-layout-mode') === 'original' ? 'original' : 'smart'
const savedTextAlignment = (): TextAlignment => readStoredValue('qread:text-alignment') === 'justify' ? 'justify' : 'left'
const userFacingError = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason || '发生了未知错误')).replace(/^Error invoking remote method '[^']+': Error:\s*/, '')

const READER_ALLOWED_TAGS = ['p', 'div', 'span', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'strong', 'em', 'b', 'i', 'del', 's', 'sub', 'sup', 'kbd']
const READER_ALLOWED_ATTR = ['href', 'title', 'class', 'colspan', 'rowspan', 'rel', 'target']

function sanitizeReaderHtml(value: string) {
  return DOMPurify.sanitize(value, {
    ALLOWED_TAGS: READER_ALLOWED_TAGS,
    ALLOWED_ATTR: READER_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  })
}

export default function Reader({ book, onBack, theme, setTheme }: { book: LibraryBookView; onBack: () => void; theme: string; setTheme: (value: string) => void }) {
  const legacyTextLayout = readStoredValue('qread:text-layout-version') !== TEXT_LAYOUT_VERSION
  const [content, setContent] = useState<BookContent | null>(null)
  const [error, setError] = useState('')
  const [sideTab, setSideTab] = useState<SideTab>('notes')
  const [outlineOpen, setOutlineOpen] = useState(true)
  const [sideOpen, setSideOpen] = useState(true)
  const [outlineWidth, setOutlineWidth] = useState(savedNumber('qread:outline-width', 230))
  const [sideWidth, setSideWidth] = useState(savedNumber('qread:side-width', 390))
  const [fontSize, setFontSize] = useState(() => {
    const saved = savedNumber('qread:font-size', 20)
    return legacyTextLayout && saved === 20 ? 18 : saved
  })
  const [lineHeight, setLineHeight] = useState(() => {
    const saved = savedNumber('qread:line-height', 1.85)
    return legacyTextLayout && saved === 1.85 ? 1.7 : saved
  })
  const [fontWeight, setFontWeight] = useState(savedNumber('qread:font-weight', 500))
  const [fontFamily, setFontFamily] = useState<FontFamily>((readStoredValue('qread:font-family') as FontFamily) || 'serif')
  const [textLayoutMode, setTextLayoutMode] = useState<TextLayoutMode>(savedTextLayoutMode)
  const [textAlignment, setTextAlignment] = useState<TextAlignment>(savedTextAlignment)
  const [firstLineIndent, setFirstLineIndent] = useState(readStoredValue('qread:text-first-line-indent', 'true') !== 'false')
  const [paragraphSpacing, setParagraphSpacing] = useState(savedNumber('qread:text-paragraph-spacing', 0.48))
  const [readingWidth, setReadingWidth] = useState(savedNumber('qread:text-reading-width', 740))
  const [brightness, setBrightness] = useState(savedNumber('qread:reader-brightness', 100))
  const [autoMode, setAutoMode] = useState<AutoReadingMode>(() => savedAutoMode('qread:text-auto-mode', 'qread:text-auto-turn'))
  const [autoTurnSeconds, setAutoTurnSeconds] = useState(savedNumber('qread:auto-turn-seconds', 30))
  const [formatOpen, setFormatOpen] = useState(false)
  const [progress, setProgress] = useState('')
  const [selection, setSelection] = useState('')
  const [selectionPoint, setSelectionPoint] = useState<{ x: number; y: number } | null>(null)
  const [discussionContext, setDiscussionContext] = useState('')
  const [copied, setCopied] = useState(false)
  const [notes, setNotes] = useState(() => readStoredValue(`qread:notes:${book.id}`))
  const [notesSaveFailed, setNotesSaveFailed] = useState(false)
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiConfig, setAiConfig] = useState<AiConfig>({ enabled: false, provider: 'openai', endpoint: '', model: '', hasKey: false, endpointApproved: false })
  const [personal, setPersonal] = useState<PersonalBookInfo>(() => readPersonalBookInfo(book.id))
  const [personalSaveFailed, setPersonalSaveFailed] = useState(false)
  const [detailEditing, setDetailEditing] = useState(false)
  const articleRef = useRef<HTMLElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  const lastProgressWriteRef = useRef(0)
  const selectionFrameRef = useRef<number | null>(null)

  const hideSelectionToolbar = useCallback((removeNative = false) => {
    setSelectionPoint(null)
    if (removeNative) window.getSelection()?.removeAllRanges()
  }, [])
  const clearSelectionContext = useCallback(() => {
    setSelection('')
    setDiscussionContext('')
    setSelectionPoint(null)
    setQuestion('')
    setAnswer('')
    window.getSelection()?.removeAllRanges()
    setAiSelectionHighlight(null)
  }, [])

  useEffect(() => {
    let active = true
    setContent(null); setError(''); setNotes(readStoredValue(`qread:notes:${book.id}`)); setNotesSaveFailed(false); setPersonal(readPersonalBookInfo(book.id)); setPersonalSaveFailed(false); setDetailEditing(false); clearSelectionContext()
    writeReadingState(book)
    if (book.format !== 'PDF' && book.readable) {
      window.quietShelf.readBook(book.id).then(value => { if (active) setContent(value) }).catch(reason => { if (active) setError(String(reason)) })
    }
    window.quietShelf.getAiConfig().then(value => { if (active) setAiConfig(value) }).catch(() => {})
    return () => { active = false }
  }, [book.id, book.format, book.readable, clearSelectionContext])
  useEffect(() => { setNotesSaveFailed(!writeStoredValue(`qread:notes:${book.id}`, notes)) }, [notes, book.id])
  useEffect(() => {
    writeStoredValue('qread:font-size', String(fontSize)); writeStoredValue('qread:line-height', String(lineHeight))
    writeStoredValue('qread:font-weight', String(fontWeight)); writeStoredValue('qread:font-family', fontFamily); writeStoredValue('qread:reader-brightness', String(brightness))
    writeStoredValue('qread:text-layout-mode', textLayoutMode); writeStoredValue('qread:text-alignment', textAlignment); writeStoredValue('qread:text-first-line-indent', String(firstLineIndent))
    writeStoredValue('qread:text-paragraph-spacing', String(paragraphSpacing)); writeStoredValue('qread:text-reading-width', String(readingWidth)); writeStoredValue('qread:text-layout-version', TEXT_LAYOUT_VERSION)
    writeStoredValue('qread:text-auto-mode', autoMode); writeStoredValue('qread:text-auto-turn', String(autoMode !== 'off')); writeStoredValue('qread:auto-turn-seconds', String(autoTurnSeconds))
  }, [fontSize, lineHeight, fontWeight, fontFamily, brightness, textLayoutMode, textAlignment, firstLineIndent, paragraphSpacing, readingWidth, autoMode, autoTurnSeconds])
  useEffect(() => { setPersonalSaveFailed(!writePersonalBookInfo(book.id, personal)) }, [personal, book.id])
  useEffect(() => { writeStoredValue('qread:outline-width', String(outlineWidth)) }, [outlineWidth])
  useEffect(() => { writeStoredValue('qread:side-width', String(sideWidth)) }, [sideWidth])
  useEffect(() => {
    const closePanelsForNarrowWindow = () => {
      if (window.innerWidth > 820) return
      setOutlineOpen(false)
      setSideOpen(false)
      setFormatOpen(false)
    }
    closePanelsForNarrowWindow()
    window.addEventListener('resize', closePanelsForNarrowWindow)
    return () => window.removeEventListener('resize', closePanelsForNarrowWindow)
  }, [])
  useEffect(() => {
    if (!content) return
    requestAnimationFrame(() => { if (articleRef.current) articleRef.current.scrollTop = savedNumber(`qread:progress:${book.id}`, 0) })
  }, [content, book.id])
  useEffect(() => {
    const update = () => {
      if (selectionFrameRef.current !== null) return
      selectionFrameRef.current = requestAnimationFrame(() => {
        selectionFrameRef.current = null
        const selected = window.getSelection()
        if (!selected?.rangeCount || !selected.toString().trim() || !stageRef.current) { hideSelectionToolbar(); return }
        const range = selected.getRangeAt(0)
        if (!stageRef.current.contains(range.commonAncestorContainer)) { hideSelectionToolbar(); return }
        const selectionRect = range.getBoundingClientRect()
        const stageRect = stageRef.current.getBoundingClientRect()
        const value = selected.toString().trim().slice(0, 24000)
        setSelection(value)
        setDiscussionContext(value)
        setAnswer('')
        setAiSelectionHighlight(range)
        setSelectionPoint({
          x: clamp(selectionRect.left + selectionRect.width / 2 - stageRect.left, 150, Math.max(150, stageRect.width - 150)),
          y: clamp(selectionRect.top - stageRect.top - 52, 12, Math.max(12, stageRect.height - 70)),
        })
      })
    }
    document.addEventListener('selectionchange', update)
    return () => {
      document.removeEventListener('selectionchange', update)
      if (selectionFrameRef.current !== null) window.cancelAnimationFrame(selectionFrameRef.current)
      selectionFrameRef.current = null
    }
  }, [hideSelectionToolbar])
  useEffect(() => {
    const clearOnOutsidePress = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest('.selection-toolbar')) return
      hideSelectionToolbar(true)
    }
    const clearOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') hideSelectionToolbar(true) }
    document.addEventListener('pointerdown', clearOnOutsidePress)
    window.addEventListener('keydown', clearOnEscape)
    return () => { document.removeEventListener('pointerdown', clearOnOutsidePress); window.removeEventListener('keydown', clearOnEscape) }
  }, [hideSelectionToolbar])
  useEffect(() => () => setAiSelectionHighlight(null), [])
  useEffect(() => () => resizeCleanupRef.current?.(), [])
  useEffect(() => window.quietShelf.onWindowFocusChanged(focused => {
    if (!focused) resizeCleanupRef.current?.()
  }), [])
  useEffect(() => {
    if (book.format === 'PDF' || !content || autoMode === 'off') return
    if (autoMode === 'page') {
      const timer = window.setInterval(() => {
        const article = articleRef.current
        if (!article) return
        if (article.scrollTop + article.clientHeight >= article.scrollHeight - 4) { setAutoMode('off'); return }
        article.scrollBy({ top: Math.max(220, article.clientHeight * .86), behavior: 'smooth' })
      }, Math.max(3, autoTurnSeconds) * 1000)
      return () => window.clearInterval(timer)
    }
    let frame = 0
    let last = performance.now()
    const scroll = (now: number) => {
      const article = articleRef.current
      if (!article) return
      if (article.scrollTop + article.clientHeight >= article.scrollHeight - 4) { setAutoMode('off'); return }
      const pixelsPerMs = Math.max(1, article.clientHeight) / (Math.max(3, autoTurnSeconds) * 1000)
      article.scrollTop += Math.min(44, (now - last) * pixelsPerMs)
      last = now
      frame = window.requestAnimationFrame(scroll)
    }
    frame = window.requestAnimationFrame(scroll)
    return () => window.cancelAnimationFrame(frame)
  }, [book.format, content, autoMode, autoTurnSeconds])
  useEffect(() => {
    if (book.format === 'PDF' || !content || !articleRef.current) return
    const article = articleRef.current
    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        setFontSize(value => clamp(value + (event.deltaY < 0 ? 1 : -1), 16, 32))
        return
      }
      setAutoMode('off')
    }
    article.addEventListener('wheel', handleWheel, { passive: false })
    return () => article.removeEventListener('wheel', handleWheel)
  }, [book.format, content])

  const rendered = useMemo(() => {
    if (!content) return ''
    if (content.kind === 'markdown') return sanitizeReaderHtml(marked.parse(content.content, { async: false }) as string)
    if (content.kind === 'html') return sanitizeReaderHtml(content.content)
    return ''
  }, [content])
  const textBlocks = useMemo(() => content?.kind === 'text' ? textBlocksForDisplay(content.content, textLayoutMode) : [], [content, textLayoutMode])

  const startResize = (target: 'outline' | 'side', event: React.PointerEvent<HTMLDivElement>) => {
    resizeCleanupRef.current?.()
    event.preventDefault()
    const startX = event.clientX
    const startWidth = target === 'outline' ? outlineWidth : sideWidth
    const handle = event.currentTarget
    const pointerId = event.pointerId
    let stopped = false
    document.body.classList.add('is-resizing')

    const stop = () => {
      if (stopped) return
      stopped = true
      document.body.classList.remove('is-resizing')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finishPointer)
      window.removeEventListener('pointercancel', finishPointer)
      window.removeEventListener('blur', stop)
      document.removeEventListener('visibilitychange', finishVisibility)
      handle.removeEventListener('lostpointercapture', stop)
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
      if (resizeCleanupRef.current === stop) resizeCleanupRef.current = null
    }
    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      if (moveEvent.buttons === 0) { stop(); return }
      if (target === 'outline') setOutlineWidth(clamp(startWidth + moveEvent.clientX - startX, 170, 440))
      else setSideWidth(clamp(startWidth + startX - moveEvent.clientX, 300, Math.min(900, window.innerWidth - 430)))
    }
    const finishPointer = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId === pointerId) stop()
    }
    const finishVisibility = () => { if (document.visibilityState === 'hidden') stop() }

    try { handle.setPointerCapture(pointerId) } catch { /* The global listeners still provide safe cleanup. */ }
    handle.addEventListener('lostpointercapture', stop)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finishPointer)
    window.addEventListener('pointercancel', finishPointer)
    window.addEventListener('blur', stop)
    document.addEventListener('visibilitychange', finishVisibility)
    resizeCleanupRef.current = stop
  }

  const captureSelection = (event: React.MouseEvent) => {
    const selected = window.getSelection()
    const value = selected?.toString().trim() || ''
    if (!value || !selected?.rangeCount || !stageRef.current) return
    const range = selected.getRangeAt(0)
    if (!stageRef.current.contains(range.commonAncestorContainer)) return
    const rect = stageRef.current.getBoundingClientRect()
    const limitedValue = value.slice(0, 24000)
    setSelection(limitedValue)
    setDiscussionContext(limitedValue)
    setAnswer('')
    setAiSelectionHighlight(range)
    setSelectionPoint({ x: clamp(event.clientX - rect.left, 150, Math.max(150, rect.width - 150)), y: clamp(event.clientY - rect.top - 52, 12, Math.max(12, rect.height - 70)) })
  }
  const copySelection = async () => { await window.quietShelf.copyText(selection); setCopied(true); setSelectionPoint(null); setTimeout(() => setCopied(false), 1200) }
  const addSelectionToNotes = () => {
    setNotes(value => `${value}${value ? '\n\n' : ''}> ${selection.replace(/\n/g, '\n> ')}\n`)
    setSideTab('notes'); setSideOpen(true); hideSelectionToolbar(true)
  }
  const discussSelection = () => {
    if (!selection) return
    setDiscussionContext(selection)
    setSideTab('ai')
    setSideOpen(true)
    hideSelectionToolbar(true)
  }
  const askAi = async () => {
    const submittedQuestion = question.trim()
    if (!submittedQuestion || !discussionContext) return
    setAiBusy(true); setAnswer('')
    try { setAnswer(await window.quietShelf.askAi({ question: submittedQuestion, context: discussionContext, title: book.title })) }
    catch (reason) { setAnswer(userFacingError(reason)) }
    finally { setAiBusy(false) }
  }
  const onPdfProgress = useCallback((page: number, total: number) => {
    setProgress(`${page} / ${total} 页`)
    writeReadingState(book, { page, totalPages: total })
  }, [book])
  const displayTitle = personal.customTitle.trim() || book.title
  const displayAuthor = personal.customAuthor.trim() || book.author || '本地馆藏'
  const scrollToOutline = (title: string) => {
    const article = articleRef.current
    if (!article) return
    const needle = textKey(title).slice(0, 28)
    const target = [...article.querySelectorAll<HTMLElement>('h1,h2,h3,h4,p')].find(node => textKey(node.innerText).includes(needle))
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return <div className="reader-shell">
    <header className="reader-head">
      <button className="icon-button" onClick={onBack} title="返回书房"><ChevronLeft/></button>
      <div className="reader-title"><strong>{displayTitle}</strong><span>{displayAuthor}</span></div>
      <span className="reader-progress">{progress || (book.format === 'PDF' ? '正在载入页码' : '本地阅读')}</span>
      <button className={`icon-button ${outlineOpen ? 'active' : ''}`} onClick={() => setOutlineOpen(value => !value)} title="显示或隐藏目录"><PanelLeftClose/></button>
      <button className={`icon-button ${sideOpen ? 'active' : ''}`} onClick={() => setSideOpen(value => !value)} title="显示或隐藏笔记栏"><PanelRightClose/></button>
      <button className="icon-button" onClick={() => document.documentElement.requestFullscreen()} title="全屏"><Maximize2/></button>
    </header>
    <div className="reader-workspace">
      {outlineOpen && <><aside className="outline-panel" style={{ width: outlineWidth }}><div className="panel-kicker">目录</div><h3>{book.format === 'PDF' ? '连续页阅读' : '文本结构'}</h3><div className="outline-list">{content?.outline.length ? content.outline.map(item => <button key={item.id} style={{ paddingLeft: `${12 + item.level * 7}px` }} onClick={() => scrollToOutline(item.title)}>{item.title}</button>) : <p>{book.format === 'PDF' ? 'PDF 使用连续滚动阅读，页码会随位置自动更新。' : '当前文件没有可识别目录，阅读位置仍会自动保存。'}</p>}</div></aside><div className="resize-handle" role="separator" aria-orientation="vertical" aria-label="拖动调整目录宽度" title="拖动调整目录宽度" onPointerDown={event => startResize('outline', event)}/></>}
      <main className="reading-stage" ref={stageRef} onMouseUp={captureSelection} style={{ '--reader-dim': `${(100 - brightness) / 115}` } as CSSProperties}>
        {book.format !== 'PDF' && <div className="reader-stage-tools"><div className="format-anchor"><button aria-label="阅读排版和自动阅读" title="阅读排版和自动阅读" className={`reader-text-button reader-format-button ${formatOpen ? 'active' : ''}`} onClick={() => setFormatOpen(value => !value)}><CaseSensitive/></button>{formatOpen && <div className="format-popover">
          {content?.kind === 'text' && <><div className="format-row"><span>排版</span><div className="segmented two">{([['smart','智能'],['original','原文']] as const).map(([id,label]) => <button key={id} className={textLayoutMode === id ? 'active' : ''} onClick={() => setTextLayoutMode(id)}>{label}</button>)}</div></div>
          <div className="format-row"><span>对齐</span><div className="segmented two">{([['left','左对齐'],['justify','两端']] as const).map(([id,label]) => <button key={id} className={textAlignment === id ? 'active' : ''} onClick={() => setTextAlignment(id)}>{label}</button>)}</div></div>
          <label className="format-toggle-row"><span>首行缩进</span><input type="checkbox" checked={firstLineIndent} onChange={event => setFirstLineIndent(event.target.checked)}/><b>{firstLineIndent ? '2 字符' : '关闭'}</b></label></>}
          <div className="format-row"><span>字体</span><div className="segmented">{([['serif','宋体'],['sans','黑体'],['rounded','圆体']] as const).map(([id,label]) => <button key={id} className={fontFamily === id ? 'active' : ''} onClick={() => setFontFamily(id)}>{label}</button>)}</div></div>
          <label>字号 <input type="range" min="16" max="32" value={fontSize} onChange={event => setFontSize(Number(event.target.value))}/><b>{fontSize}</b></label>
          <label>字重 <input type="range" min="400" max="600" step="100" value={fontWeight} onChange={event => setFontWeight(Number(event.target.value))}/><b>{fontWeight === 400 ? '标准' : fontWeight === 500 ? '舒适' : '加粗'}</b></label>
          <label>行距 <input type="range" min="1.45" max="2.35" step=".05" value={lineHeight} onChange={event => setLineHeight(Number(event.target.value))}/><b>{lineHeight}</b></label>
          {content?.kind === 'text' && <><label>段距 <input type="range" min=".1" max="1.4" step=".05" value={paragraphSpacing} onChange={event => setParagraphSpacing(Number(event.target.value))}/><b>{paragraphSpacing.toFixed(2)}</b></label>
          <label>版心 <input type="range" min="620" max="900" step="20" value={readingWidth} onChange={event => setReadingWidth(Number(event.target.value))}/><b>{readingWidth}</b></label></>}
          <label>亮度 <input type="range" min="55" max="100" value={brightness} onChange={event => setBrightness(Number(event.target.value))}/><b>{brightness}%</b></label>
          <div className="auto-reading-row"><span>自动阅读</span><div><select aria-label="自动阅读方式" value={autoMode} onChange={event => setAutoMode(event.target.value as AutoReadingMode)}><option value="off">关闭</option><option value="page">自动翻页</option><option value="scroll">自动滑动</option></select><label className="auto-speed"><input aria-label="自动阅读秒数" type="number" min="3" max="3600" step="1" value={autoTurnSeconds} disabled={autoMode === 'off'} onChange={event => setAutoTurnSeconds(clamp(Number(event.target.value) || 3, 3, 3600))}/><span>秒 / 屏</span></label></div></div>
          <div className="format-help">{content?.kind === 'text' ? '智能排版会合并正文中的硬换行和过密空行；诗歌、代码等可切回原文。' : '翻页按当前阅读区前进；自动滑动会连续滚动。'} 手动滚动即可暂停；Ctrl＋滚轮可调字号。</div>
          {content?.kind === 'text' && <button type="button" className="comfortable-default" onClick={() => { setTextLayoutMode('smart'); setTextAlignment('left'); setFirstLineIndent(true); setFontSize(18); setLineHeight(1.7); setParagraphSpacing(0.48); setReadingWidth(740) }}>恢复舒适默认</button>}
          <div className="theme-pills">{([['light','瓷白'],['paper','纸张'],['eye','护眼'],['dark','夜读']] as const).map(([id,label]) => <button key={id} className={theme === id ? 'active' : ''} onClick={() => setTheme(id)} data-theme-pill={id}>{label}</button>)}</div>
        </div>}</div></div>}
        {book.format === 'PDF' ? <Suspense fallback={<div className="reader-empty"><BookOpenText/><span>正在载入 PDF 阅读器…</span></div>}><PdfReader bookId={book.id} onProgress={onPdfProgress} onStatus={setProgress} onCancel={onBack}/></Suspense>
          : error ? <div className="reader-empty"><strong>无法加载正文</strong><span>{error}</span></div>
          : !content ? <div className="reader-empty"><BookOpenText/><span>正在整理文本…</span></div>
          : <article ref={articleRef} className={`book-article ${content.kind}`} data-font={fontFamily} data-layout={content.kind === 'text' ? textLayoutMode : undefined} data-first-line-indent={content.kind === 'text' ? firstLineIndent : undefined} style={{ fontSize, lineHeight, fontWeight, ...(content.kind === 'text' ? { '--reading-width': `${readingWidth}px`, '--paragraph-spacing': `${paragraphSpacing}em`, '--text-alignment': textAlignment } : {}) } as CSSProperties} onScroll={event => { const node = event.currentTarget; const pct = Math.round(node.scrollTop / Math.max(1, node.scrollHeight - node.clientHeight) * 100); setProgress(`${pct}%`); writeStoredValue(`qread:progress:${book.id}`, String(node.scrollTop)); if (Date.now() - lastProgressWriteRef.current > 450 || pct === 100) { lastProgressWriteRef.current = Date.now(); writeReadingState(book, { percent: pct }) } }}>
              {content.truncated && <div className="reading-notice">正文较大，本次只打开可稳定阅读的前段。原始文件没有被修改；可在“书籍”栏定位原文件。</div>}
              {content.kind === 'text' ? textBlocks.map((block, index) => <p id={`block-${index}`} className={`${block.preformatted ? 'preformatted' : ''} ${block.continuation ? 'continuation' : ''}`.trim()} key={index}>{block.text}</p>) : <div dangerouslySetInnerHTML={{ __html: rendered }}/>} 
            </article>}
        {selectionPoint && <div className="selection-toolbar" style={{ left: selectionPoint.x, top: selectionPoint.y }}><button onMouseDown={event => event.preventDefault()} onClick={copySelection}>{copied ? <Check/> : <Copy/>}{copied ? '已复制' : '复制'}</button><button onMouseDown={event => event.preventDefault()} onClick={addSelectionToNotes}><Quote/>摘录到笔记</button><button onMouseDown={event => event.preventDefault()} onClick={discussSelection}><Bot/>和 AI 讨论</button></div>}
      </main>
      {sideOpen && <><div className="resize-handle side" role="separator" aria-orientation="vertical" aria-label="拖动调整笔记栏宽度" title="拖动调整笔记栏宽度" onPointerDown={event => startResize('side', event)}/><aside className="reader-side" style={{ width: sideWidth }}><nav>{([
        ['detail', FileText, '书籍'], ['notes', MessageSquareText, '笔记'], ['ink', Highlighter, '画笔'], ['ai', Bot, 'AI']
      ] as const).map(([id, Icon, label]) => <button key={id} className={sideTab === id ? 'active' : ''} onClick={() => setSideTab(id)}><Icon/><span>{label}</span></button>)}</nav><div className="side-content">
        {sideTab === 'detail' && <div className="detail-sheet"><div className="panel-kicker">书籍信息</div><h2>{displayTitle}</h2>{book.altTitle && <p className="alt-title">{book.altTitle}</p>}<dl><dt>作者</dt><dd>{displayAuthor}</dd><dt>出版社 / 年份</dt><dd>{[book.publisher, book.year].filter(Boolean).join(' · ') || '未登记'}</dd><dt>常用分类</dt><dd>{book.category || '未分类'}</dd><dt>语言</dt><dd>{languageGroup(book)}</dd><dt>文件格式</dt><dd>{book.format}</dd><dt>文件大小</dt><dd>{book.fileSize ? `${(book.fileSize / 1024 / 1024).toFixed(1)} MB` : '未记录'}</dd></dl><section className="personal-book-info"><div className="personal-book-head"><div><Tags/><strong>我的标记</strong><span className={personalSaveFailed ? 'save-error' : ''} role={personalSaveFailed ? 'alert' : undefined}>{personalSaveFailed ? '保存失败，请检查磁盘空间' : '自动保存，不改动原书目'}</span></div><button className="minor-button" onClick={() => setDetailEditing(value => !value)}><PenLine/>{detailEditing ? '完成' : '编辑'}</button></div>{detailEditing ? <div className="personal-book-form"><label>自定义书名<input value={personal.customTitle} onChange={event => setPersonal(value => ({ ...value, customTitle: event.target.value }))} placeholder="保留空白则使用原书名"/></label><label>自定义作者<input value={personal.customAuthor} onChange={event => setPersonal(value => ({ ...value, customAuthor: event.target.value }))} placeholder="可补充译者、版本或作者备注"/></label><label>阅读状态<select value={personal.status} onChange={event => setPersonal(value => ({ ...value, status: event.target.value as PersonalBookInfo['status'] }))}>{['未标记','想读','在读','读完','搁置'].map(value => <option key={value}>{value}</option>)}</select></label><label>我的标签<input value={personal.tags} onChange={event => setPersonal(value => ({ ...value, tags: event.target.value }))} placeholder="例如：重点、重读、论文参考"/></label><label>个人备注<textarea value={personal.note} onChange={event => setPersonal(value => ({ ...value, note: event.target.value }))} placeholder="写下版本、来源、阅读目的或提醒"/></label></div> : <div className="personal-book-summary"><span className={personal.status === '未标记' ? 'muted' : ''}>{personal.status}</span>{personal.tags && <em>{personal.tags}</em>}{personal.note && <p>{personal.note}</p>}{!personal.tags && !personal.note && personal.status === '未标记' && <p>可以补充阅读状态、个人标签、书名或作者备注。</p>}</div>}</section>{book.restriction && <div className="restriction">{book.restriction}</div>}<button className="text-button" onClick={() => window.quietShelf.revealBook(book.id)}><FolderOpen/>在文件夹中显示</button><p className="path-line">本地绝对路径只由主进程保管，不向阅读页面公开。</p></div>}
        {sideTab === 'notes' && <div className="notes-sheet"><div className="panel-kicker">我的记录</div><h3>书评与笔记</h3><p className="notes-help">直接书写，或在正文中选中文字后点“摘录到笔记”。</p><textarea value={notes} onChange={event => setNotes(event.target.value)} placeholder="写下想法、问题、书评或待读线索……"/><span className={`notes-save-state ${notesSaveFailed ? 'save-error' : ''}`} role={notesSaveFailed ? 'alert' : undefined}>{notesSaveFailed ? '保存失败 · 请复制内容并检查磁盘空间' : `已自动保存 · ${notes.length} 字`}</span>{selection && <button className="selection-chip" onClick={addSelectionToNotes}><Quote/>再次摘录当前选段</button>}</div>}
        {sideTab === 'ink' && <InkCanvas bookId={book.id}/>} 
        {sideTab === 'ai' && <div className="ai-sheet"><div className="panel-kicker">AI 助读</div><h3>围绕选段讨论</h3><div className={`ai-state ${aiConfig.enabled ? 'online' : ''}`}>{aiConfig.enabled ? `${aiConfig.model} · 已启用` : '尚未启用 · 请先到设置中配置'}</div>
          {discussionContext ? <section className="selection-context locked" aria-label="已锁定选段"><div className="selection-context-head"><span><Check/>已锁定选段 · {discussionContext.length} 字</span><button type="button" onClick={clearSelectionContext} title="清除当前选段"><X/>清除</button></div><div className="selection-box">{discussionContext}</div></section>
            : <div className="selection-empty">先在正文中选中一段文字。切换到右侧操作后，选段仍会保持锁定；只有主动清除或换书时才会移除。</div>}
          <section className="ai-quick-section"><div className="ai-section-label"><span>快捷问题</span><small>点击填入，可继续修改</small></div><div className="ai-quick-grid">{AI_QUICK_QUESTIONS.map(item => <button type="button" key={item.id} className={question === item.prompt ? 'active' : ''} disabled={!discussionContext || aiBusy} onClick={() => setQuestion(item.prompt)}><strong>{item.label}</strong><span>{item.hint}</span></button>)}</div></section>
          <label className="ai-question-label" htmlFor="ai-question">你的问题</label><textarea id="ai-question" aria-label="你的问题" value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void askAi() } }} placeholder="也可以输入你自己的问题……"/><div className="ai-send-row"><span>Ctrl＋Enter 发送</span><button className="primary-button" disabled={!aiConfig.enabled || !discussionContext || !question.trim() || aiBusy} onClick={askAi}>{aiBusy ? '正在思考…' : '发送选段并讨论'}</button></div>{answer && <div className="ai-answer">{answer}</div>}</div>}
      </div></aside></>}
    </div>
  </div>
}
