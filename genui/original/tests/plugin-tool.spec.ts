// The render_ui tool definition: schema shape, execute behavior (guard-backed
// repair + caps), and the presentation projections (call/result cards + meta
// spec for the browser toolview).
import { describe, expect, it, vi } from 'vitest'
import { createValidateDshUiTool } from './helpers/validate-tool.ts'
import { GENUI_LIMITS } from '../src/client/genui-runtime/index.ts'
import { processGenuiSpec } from '../src/client/guard.ts'


const text = (content: string) => ({ type: 'text', content })

describe('validated fence delivery', () => {
  it('returns an exact validated JSON body when native projection is unavailable', async () => {
    const spec = { computed: [{ id: 'total', expr: 'people*30+60' }], items: [
      { type: 'input', id: 'people', inputType: 'number', value: '8' },
      { type: 'stat', label: '合计', value: '{{total}}' },
    ] }
    const value = String(await createValidateDshUiTool().execute({ spec }))
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('native_fence_json:')
    const body = value.split('validated_json:\n```\n')[1]?.split('\n```')[0]
    expect(body).toBeDefined()
    expect(JSON.parse(body!)).toEqual(processGenuiSpec(spec).spec)
  })

  it('blocks the table placeholder from the real-model failure before delivery', async () => {
    const value = String(await createValidateDshUiTool().execute({ spec: {
      items: [{ type: 'input', id: 'people', value: '8' }, { type: 'table', columns: ['人数'], rows: [['{{people}} 人']] }],
    } }))
    expect(value).toContain("references unknown computed field 'people'")
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('validated_json:')
  })
})

