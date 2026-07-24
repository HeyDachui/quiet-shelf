import { useEffect, useRef, useState } from 'react'
import { Eraser, RotateCcw } from 'lucide-react'
import { readStoredValue, writeStoredValue } from '../readingState'

type Point = { x: number; y: number }
type Stroke = { color: string; width: number; points: Point[]; erase?: boolean }

const MAX_STROKES = 400
const MAX_POINTS_PER_STROKE = 4000
const MAX_STORED_INK_CHARS = 2 * 1024 * 1024

function loadStrokes(bookId: string): Stroke[] {
  const raw = readStoredValue(`qread:ink:${bookId}`)
  if (!raw || raw.length > MAX_STORED_INK_CHARS) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.slice(-MAX_STROKES).flatMap((item): Stroke[] => {
      if (!item || typeof item !== 'object' || !Array.isArray(item.points)) return []
      const points = item.points.slice(0, MAX_POINTS_PER_STROKE).flatMap((point: unknown): Point[] => {
        if (!point || typeof point !== 'object') return []
        const value = point as Partial<Point>
        return Number.isFinite(value.x) && Number.isFinite(value.y) ? [{ x: Number(value.x), y: Number(value.y) }] : []
      })
      return points.length ? [{ color: typeof item.color === 'string' ? item.color : '#7d4b34', width: Number.isFinite(item.width) ? Number(item.width) : 2.2, erase: Boolean(item.erase), points }] : []
    })
  } catch { return [] }
}

export default function InkCanvas({ bookId }: { bookId: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [strokes, setStrokes] = useState<Stroke[]>(() => loadStrokes(bookId))
  const [color, setColor] = useState('#7d4b34')
  const [saveFailed, setSaveFailed] = useState(false)
  const drawing = useRef<Stroke | null>(null)
  const drawFrame = useRef<number | null>(null)
  const moveFrame = useRef<number | null>(null)
  const strokesRef = useRef(strokes)

  const draw = () => {
    drawFrame.current = null
    const canvas = ref.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const ratio = window.devicePixelRatio || 1
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.lineCap = 'round'; context.lineJoin = 'round'
    for (const stroke of strokesRef.current) {
      if (stroke.points.length < 2) continue
      context.save()
      context.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over'
      context.beginPath(); context.strokeStyle = stroke.color; context.lineWidth = stroke.width * ratio
      stroke.points.forEach((point, index) => index ? context.lineTo(point.x * ratio, point.y * ratio) : context.moveTo(point.x * ratio, point.y * ratio))
      context.stroke()
      context.restore()
    }
  }

  const requestDraw = () => {
    if (drawFrame.current === null) drawFrame.current = window.requestAnimationFrame(draw)
  }

  useEffect(() => {
    const next = loadStrokes(bookId)
    strokesRef.current = next
    setStrokes(next)
    setSaveFailed(false)
  }, [bookId])
  useEffect(() => {
    strokesRef.current = strokes
    requestDraw()
    const timer = window.setTimeout(() => setSaveFailed(!writeStoredValue(`qread:ink:${bookId}`, JSON.stringify(strokes))), 550)
    return () => window.clearTimeout(timer)
  }, [strokes, bookId])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const resize = () => {
      const box = canvas.getBoundingClientRect(); const ratio = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.floor(box.width * ratio)); canvas.height = Math.max(1, Math.floor(box.height * ratio)); requestDraw()
    }
    resize(); window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [bookId])
  useEffect(() => () => {
    if (drawFrame.current !== null) window.cancelAnimationFrame(drawFrame.current)
    if (moveFrame.current !== null) window.cancelAnimationFrame(moveFrame.current)
    writeStoredValue(`qread:ink:${bookId}`, JSON.stringify(strokesRef.current))
  }, [bookId])

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const flushMove = () => {
    moveFrame.current = null
    const current = drawing.current
    if (!current) return
    const next = { ...current, points: [...current.points] }
    setStrokes(value => [...value.slice(0, -1), next])
  }
  const finishStroke = () => {
    if (moveFrame.current !== null) window.cancelAnimationFrame(moveFrame.current)
    moveFrame.current = null
    const current = drawing.current
    if (current) setStrokes(value => [...value.slice(0, -1), { ...current, points: [...current.points] }])
    drawing.current = null
  }

  return (
    <div className="ink-wrap">
      <div className="ink-tools">
        {['#7d4b34', '#263b45', '#b28a32', '#a23f3f'].map(value => <button key={value} className={color === value ? 'active' : ''} onClick={() => setColor(value)} style={{ background: value }}/>) }
        <button className={color === 'transparent' ? 'active eraser' : 'eraser'} onClick={() => setColor('transparent')} title="橡皮"><Eraser size={15}/></button>
        <button className="eraser" onClick={() => setStrokes([])} title="清空画布"><RotateCcw size={15}/></button>
      </div>
      <canvas ref={ref}
        onPointerDown={event => {
          try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Drawing still works through normal pointer events. */ }
          const stroke = { color: color === 'transparent' ? '#000' : color, width: color === 'transparent' ? 18 : 2.2, erase: color === 'transparent', points: [point(event)] }
          drawing.current = stroke
          setStrokes(value => [...value.slice(-(MAX_STROKES - 1)), stroke])
        }}
        onPointerMove={event => {
          const current = drawing.current
          if (!current || current.points.length >= MAX_POINTS_PER_STROKE) return
          current.points.push(point(event))
          if (moveFrame.current === null) moveFrame.current = window.requestAnimationFrame(flushMove)
        }}
        onPointerUp={finishStroke} onPointerCancel={finishStroke} />
      <p className={saveFailed ? 'save-error' : ''} role={saveFailed ? 'alert' : undefined}>{saveFailed ? '画笔保存失败，请检查磁盘空间；当前内容仅保留在本次窗口中。' : '自由画布与本书绑定，自动保存在应用数据中。为保证长期稳定，单笔和单书画笔数量会保持在合理范围内。'}</p>
    </div>
  )
}
