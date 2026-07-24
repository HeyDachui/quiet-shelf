import { describe, expect, it } from 'vitest'
import { textBlocksForDisplay } from '../src/textLayout'

describe('TXT reading layout', () => {
  it('joins hard-wrapped Chinese prose without inserting spaces', () => {
    const blocks = textBlocksForDisplay('这是第一行尚未结束的正文，\n这是接续的第二行。\n这里仍属于同一段。', 'smart')

    expect(blocks).toEqual([{
      text: '这是第一行尚未结束的正文，这是接续的第二行。这里仍属于同一段。',
      continuation: false,
      preformatted: false,
    }])
  })

  it('keeps word spacing and rejoins hyphenated words in western prose', () => {
    const blocks = textBlocksForDisplay('A quiet reading\nroom keeps distrac-\ntions outside.', 'smart')

    expect(blocks[0].text).toBe('A quiet reading room keeps distractions outside.')
  })

  it('preserves short poetry-like lines in smart mode', () => {
    const blocks = textBlocksForDisplay('床前明月光\n疑是地上霜\n举头望明月\n低头思故乡', 'smart')

    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({
      text: '床前明月光\n疑是地上霜\n举头望明月\n低头思故乡',
      preformatted: true,
    })
  })

  it('preserves all original line breaks when original mode is selected', () => {
    const blocks = textBlocksForDisplay('第一行\n第二行\n\n下一段', 'original')

    expect(blocks.map(block => block.text).join('')).toBe('第一行\n第二行\n\n下一段')
    expect(blocks.every(block => block.preformatted)).toBe(true)
  })

  it('keeps leading indentation in original and smart preformatted text', () => {
    const source = '  const answer = 42\n  console.log(answer)'

    expect(textBlocksForDisplay(source, 'original')[0].text).toBe(source)
    expect(textBlocksForDisplay(source, 'smart')[0]).toMatchObject({ text: source, preformatted: true })
  })

  it('compacts prose files that put a blank line after every sentence', () => {
    const source = Array.from({ length: 12 }, (_, index) => `这是第${index + 1}句用于回归测试的完整正文。`).join('\n\n')
    const blocks = textBlocksForDisplay(source, 'smart')

    expect(blocks.length).toBeLessThan(12)
    expect(blocks.map(block => block.text).join('')).toContain('这是第1句用于回归测试的完整正文。这是第2句')
  })

  it('splits very long prose into bounded continuation blocks', () => {
    const blocks = textBlocksForDisplay('长'.repeat(7500), 'smart')

    expect(blocks).toHaveLength(3)
    expect(blocks[0].continuation).toBe(false)
    expect(blocks[1].continuation).toBe(true)
    expect(Math.max(...blocks.map(block => block.text.length))).toBeLessThanOrEqual(3600)
  })
})