describe('validate_dsh_ui tool', () => {
  const vtool = createValidateDshUiTool()


  it('approves a valid fence body (string or object)', async () => {
    const good = '{"title":"x","items":[{"type":"text","content":"好"}]}'
    expect(String(await vtool.execute({ spec: good }))).toContain('status=valid')
    expect(String(await vtool.execute({ spec: JSON.parse(good) }))).toContain('status=valid')
  })

  it.each([
    { type: 'list', title: '标题', items: [{ title: '条目', desc: '正文' }] },
    { type: 'chart', kind: 'bars', title: '标题', data: [{ label: 'A', value: 1 }] },
  ])('requires correction of an unsupported %s field before emitting', async node => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('warning=unknown_field path="items[0].title"')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('next=emit_fence')
  })

  it('does not green-light an unknown field after repairing JSON', async () => {
    const value = String(await vtool.execute({ spec: '{"items":[{"type":"text","content":"正文","extra":true,}],}' }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('warning=unknown_field path="items[0].extra"')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('next=emit_repaired_fence')
  })

  it('accepts correctly escaped quotes in supported components', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'text', content: '含有 "引号" 的正文' },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('warning=unknown_field')
  })

  it('reports fenced code and Markdown table in canonical inline content', async () => {
    const value = String(await vtool.execute({ spec: JSON.stringify({ items: [
      { type: 'callout', tone: 'error', title: '围栏', content: '因为：```score = 1 - 0.05 × level ```于是照建不误' },
      { type: 'callout', tone: 'info', title: '表格', content: '| 配置 | 级数 |\n|---|---|\n| 破例版 | 887 |' },
    ] }) }))
    expect(value).toContain('status=valid')
    expect(value).toContain('rendered=2')
    expect(value).toContain('warning=block_markdown path=items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].content kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')

    const corrected = String(await vtool.execute({ spec: { items: [
      { type: 'code', code: 'score = 1 - 0.05 × level' },
      { type: 'table', columns: ['配置', '级数'], rows: [['破例版', '887']] },
    ] } }))
    expect(corrected).toContain('status=valid')
    expect(corrected).toContain('next=emit_fence')
    expect(corrected).not.toContain('warning=block_markdown')
  })

  it('reports canonical aliases and nested component paths', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'callout', desc: '```alias```' },
      { type: 'tabs', tabs: [{ label: '页', items: [{ type: 'text', content: '~~~nested~~~' }] }] },
      { type: 'table', columns: ['列'], rows: [['值']], details: [[{ type: 'keyvalue', pairs: [{ key: '键', value: 'a | b\n---|---' }] }]] },
    ] } }))
    expect(value).toContain('warning=block_markdown path=items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].tabs[0].items[0].content kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[2].details[0][0].pairs[0].value kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')
  })

  it('checks visible labels and table cells without scanning input values', async () => {
    const value = String(await vtool.execute({ spec: { title: '```标题```', items: [
      { type: 'button', label: '~~~操作~~~', action: '```raw```' },
      { type: 'table', columns: ['列'], rows: [['a | b\n---|---']] },
      { type: 'input', label: '输入', value: '```raw```', placeholder: '```raw```' },
    ] } }))
    expect(value).toContain('warning=block_markdown path=title kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[0].label kind=fenced_code replacement=code')
    expect(value).toContain('warning=block_markdown path=items[1].rows[0][0] kind=markdown_table replacement=table')
    expect(value.match(/warning=block_markdown/g)).toHaveLength(3)
  })

  it('ignores index cell content unless a detail toggle displays it', async () => {
    const ignored = String(await vtool.execute({ spec: { items: [{
      type: 'table', columns: ['序号'], types: ['index'], rows: [['```ignored```']],
    }] } }))
    expect(ignored).toContain('status=valid')
    expect(ignored).toContain('next=emit_fence')
    expect(ignored).not.toContain('warning=block_markdown')

    const visible = String(await vtool.execute({ spec: { items: [{
      type: 'table', columns: ['序号'], types: ['index'], rows: [['```visible```']],
      details: [[{ type: 'text', content: '说明' }]],
    }] } }))
    expect(visible).toContain('warning=block_markdown path=items[0].rows[0][0] kind=fenced_code replacement=code')
    expect(visible).toContain('next=fix_and_revalidate')
  })

  it('keeps raw-content data and ordinary pipes free of block Markdown warnings', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'code', code: '```js\nfoo()\n```' },
      { type: 'mermaid', code: 'graph TD\nA --> B' },
      { type: 'copy', text: '```foo```' },
      { type: 'diff', diffs: [{ path: 'a.ts', oldText: '```old```', newText: '```new```' }] },
      { type: 'json', value: { type: 'text', content: '```data```' } },
      { type: 'echart', option: { type: 'text', content: '```data```' } },
      { type: 'text', content: 'foo | bar' },
      { type: 'text', content: 'A | B\n普通第二行' },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('warning=block_markdown')
  })

  it('keeps chart category labels free of block Markdown warnings', async () => {
    const value = String(await vtool.execute({ spec: { items: [
      { type: 'chart', data: [
        { label: '版本 ```alpha```', value: 1 },
        { label: 'A | B\n---|---', value: 2 },
      ] },
      { type: 'chart', kind: 'line', series: [{ label: '版本', data: [
        { label: '~~~alpha~~~', value: 1 },
        { label: 'A | B\n---|---', value: 2 },
      ] }] },
    ] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('next=emit_fence')
    expect(value).not.toContain('warning=block_markdown')

    const seriesLabel = String(await vtool.execute({ spec: { items: [
      { type: 'chart', series: [{ label: '```series```', data: [{ label: '```category```', value: 1 }] }] },
    ] } }))
    expect(seriesLabel).toContain('warning=block_markdown path=items[0].series[0].label kind=fenced_code replacement=code')
    expect(seriesLabel.match(/warning=block_markdown/g)).toHaveLength(1)
  })

  it('requires content changes after repairing JSON with block Markdown', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"callout","content":"| A | B |\\n|---|---|\\n| x | y |"},],}',
    }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('warning=block_markdown path=items[0].content kind=markdown_table replacement=table')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).not.toContain('next=emit_repaired_fence')
    expect(value).toContain('repaired_json:')
  })

  it('warns when declared components were silently dropped (issue #42)', async () => {
    // The table has no recognizable rows/columns at all: repair drops it and
    // the tool must not green-light a half-empty tree.
    const dropping = '{"items":[{"type":"table","columns":{},"rows":42},{"type":"text","content":"好"}]}'
    const value = String(await vtool.execute({ spec: dropping }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('declared=2')
    expect(value).toContain('rendered=1')
    // #163 follow-up: the dropped node is named with its position and type
    // instead of only the aggregate count.
    expect(value).toContain('node=items[0]')
    expect(value).toContain('type=table')
  })

  it.each([
    // Real-session samples (2 sessions, 62 fences): the model names the field
    // by intent and the alias registry adopts it. Asserting the whole
    // validate verdict — not just the warning — pins the load-bearing claim:
    // these bodies now RENDER, so the fence cannot degrade to raw JSON.
    [{ type: 'keyvalue', items: [{ key: 'a', value: 'b' }] }, { type: 'keyvalue', pairs: [{ key: 'a', value: 'b' }] }],
    [{ type: 'callout', text: 'hello' }, { type: 'callout', content: 'hello' }],
    [{ type: 'callout', body: 'hello' }, { type: 'callout', content: 'hello' }],
    [{ type: 'code', content: 'x = 1' }, { type: 'code', code: 'x = 1' }],
    [{ type: 'mermaid', content: 'flowchart TD\n A-->B' }, { type: 'mermaid', code: 'flowchart TD\n A-->B' }],
    [{ type: 'svg', text: '<svg/>' }, { type: 'svg', code: '<svg/>' }],
    [{ type: 'copy', content: 'x = 1' }, { type: 'copy', text: 'x = 1' }],
    [{ type: 'image', url: 'https://example.com/a.png' }, { type: 'image', src: 'https://example.com/a.png' }],
  ])('adopts the model field name for %j instead of dropping the node', async (node, canonical) => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=valid')
    expect(value).toContain('warning=alias_normalized')
    expect(value).toContain('next=emit_fence')
    expect(processGenuiSpec({ items: [node] }).repaired?.items).toEqual([canonical])
  })

  it('adopts quiz title/choices and still grades against string options', async () => {
    const node = { type: 'quiz', title: '问题', choices: ['甲', '乙'] }
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=valid')
    // quiz repair canonicalizes options into `{label}` records (correctness
    // lives per option), so the claim under test is the adopted field names.
    expect(processGenuiSpec({ items: [node] }).repaired?.items).toEqual([
      { type: 'quiz', question: '问题', options: [{ label: '甲' }, { label: '乙' }] },
    ])
  })

  it('drops malformed tables but explains the columns/rows contract', async () => {
    // Filtering still matters: a non-2D body is not a table we can rescue.
    const value = String(await vtool.execute({ spec: '{"items":[{"type":"table","rows":42}]}' }))
    expect(value).toContain('status=invalid')
    expect(value).toContain("items[0]: type 'table' requires rows (array)")
  })

  it.each([
    [{ type: 'keyvalue', pairs: 'k=v' }, 'items[0]: type \'keyvalue\' requires pairs (array)'],
    [{ type: 'diff', items: [{ text: 'x' }] }, 'items[0].diffs[0]: requires path (a string)'],
    [{ type: 'table', columns: {}, rows: 42 }, "items[0]: type 'table' requires columns (array)"],
  ])('keeps field errors when invalid components are dropped: %j', async (node, field) => {
    const value = String(await vtool.execute({ spec: { items: [node] } }))
    expect(value).toContain('status=invalid')
    expect(value).toContain(field)
  })

  it('reports native drop counts without counting opaque custom nodes', async () => {
    const value = String(await vtool.execute({ spec: {
      items: [{ type: 'image', src: 'javascript:blocked' }, { type: 'custom-widget' }],
    } }))
    expect(value).toContain('declared=1')
    expect(value).toContain('rendered=0')
    expect(value).toContain('dropped=1')
  })

  it('names each dropped node, its type, what it wrote, and what is missing', async () => {
    // A healthy sibling must NOT be reported as dropped, and the dropped node
    // must be named with the field it actually wrote — the aggregate count
    // alone left the model guessing which component was broken.
    const value = String(await vtool.execute({ spec: {
      items: [{ type: 'callout', title: '只有标题' }, { type: 'text', content: '好' }],
    } }))
    expect(value).toContain('[genui-validation]')
    expect(value).toContain('next=fix_and_revalidate')
    expect(value).toContain('node=items[0]')
    expect(value).toContain('type=callout')
    expect(value).toContain('error=missing_required_field')
    expect(value).toContain('field=content')
    expect(value).toContain('written=title')
    expect(value).toContain('reply_language=conversation')
    expect(value).not.toContain('验证未通过')
    expect(value).not.toContain('请修正')
    expect(value).not.toContain('node=items[1]')

    // A node nested in a container keeps its full path.
    const nested = String(await vtool.execute({ spec: {
      items: [{ type: 'grid', cols: 2, items: [{ type: 'table', rows: 42 }] }],
    } }))
    expect(nested).toContain('node=items[0].items[0]')
    expect(nested).toContain('type=table')
    expect(nested).toContain('field=columns')
  })

  it('reports the chart kind contract and field-level data errors', async () => {
    const value = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          variant: 'line',
          kind: 'area',
          data: [{ label: 1, value: Number.NaN }],
        }],
      },
    }))
    expect(value).toContain('error=invalid_chart_fields')
    expect(value).toContain('items[0].variant is unsupported; use kind')
    expect(value).toContain('items[0].kind must be bars, line, or donut')
    expect(value).toContain('items[0].data[0].label must be a string')
    expect(value).toContain('items[0].data[0].value must be a finite number')
  })

  it('rejects line/donut series and empty chart collections before rendering', async () => {
    // v3: line charts accept series; donut does not.
    const line = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          kind: 'line',
          series: [{ label: 'A', data: [{ label: '周一', value: 128 }] }],
        }],
      },
    }))
    expect(line).toContain('status=valid')
    const donut = String(await vtool.execute({
      spec: {
        items: [{ type: 'chart', kind: 'donut', series: [{ label: 'A', data: [{ label: 'X', value: 1 }] }] }],
      },
    }))
    expect(donut).toContain('items[0].series is only supported for bars and line')

    const empty = String(await vtool.execute({
      spec: {
        items: [{
          type: 'chart',
          data: [],
          series: [{ label: 'A', data: [] }],
        }],
      },
    }))
    // `data: []` is legal for grouped bars (points live in series), so only
    // the truly empty series is reported — the chart is still rejected.
    expect(empty).toContain('items[0].series[0].data must not be empty')
    expect(empty).not.toContain('items[0].data must not be empty')

    const emptyPlain = String(await vtool.execute({
      spec: { items: [{ type: 'chart', data: [] }] },
    }))
    expect(emptyPlain).toContain('items[0].data must not be empty')

    const emptySeries = String(await vtool.execute({
      spec: { items: [{ type: 'chart', series: [] }] },
    }))
    expect(emptySeries).toContain('items[0].series must not be empty')
  })

  it('keeps chart field validation after repairing fence JSON syntax', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"chart","variant":"line","data":[{"label":"周一","value":128}],}],}',
    }))
    expect(value).toContain('error=invalid_chart_fields')
    expect(value).toContain('items[0].variant is unsupported; use kind')
    expect(value).not.toContain('next=emit_repaired_fence')
  })

  it('allows unknown chart extension fields but native repair ignores them', async () => {
    const raw = {
      items: [{
        type: 'chart',
        kind: 'line',
        data: [{ label: '周一', value: 128, extension: true }],
        extension: { owner: 'another-plugin' },
      }],
    }
    const value = String(await vtool.execute({ spec: raw }))
    expect(value).toContain('status=valid')
    const meta = processGenuiSpec(raw).spec as unknown as {
      items: Array<Record<string, unknown> & { data?: Array<Record<string, unknown>> }>
    }
    expect(meta.items[0]).not.toHaveProperty('extension')
    expect(meta.items[0]!.data?.[0]).not.toHaveProperty('extension')
  })

  it('stays green when object-shaped tables heal instead of dropping', async () => {
    const healed = '{"items":[{"type":"table","columns":[{"title":"a","key":"k"}],"data":[{"k":"v"}]}]}'
    const value = String(await vtool.execute({ spec: healed }))
    expect(value).toContain('status=valid')
  })

  it('does not mistake file-tree children for dropped components', async () => {
    const tree = '{"items":[{"type":"file-tree","items":[{"name":"src","type":"dir","children":[{"name":"a.ts","type":"file"}]}]}]}'
    const value = String(await vtool.execute({ spec: tree }))
    expect(value).toContain('status=valid')
  })

  it('reports parse failures with position and bracket counts', async () => {
    // The real-world failure: rows-array `]` emitted as `}` (stray closer).
    const bad = '{"title":"x","items":[{"type":"table","columns":["a"],"rows":[["1"]}]}]}]}'
    const value = String(await vtool.execute({ spec: bad }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('error=invalid_json')
    // Bracket-count diagnostic points at the stray `}`.
    expect(value).toContain('brackets_open=')
    expect(value).toContain('braces_close=')
    // Repairable: the reply hands the model the fixed JSON instead of
    // asking it to re-author the fix by hand.
    expect(value).toContain('repair=applied')
    const match = /```\n([\s\S]*)\n```/.exec(value)
    expect(match).not.toBeNull()
    expect(() => JSON.parse(match![1]!)).not.toThrow()
  })

  it('rejects JSON that parses but is not a GenUI spec', async () => {
    const value = String(await vtool.execute({ spec: '{"a":1}' }))
    expect(value).toContain('status=invalid')
    expect(value).toContain('items')
  })


  it('reports MISSING closers in the right direction (缺 not 多)', async () => {
    const value = String(await vtool.execute({ spec: '{"items": [{"type": "text"' }))
    expect(value).toContain('brace_delta=2')
    expect(value).toContain('brace_action=add:2')
  })

  it('reports EXTRA closers in the right direction (多 not 缺)', async () => {
    const value = String(await vtool.execute({ spec: '{"items": []}}' }))
    expect(value).toContain('brace_delta=-1')
    expect(value).toContain('brace_action=remove:1')
  })

  it('counts nodes inside tabs like the panel fold does', async () => {
    const spec = {
      items: [{ type: 'tabs', tabs: [
        { label: 'A', items: [text('a1'), text('a2')] },
        { label: 'B', items: [text('b1')] },
      ] }],
    }
    // 1 tabs node + 3 inner nodes = 4 (the old local counter said 1).
    const vv = String(await vtool.execute({ spec: JSON.stringify(spec) }))
    expect(vv).toContain('rendered=4')
  })

  it('returns the AUTO-REPAIRED JSON when the body is repairable', async () => {
    // trailing comma + missing closing brackets — tier-1/tier-2 heal it.
    const bad = '{"items":[{"type":"text","content":"你好"},],'
    const value = String(await vtool.execute({ spec: bad }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('next=emit_repaired_fence')
    // the repaired body appears verbatim and parses
    const match = /```\n([\s\S]*)\n```/.exec(value)
    expect(match).not.toBeNull()
    const repaired = match![1]!
    expect(() => JSON.parse(repaired)).not.toThrow()
    expect(repaired).toContain('"content":"你好"')
    expect(repaired).not.toMatch(/,\]/)
  })

  it('returns repaired JSON with a literal Windows path (issue #467)', async () => {
    const raw = String.raw`{"title":"stm32 资料\参考手册\ 现在的内容","items":[{"type":"list","items":["a"]}]}`
    const value = String(await vtool.execute({ spec: raw }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('next=emit_repaired_fence')
    const match = /```\n([\s\S]*?)\n```/.exec(value)
    expect(match).not.toBeNull()
    expect(JSON.parse(match![1]!).title).toBe(String.raw`stm32 资料\参考手册\ 现在的内容`)
  })

  it('keeps process warnings when repaired JSON becomes valid', async () => {
    const value = String(await vtool.execute({
      spec: '{"items":[{"type":"text","text":"legacy","content":"canonical","extension":true},],}',
    }))
    expect(value).toContain('repair=applied')
    expect(value).toContain('items[0].text')
    expect(value).toContain('warning=alias_ignored')
    expect(value).toContain('items[0].extension')
  })

  it('keeps the diagnostics-only reply when the body cannot be repaired', async () => {
    const value = String(await vtool.execute({ spec: '{"items": [{"type": "tex' }))
    // repairable in theory, but the result is not a valid spec (missing content) — wait:
    // this one IS completable but the spec has no valid nodes; assert the no-auto-repair path:
    const bad = '{"title": "x", garbage'
    const v2 = String(await vtool.execute({ spec: bad }))
    expect(v2).toContain('repair=failed')
    expect(v2).toMatch(/likely_causes=.*unescaped_backslash/)
  })
})
