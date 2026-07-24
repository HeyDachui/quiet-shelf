export type TextLayoutMode = 'smart' | 'original'

export type TextDisplayBlock = {
  text: string
  continuation: boolean
  preformatted: boolean
}

const DISPLAY_BLOCK_SIZE = 3600
const MAX_DISPLAY_BLOCKS = 8000
const CHAPTER_HEADING = /^\s*(第[一二三四五六七八九十百千万零〇0-9]+[章节部篇卷回]|[上中下]篇|序[章言]?|前言|后记|尾声|楔子|\d{1,3}[.、])(?:\s|$)/
const SENTENCE_END = /[。！？!?….”’」』）》）]$/
const CJK_EDGE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？；：、“”‘’（）《》〈〉【】…—]$/u
const CJK_START = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。！？；：、“”‘’（）《》〈〉【】…—]/u

function joinWrappedLines(lines: string[]) {
  let result = ''
  for (const line of lines) {
    const value = line.trim()
    if (!value) continue
    if (!result) {
      result = value
      continue
    }
    if (result.endsWith('-') && /^[A-Za-z]/.test(value)) result = `${result.slice(0, -1)}${value}`
    else result += CJK_EDGE.test(result) || CJK_START.test(value) ? value : ` ${value}`
  }
  return result
}

function looksPreformatted(lines: string[]) {
  if (lines.length < 2) return false
  const nonEmpty = lines.filter(line => line.trim())
  if (nonEmpty.length < 2) return false
  const indented = nonEmpty.filter(line => /^(?:\t| {2,})/.test(line)).length
  const veryShort = nonEmpty.filter(line => line.trim().length <= 16).length
  const sentenceEnded = nonEmpty.filter(line => SENTENCE_END.test(line.trim())).length
  return indented / nonEmpty.length >= 0.2
    || (veryShort / nonEmpty.length >= 0.72 && sentenceEnded / nonEmpty.length < 0.45)
}

function compactOverSeparatedProse(paragraphs: string[]) {
  if (paragraphs.length < 9) return paragraphs
  const short = paragraphs.filter(value => value.length <= 90).length / paragraphs.length
  const prose = paragraphs.filter(value => SENTENCE_END.test(value)).length / paragraphs.length
  if (short < 0.72 || prose < 0.55) return paragraphs

  const result: string[] = []
  let current = ''
  const flush = () => {
    if (current) result.push(current)
    current = ''
  }
  for (const paragraph of paragraphs) {
    if (CHAPTER_HEADING.test(paragraph) || paragraph.includes('\n')) {
      flush()
      result.push(paragraph)
      continue
    }
    current = current ? joinWrappedLines([current, paragraph]) : paragraph
    if (current.length >= 150 && SENTENCE_END.test(current)) flush()
  }
  flush()
  return result
}

function splitLongBlock(value: string, preformatted: boolean) {
  const blocks: TextDisplayBlock[] = []
  let rest = value
  let continuation = false
  while (rest.length) {
    let end = Math.min(DISPLAY_BLOCK_SIZE, rest.length)
    if (end < rest.length && !preformatted) {
      const candidate = rest.slice(0, end)
      const boundary = Math.max(candidate.lastIndexOf('。'), candidate.lastIndexOf('！'), candidate.lastIndexOf('？'), candidate.lastIndexOf('. '))
      if (boundary >= DISPLAY_BLOCK_SIZE * 0.62) end = boundary + 1
    }
    const chunk = rest.slice(0, end)
    blocks.push({ text: preformatted ? chunk : chunk.trim(), continuation, preformatted })
    rest = rest.slice(end)
    if (!preformatted) rest = rest.trim()
    continuation = true
  }
  return blocks
}

export function textBlocksForDisplay(value: string, mode: TextLayoutMode): TextDisplayBlock[] {
  const normalized = value.replace(/\r\n?/g, '\n')
  if (mode === 'original') return splitLongBlock(normalized, true).slice(0, MAX_DISPLAY_BLOCKS)

  let paragraphs = normalized
    .split(/\n[ \t]*\n+/)
    .map(value => value.replace(/^\n+|\n+$/g, ''))
    .filter(value => value.trim())
  paragraphs = compactOverSeparatedProse(paragraphs)

  const blocks: TextDisplayBlock[] = []
  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n')
    const preformatted = looksPreformatted(lines)
    const text = preformatted ? paragraph : joinWrappedLines(lines)
    blocks.push(...splitLongBlock(text, preformatted))
    if (blocks.length >= MAX_DISPLAY_BLOCKS) break
  }
  return blocks
}
