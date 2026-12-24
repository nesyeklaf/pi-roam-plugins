// @vitest-environment jsdom
/** Pi Roam: the `mermaid` block over the page's diagram engine. */
import { MarkdownEnginesProvider, type MarkdownEngines } from '@earendil-works/elanor-markdown/react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GenuiBlock } from '../src/client/GenuiBlock.tsx'
import { setLocale } from '../src/client/i18n/index.ts'

beforeEach(() => setLocale('en'))
afterEach(() => { cleanup(); setLocale('zh') })

/** An engine drawing the sources `draws` takes. */
function engine(draws: (source: string) => boolean): MarkdownEngines & { seen: string[] } {
  const seen: string[] = []
  const draw = async (source: string): Promise<string | null> => {
    if (!seen.includes(source)) seen.push(source)
    return draws(source) ? '<svg xmlns="http://www.w3.org/2000/svg" width="10" viewBox="0 0 10 10"><title>Flow</title></svg>' : null
  }
  return { seen, diagram: { peek: () => undefined, draw } } as unknown as MarkdownEngines & { seen: string[] }
}

function show(code: string, engines: MarkdownEngines) {
  return render(<MarkdownEnginesProvider engines={engines}><GenuiBlock spec={{ items: [{ type: 'mermaid', code }] }} /></MarkdownEnginesProvider>)
}

const block = () => document.querySelector('[data-genui-mermaid]')?.getAttribute('data-genui-mermaid')

describe('mermaid', () => {
  it('draws, adding the header a source leaves out, and opens large', async () => {
    const engines = engine(source => source.startsWith('graph TD'))
    show('A --> B', engines)
    await waitFor(() => expect(block()).toBe('ready'))
    expect(engines.seen).toEqual(['graph TD\nA --> B'])
    fireEvent.click(screen.getByRole('button', { name: /open|zoom|enlarge/i }))
    await waitFor(() => expect(document.querySelector('dialog [data-genui-mermaid-surface] svg')).not.toBeNull())
  })

  it('tries a source that fails once more with its labels repaired', async () => {
    const engines = engine(source => source.includes('["two words"]'))
    show('graph TD\nA[two words] --> B', engines)
    await waitFor(() => expect(block()).toBe('ready'))
    expect(engines.seen).toHaveLength(2)
  })

  it('leaves the source and says so when nothing draws it', async () => {
    show('graph TD\nA --> B', engine(() => false))
    await waitFor(() => expect(block()).toBe('error'))
    expect(document.body.textContent).toContain('A --> B')
    expect(document.querySelector('dialog')).toBeNull()
  })
})
