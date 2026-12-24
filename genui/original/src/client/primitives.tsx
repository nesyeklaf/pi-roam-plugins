/**
 * Pi Roam's stand-ins for the DSH primitives the renderer was written against: code in Elanor's code block (coloured by
 * the page's highlighter), a line diff and a collapsible JSON tree. Same props as DSH's, so the blocks stay unchanged.
 */
import { CodeBlock as ElanorCodeBlock } from '@earendil-works/elanor-markdown/react'
import { useMemo, useState, type ReactNode } from 'react'
import css from './primitives.module.css'

export interface DiffBlockLabels {
  copy: string
  copied: string
  codeLabel: string
  wrapLabel: string
  unwrapLabel: string
  collapseAria: string
  expandAria: (hidden: number) => string
  collapse: string
  expand: (hidden: number) => string
  files: (count: number) => string
}

export interface JsonTreeLabels {
  copyValue: string
  copyJson: string
  copyPath: string
  copyPrettyJson: string
  copyCompactJson: string
  copied: string
  copyFailed: string
  collapseNode: string
  expandNode: string
  copyButtonTitle: (action: string) => string
}

/** A code block with its copy button; a last line break is no line of its own. */
export function CodeBlock({ code, lang }: { code: string; lang?: string | undefined; copyLabel?: string; copiedLabel?: string }): ReactNode {
  const text = code.endsWith('\n') ? code.slice(0, -1) : code
  return <ElanorCodeBlock code={text} language={lang === undefined || lang === '' || lang === 'dsh-ui' ? null : lang} open={false} />
}

export interface DiffFile { path: string; oldText?: string | null; newText?: string }

export interface DiffLine { kind: 'same' | 'add' | 'del'; text: string; before?: number; after?: number }

/** Above this many cell comparisons the changed middle shows as one removed and one added block. */
const MAX_CELLS = 400_000

/** The lines of `after` against `before`: a longest common subsequence over what differs between the equal ends. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === '' ? [] : after.replace(/\n$/, '').split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
  const x = a.slice(start, a.length - end)
  const y = b.slice(start, b.length - end)
  const middle: DiffLine[] = []
  const table = x.length * y.length > MAX_CELLS ? undefined : commonLengths(x, y)
  let i = 0
  let j = 0
  while (i < x.length || j < y.length) {
    if (table !== undefined && i < x.length && j < y.length && x[i] === y[j]) {
      middle.push({ kind: 'same', text: x[i]!, before: start + i + 1, after: start + j + 1 })
      i += 1
      j += 1
    } else if (i < x.length && (j >= y.length || table === undefined || table[i + 1]![j]! >= table[i]![j + 1]!)) {
      middle.push({ kind: 'del', text: x[i]!, before: start + i + 1 })
      i += 1
    } else {
      middle.push({ kind: 'add', text: y[j]!, after: start + j + 1 })
      j += 1
    }
  }
  const same = (index: number, shift: number): DiffLine => ({ kind: 'same', text: a[index]!, before: index + 1, after: index + 1 + shift })
  return [
    ...a.slice(0, start).map((_, index) => same(index, 0)),
    ...middle,
    ...a.slice(a.length - end).map((_, index) => same(a.length - end + index, b.length - a.length)),
  ]
}

function commonLengths(x: readonly string[], y: readonly string[]): Uint32Array[] {
  const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1))
  for (let i = x.length - 1; i >= 0; i -= 1) {
    for (let j = y.length - 1; j >= 0; j -= 1) {
      table[i]![j] = x[i] === y[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  return table
}

/** Unchanged lines kept around a change. */
const CONTEXT = 3
/** Lines a file shows before the rest folds. */
const FOLD_AT = 40

type DiffRow = DiffLine | { kind: 'gap' }

/** `lines` without the unchanged stretches further than `CONTEXT` from a change. */
function hunks(lines: readonly DiffLine[]): DiffRow[] {
  const near = new Uint8Array(lines.length)
  lines.forEach((line, index) => {
    if (line.kind === 'same') return
    near.fill(1, Math.max(0, index - CONTEXT), Math.min(lines.length, index + CONTEXT + 1))
  })
  const rows: DiffRow[] = []
  lines.forEach((line, index) => {
    if (near[index] === 1) rows.push(line)
    else if (rows.at(-1)?.kind !== 'gap') rows.push({ kind: 'gap' })
  })
  return rows
}

const SIGN = { same: ' ', add: '+', del: '−' } as const

/** Files changed, each as its changed lines with a little around them. */
export function DiffBlock({ diffs, labels }: { diffs: DiffFile[]; labels?: DiffBlockLabels }): ReactNode {
  return <div className={css.diffs}>{diffs.map((diff, index) => <DiffFileView key={`${diff.path}:${index}`} diff={diff} labels={labels} />)}</div>
}

