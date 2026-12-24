/**
 * The check behind the agents' `validate` tool: whether the JSON text of a ```dsh-ui fence draws, and when it doesn't
 * WHERE it breaks and WHAT is likely wrong, with the repaired text when the breakage can be repaired. The text protocol
 * (`[genui-validation]`, `next=…`) is the original `validate_dsh_ui` tool's; Pi Roam's tool also gives its parts.
 *
 * Purely local: no model, no network, no DOM.
 * @module @changfenhuang/dsh-genui/plugin/validate
 */
import { processGenuiSpec } from '../client/guard.ts'
import type { GenuiProcessResult } from '../client/guard.ts'
import type { GenuiSpec } from '../client/spec.ts'
import { completeFenceJson } from '../shared/fence-repair.ts'
import { droppedNodeFailure } from './genui-diagnostic.ts'
import { collectInlineContentWarnings } from './inline-content-diagnostic.ts'

/** What a check answers: its report for the model, and the JSON to put in the fence when it may go out. */
export interface FenceCheck {
  readonly report: string
  /** What to do next: `emit_fence`, `emit_repaired_fence`, `fix_and_revalidate` or `provide_spec`. */
  readonly next: string
  /** The exact JSON to put in the fence: only when it may be sent as it is. */
  readonly json?: string
}

/** Wrap model-facing validation fields in the stable GenUI protocol envelope. */
function validationProtocol(lines: string[]): string {
  return ['[genui-validation]', ...lines, 'reply_language=conversation'].join('\n')
}

/** Render process diagnostics as stable model-facing warning fields. */
function formatProcessWarnings(processed: GenuiProcessResult): string[] {
  return processed.warnings.map(warning => {
    if (warning.kind === 'alias' && warning.canonical !== undefined) {
      const separator = warning.path.lastIndexOf('.')
      const canonicalPath = `${separator < 0 ? '' : warning.path.slice(0, separator + 1)}${warning.canonical}`
      return warning.message.includes('ignored')
        ? `warning=alias_ignored path=${warning.path} canonical=${canonicalPath}`
        : `warning=alias_normalized path=${warning.path} canonical=${canonicalPath}`
    }
    if (warning.kind === 'unknown-field') {
      return `warning=unknown_field path=${JSON.stringify(warning.path)} detail=${JSON.stringify(warning.message)}`
    }
    if (warning.kind === 'truncated') {
      return `warning=policy_truncated path=${JSON.stringify(warning.path)} detail=${JSON.stringify(warning.message)}`
    }
    return `warning=process detail=${JSON.stringify(warning.message)}`
  })
}

/** 将行内字段的块级 Markdown 诊断写入稳定的验证协议。 */
function formatInlineContentWarnings(spec: GenuiSpec): string[] {
  return collectInlineContentWarnings(spec).map(warning =>
    `warning=block_markdown path=${warning.path} kind=${warning.kind} replacement=${warning.replacement}`)
}

/** Format chart-specific process errors while keeping other schema errors generic. */
function formatProcessFailure(processed: GenuiProcessResult): string | undefined {
  const chartErrors = processed.errors.filter(error => /(?:variant is unsupported|kind must be bars, line, or donut|requires data or series|(?:data|series) is required for|(?:\.data|\.series)(?:\[\d+\])?(?:\.(?:data|label|value|color))? must|series is only supported for bars)/.test(error))
  return chartErrors.length === 0 ? undefined : validationProtocol([
    'status=invalid',
    'error=invalid_chart_fields',
    ...chartErrors.map(error => `diagnostic=${JSON.stringify(error)}`),
    'next=fix_and_revalidate',
  ])
}

