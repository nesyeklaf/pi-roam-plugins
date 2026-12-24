import { createContext, createElement, useContext, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import css from './GenuiBlock.module.css'

/** Pi Roam: opens a file of the session the block shows in, saying at `origin` when it finds none; the host gives it. */
export type OpenFile = (path: string, line: number | undefined, origin: Element) => void

export const FileLinkOpenContext = createContext<OpenFile | undefined>(undefined)

/** Render a file link as an accessible host navigation button when available. */
export function FileLink({ path, line, label, children }: { path: string; line?: number; label: string; children?: ReactNode }) {
  const open = useContext(FileLinkOpenContext)
  if (open === undefined) return createElement('span', { title: path }, children)
  return createElement('button', {
    type: 'button',
    className: css.inlineFileLink,
    title: path,
    'aria-label': `${label} (${path})`,
    onClick: (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      open(path, line, event.currentTarget)
    },
  }, children)
}
