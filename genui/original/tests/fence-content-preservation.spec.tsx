// #418: renderable JSON must not authorize hiding the rest of the reply.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, waitFor } from '@testing-library/react'
import { resolveFence } from '../src/shared/fence-resolve.ts'
import { completeFenceJson } from '../src/shared/fence-repair.ts'
import { createValidateDshUiTool } from './helpers/validate-tool.ts'
import { renderResolvedFenceNode } from '../src/client/fence-render.tsx'

const spec = '{"items":[{"type":"callout","content":"闭包保留外部变量的访问能力"}]}'
const explanation = '这里还需要解释：函数返回后，内部函数依然通过词法环境访问 count。';
afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.restoreAllMocks() })


it.each([
  spec,
  '[{"type":"text","content":"quoted } ] and \\\"word\\\""}]',
  '{"items":[{"type":"text","content":"say "hello" now"}]}',
  '{"items":[{"type":"text",["content"]:"text"}]}',
])('refuses a lossy validator replacement: %s', async root => {
  const raw = `${root}\n${explanation}\n<script>window.tailExecuted=true</script>`
  expect(completeFenceJson(raw)?.unconsumedText).toContain(explanation)
  const resolution = resolveFence(raw, { settled: true })
  expect(resolution.spec).toBeNull()
  expect(resolution.unconsumedText).toContain(explanation)
  const result = String(await createValidateDshUiTool().execute({ spec: raw }))
  expect(result).toContain('error=unconsumed_content')
  expect(result).toContain('preserve_unconsumed_content=true')
  expect(result).not.toContain('repaired_json:')
  expect(result).not.toContain('next=emit_repaired_fence')
})

it('does not publish or export a panel whose tail would be hidden', () => {
  const raw = spec.replace('{"items"', '{"panel":true,"items"') + explanation
  expect(renderResolvedFenceNode(raw, 'panel', {
    sessionId: 's', source: { id: 'sample', order: [1, 0, 0] },
  })).toBeNull()
})
