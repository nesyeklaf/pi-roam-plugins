/** In a saved page, in place of Elanor's Markdown parts (Pi Roam's own on its pages): Pele draws a diagram, code is plain. */
import { useMemo, type ReactNode } from 'react'

type DiagramApi = { render(source: string): { svg: string } }

export function Diagram({ source }: { source: string; label?: string }): ReactNode {
  const svg = useMemo(() => {
    const api = (window as unknown as { __GenuiAssets__?: { mermaid?: DiagramApi } }).__GenuiAssets__?.mermaid
    try {
      return api?.render(source).svg
    } catch {
      return undefined
    }
  }, [source])
  return svg === undefined || /<script|[\s"']on[a-z]+\s*=|javascript:/i.test(svg)
    ? <pre data-state="source"><code>{source}</code></pre>
    : <div data-state="drawn" dangerouslySetInnerHTML={{ __html: svg }} />
}

export function CodeBlock({ code }: { code: string; language: string | null; open: boolean }): ReactNode {
  return <pre data-code-snippet=""><code>{code}</code></pre>
}
