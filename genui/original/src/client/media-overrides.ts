/**
 * Where a block's picture, sound or video loads from.
 *
 * Standalone export: a page saved as HTML ships the media it could read as `data:` URLs, registered here by the URL the
 * spec still carries.
 *
 * Pi Roam: a page of Pi loads nothing from other sites (its CSP, and its answers show pictures as links): an address in
 * a model's answer would tell that site who reads it, and could carry words of the conversation out. So the host turns
 * remote media off (`setGenuiRemoteMedia(false)`): a block shows a link to it, a picture inside a layout a plain tile.
 */
import { createElement, type ReactNode } from 'react'
import { classifyLinkTarget } from './file-link.ts'
import { FileLink } from './file-link-context.tsx'
import css from './GenuiBlock.module.css'

let overrides: ReadonlyMap<string, string> | undefined
let remote = true

/** Install (or clear) the export media map; only the standalone runtime sets it. */
export function setGenuiMediaOverrides(next: ReadonlyMap<string, string> | undefined): void {
  overrides = next
}

/** Whether media of other sites load here. */
export function setGenuiRemoteMedia(loads: boolean): void {
  remote = loads
}

/** Whether `src` may not load here: another site's, or a path, which names a file of the session and not of the page. */
export function isBlockedMedia(src: string): boolean {
  return !remote && overrides?.has(src) !== true
}

const TILE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 90"><rect width="160" height="90" fill="#808080" fill-opacity=".16"/><path d="M58 58l15-18 11 12 7-8 13 14z" fill="none" stroke="#808080" stroke-width="2.5" stroke-linejoin="round"/><circle cx="92" cy="34" r="4" fill="#808080"/></svg>')}`

/** Resolve one media source, preferring the embedded copy when the page has one. */
export function genuiMediaSrc(src: string): string {
  return overrides?.get(src) ?? (isBlockedMedia(src) ? TILE : src)
}

/** What stands in the place of `src`, media that doesn't load here: a link to it, or to the session's file; `label` what it is. */
export function blockedMediaLink(src: string, label: string): ReactNode {
  if (/^https?:/i.test(src) && URL.canParse(src)) {
    return createElement('a', { className: css.inlineLink, href: src, target: '_blank', rel: 'noreferrer noopener' }, `${label} (${new URL(src).host}) ↗`)
  }
  const target = classifyLinkTarget(src)
  return target.type === 'file' ? createElement(FileLink, { path: target.file.path, label }, label) : label
}