/** Count structural brackets outside string literals. */
function bracketCounts(raw: string): { '{': number; '}': number; '[': number; ']': number } {
  const counts = { '{': 0, '}': 0, '[': 0, ']': 0 }
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (escaped) {
      escaped = false
      continue
    }
    if (inString) {
      if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') counts['{'] += 1
    else if (ch === '}') counts['}'] += 1
    else if (ch === '[') counts['['] += 1
    else if (ch === ']') counts[']'] += 1
  }
  return counts
}

/** Return stable structural count fields for an invalid JSON body. */
function bracketDiagnostic(raw: string): string[] {
  const c = bracketCounts(raw)
  const fields = [`braces_open=${c['{']}`, `braces_close=${c['}']}`, `brackets_open=${c['[']}`, `brackets_close=${c[']']}`]
  if (c['{'] !== c['}']) {
    const d = c['{'] - c['}']
    fields.push(`brace_delta=${d}`, `brace_action=${d > 0 ? `add:${d}` : `remove:${-d}`}`)
  }
  if (c['['] !== c[']']) {
    const d = c['['] - c[']']
    fields.push(`bracket_delta=${d}`, `bracket_action=${d > 0 ? `add:${d}` : `remove:${-d}`}`)
  }
  return fields
}

const COMMON_CAUSES = 'likely_causes=unbalanced_delimiters,unescaped_quote,trailing_comma,unterminated_string,unescaped_backslash'

/** Check the JSON text of a fence's body before it is sent. */
export function checkFence(raw: string): FenceCheck {
  const report = checkText(raw)
  const next = /^next=(\S+)$/m.exec(report)?.[1] ?? 'fix_and_revalidate'
  const json = /\n(?:validated|repaired)_json:\n```\n([^]*)\n```$/.exec(report)?.[1]
  return { report, next, ...(json === undefined || !next.startsWith('emit') ? {} : { json }) }
}

function checkText(raw: string): string {
  if (raw.trim() === '') {
    return validationProtocol(['status=invalid', 'error=missing_spec', 'next=provide_spec'])
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error)
    // Pre-emission, both repair tiers are safe (no streaming half exists
    // in a validation call). When the repair succeeds, hand the model the
    // FIXED JSON instead of asking it to re-author the fix — re-writing
    // the whole fence by hand is where the next typo comes from.
    const repaired = completeFenceJson(raw)
    if (repaired?.unconsumedText !== undefined) {
      return validationProtocol([
        'status=invalid', 'error=unconsumed_content', ...bracketDiagnostic(raw),
        'required=close_fence_before_following_content',
        'preserve_unconsumed_content=true', 'next=fix_and_revalidate',
      ])
    }
    if (repaired !== null) {
      const repairedValue = JSON.parse(repaired.text) as unknown
      const processed = processGenuiSpec(repairedValue)
      const chartFailure = formatProcessFailure(processed)
      if (chartFailure !== undefined) return chartFailure
      if (processed.spec !== null && processed.errors.length === 0) {
        const warnings = formatProcessWarnings(processed)
        const inlineWarnings = formatInlineContentWarnings(processed.spec)
        const requiresCorrection = inlineWarnings.length > 0 || processed.warnings.some(warning => warning.kind === 'unknown-field')
        return `${validationProtocol([
          'status=invalid',
          'error=invalid_json',
          `detail=${JSON.stringify(detail)}`,
          ...bracketDiagnostic(raw),
          ...warnings,
          ...inlineWarnings,
          'repair=applied',
          `repair_count=${repaired.repairs}`,
          requiresCorrection ? 'next=fix_and_revalidate' : 'next=emit_repaired_fence',
        ])}\nrepaired_json:\n\`\`\`\n${repaired.text}\n\`\`\``
      }
    }
    return validationProtocol([
      'status=invalid',
      'error=invalid_json',
      `detail=${JSON.stringify(detail)}`,
      ...bracketDiagnostic(raw),
      'repair=failed',
      COMMON_CAUSES,
      'next=fix_and_revalidate',
    ])
  }
  const processed = processGenuiSpec(parsed)
  const chartFailure = formatProcessFailure(processed)
  if (chartFailure !== undefined) return chartFailure
  if (processed.spec === null || processed.errors.length > 0) {
    const dropped = droppedNodeFailure(processed, parsed)
    return dropped === undefined
      ? validationProtocol([
        'status=invalid',
        'error=invalid_spec',
        ...(processed.errors.length === 0
          ? ['required=items', 'node_types=whitelist']
          : processed.errors.map(error => `diagnostic=${JSON.stringify(error)}`)),
        'next=fix_and_revalidate',
      ])
      : validationProtocol(['status=invalid', ...dropped, 'next=fix_and_revalidate'])
  }
  const warnings = formatProcessWarnings(processed)
  const inlineWarnings = formatInlineContentWarnings(processed.spec)
  const requiresCorrection = inlineWarnings.length > 0 || processed.warnings.some(warning => warning.kind === 'unknown-field')
  const verdict = validationProtocol([
    'status=valid', `rendered=${processed.renderedCount}`, ...warnings, ...inlineWarnings,
    requiresCorrection ? 'next=fix_and_revalidate' : 'next=emit_fence',
  ])
  return requiresCorrection
    ? verdict
    : `${verdict}\nvalidated_json:\n\`\`\`\n${JSON.stringify(processed.spec)}\n\`\`\``
}