function DiffFileView({ diff, labels }: { diff: DiffFile; labels: DiffBlockLabels | undefined }): ReactNode {
  const [whole, setWhole] = useState(false)
  const lines = useMemo(() => diffLines(diff.oldText ?? '', diff.newText ?? ''), [diff.oldText, diff.newText])
  const rows = useMemo(() => hunks(lines), [lines])
  const shown = whole ? rows : rows.slice(0, FOLD_AT)
  const hidden = rows.length - shown.length
  const count = (kind: DiffLine['kind']): number => lines.reduce((sum, line) => sum + (line.kind === kind ? 1 : 0), 0)
  return (
    <section className={css.diff} aria-label={diff.path}>
      <header className={css.diffHead}>
        <span className={css.diffPath}>{diff.path}</span>
        <span className={css.diffAdded}>+{count('add')}</span>
        <span className={css.diffRemoved}>−{count('del')}</span>
      </header>
      <div className={css.diffBody} tabIndex={0}>
        <div className={css.diffLines}>
          {shown.map((row, index) => row.kind === 'gap'
            ? <div key={index} className={css.diffGap}>⋯</div>
            : <div key={index} className={css.diffLine} data-diff={row.kind}>
              <span className={css.diffNumber} aria-hidden="true">{row.after ?? row.before}</span>
              <span className={css.diffSign}>{SIGN[row.kind]}</span>
              <span className={css.diffText}>{row.text === '' ? ' ' : row.text}</span>
            </div>)}
        </div>
      </div>
      {(hidden > 0 || whole) && rows.length > FOLD_AT && <button type="button" className={css.diffMore} onClick={() => setWhole(value => !value)}>
        {whole ? labels?.collapse ?? 'Collapse' : labels?.expand(hidden) ?? `${hidden} more lines`}
      </button>}
    </section>
  )
}

/** Entries a JSON node shows before the rest folds. */
const JSON_PAGE = 100

/** A JSON value as a tree whose branches fold, with a button copying all of it. */
export function JsonTree({ data, label, copyable, labels }: { data: object | unknown[]; label?: string; copyable?: boolean; labels?: JsonTreeLabels }): ReactNode {
  const [copied, setCopied] = useState(false)
  const copy = async (): Promise<void> => {
    if (!await writeClipboard(JSON.stringify(data, null, 2))) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }
  return (
    <section className={css.json}>
      {(label !== undefined || copyable === true) && <header className={css.jsonHead}>
        <span>{label ?? 'JSON'}</span>
        {copyable === true && <button type="button" className={css.jsonCopy} onClick={() => void copy()}>{copied ? labels?.copied ?? 'Copied' : labels?.copyJson ?? 'Copy JSON'}</button>}
      </header>}
      <div className={css.jsonBody}><JsonNode value={data} depth={0} /></div>
    </section>
  )
}

function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }): ReactNode {
  const branch = typeof value === 'object' && value !== null
  const [open, setOpen] = useState(depth < 2)
  const [shown, setShown] = useState(JSON_PAGE)
  const key = name === undefined ? null : <span className={css.jsonKey}>{name}: </span>
  if (!branch) return <div className={css.jsonRow}>{key}<span data-json={value === null ? 'null' : typeof value}>{JSON.stringify(value) ?? 'null'}</span></div>
  const list = Array.isArray(value)
  const entries = Object.entries(value)
  const [from, to] = list ? ['[', ']'] : ['{', '}']
  if (entries.length === 0) return <div className={css.jsonRow}>{key}{from}{to}</div>
  return (
    <div className={css.jsonBranch}>
      <button type="button" className={css.jsonToggle} aria-expanded={open} onClick={() => setOpen(now => !now)}>
        <span className={css.jsonMark} aria-hidden="true">{open ? '▾' : '▸'}</span>
        {key}{from}{open ? '' : `… ${entries.length} …${to}`}
      </button>
      {open && <>
        <div className={css.jsonChildren}>
          {entries.slice(0, shown).map(([child, inner]) => <JsonNode key={child} name={list ? undefined : child} value={inner} depth={depth + 1} />)}
          {entries.length > shown && <button type="button" className={css.jsonCopy} onClick={() => setShown(count => count + JSON_PAGE)}>+{entries.length - shown}</button>}
        </div>
        <div className={css.jsonRow}>{to}</div>
      </>}
    </div>
  )
}

/** Writes `text` to the clipboard; whether it did. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Not a secure context (a phone on the local network), or refused: the old command still works from a press.
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.insetInlineStart = '-9999px'
  document.body.appendChild(area)
  try {
    area.select()
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}
