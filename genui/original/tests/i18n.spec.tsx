// @vitest-environment jsdom
/**
 * i18n contract: dictionary completeness, locale resolution, the `t()` lookup
 * chain, and the fact that real UI surfaces actually render in the active
 * language (and re-render when it switches).
 *
 * The rest of the suite runs pinned to `zh` (see tests/setup.ts), which keeps
 * the pre-extraction Chinese wording under test. This file owns English and
 * the switching behaviour, and restores `zh` afterwards so suite order can
 * never leak a locale.
 */
import { cleanup, act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EN } from '../src/client/i18n/en.ts'
import { ZH } from '../src/client/i18n/zh.ts'
import {
  detectLocale,
  FALLBACK_LOCALE,
  getLocale,
  LOCALE_IDS,
  normalizeLocale,
  setLocale,
  t,
} from '../src/client/i18n/index.ts'
import { GenuiSkeleton } from '../src/client/blocks/skeleton.tsx'
import { PlotBlock } from '../src/client/PlotBlock.tsx'
import { validateGenuiSpec } from '../src/client/guard.ts'

afterEach(() => {
  cleanup()
  // Restore the suite-wide pin so test order cannot leak a locale.
  setLocale('zh')
})

describe('dictionary completeness', () => {
  it('zh covers exactly the English key set', () => {
    const en = Object.keys(EN).sort()
    const zh = Object.keys(ZH).sort()
    expect(zh).toEqual(en)
  })

  it('no dictionary entry is empty', () => {
    for (const id of LOCALE_IDS) {
      const dict = id === 'en' ? EN : ZH
      for (const [key, value] of Object.entries(dict)) {
        expect(String(value).trim(), `${id}:${key} is empty`).not.toBe('')
      }
    }
  })

  it('placeholders match between the two dictionaries', () => {
    const placeholders = (s: string): string[] => (s.match(/\{(\w+)\}/g) ?? []).sort()
    for (const key of Object.keys(EN) as Array<keyof typeof EN>) {
      expect(placeholders(ZH[key]), `placeholder mismatch on ${key}`)
        .toEqual(placeholders(EN[key]))
    }
  })


})

describe('locale resolution', () => {
  it('normalizes region and script subtags onto a shipped locale', () => {
    expect(normalizeLocale('zh-CN')).toBe('zh')
    expect(normalizeLocale('zh-Hant-TW')).toBe('zh')
    expect(normalizeLocale('en-GB')).toBe('en')
    expect(normalizeLocale('EN_us')).toBe('en')
  })

  it('rejects unshipped or malformed tags', () => {
    expect(normalizeLocale('fr')).toBeUndefined()
    expect(normalizeLocale('')).toBeUndefined()
    expect(normalizeLocale(undefined)).toBeUndefined()
    expect(normalizeLocale(null)).toBeUndefined()
  })

  it('falls back to English when the browser names no shipped language', () => {
    expect(FALLBACK_LOCALE).toBe('en')
    // jsdom's navigator reports en-US.
    expect(detectLocale()).toBe('en')
  })

  it('ignores an unknown tag instead of blanking the UI', () => {
    setLocale('zh')
    setLocale('fr')
    expect(getLocale()).toBe('zh')
  })
})

describe('action prompt', () => {
  // The relay prompt becomes a visible user message, so it must follow the
  // interface language instead of always shipping Chinese.
  it('is written in the active locale and keeps the wire marker', () => {
    setLocale('en')
    const english = t('action.inline', { action: 'ping', payload: '' })
    expect(english).toMatch(/^\[genui-action\] ping\. /)
    expect(english).not.toMatch(/[\u4e00-\u9fff]/)
    expect(t('action.payload', { json: '{"a":1}' })).not.toMatch(/[\u4e00-\u9fff]/)

    setLocale('zh')
    expect(t('action.inline', { action: 'ping', payload: '' }))
      .toMatch(/^\[genui-action\] ping。/)
  })
})

describe('t() lookup chain', () => {
  it('returns the active language', () => {
    setLocale('en')
    expect(t('panel.badge')).toBe('Panel')
    setLocale('zh')
    expect(t('panel.badge')).toBe('面板')
  })

  it('interpolates named params', () => {
    setLocale('en')
    expect(t('label.diffFiles', { count: 3 })).toBe('3 files')
    expect(t('ach.toast.unlocked', { name: 'First contact' }))
      .toBe('Trophy unlocked: First contact')
  })

  it('keeps a placeholder whose param is missing', () => {
    setLocale('en')
    expect(t('label.diffFiles')).toBe('{count} files')
  })

  it('returns the key itself for an unknown key (diagnosable, not blank)', () => {
    expect(t('does.not.exist')).toBe('does.not.exist')
  })
})


describe('component chrome follows the active locale', () => {
  it('the streaming skeleton label', () => {
    setLocale('en')
    render(<GenuiSkeleton shape="generic" title="Report" />)
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('Generating interface: Report')
    cleanup()
    setLocale('zh')
    render(<GenuiSkeleton shape="generic" title="Report" />)
    expect(screen.getByRole('status').getAttribute('aria-label')).toBe('正在生成界面：Report')
  })

  it('the plot controls', () => {
    const series = [{ name: 'a', expr: 'a*x', params: [{ name: 'a', min: 0, max: 2, step: 0.5, value: 1, animateTo: 2 }] }]
    setLocale('en')
    render(<PlotBlock series={series} />)
    expect(screen.getByText('Parameters')).toBeTruthy()
    expect(screen.getByRole('button', { name: '▶ Play animation' })).toBeTruthy()
  })

  it('the plot controls in Chinese', () => {
    const series = [{ name: 'a', expr: 'a*x', params: [{ name: 'a', min: 0, max: 2, step: 0.5, value: 1, animateTo: 2 }] }]
    setLocale('zh')
    render(<PlotBlock series={series} />)
    expect(screen.getByText('参数调节')).toBeTruthy()
    expect(screen.getByRole('button', { name: '▶ 播放动画' })).toBeTruthy()
  })
})
