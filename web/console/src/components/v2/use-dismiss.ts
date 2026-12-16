'use client'

// A popover closes on a click outside it or on Escape. Escape stops at the
// popover, so the layer under it (the alert drawer, focus mode) stays open:
// one key closes one layer. Focus goes back to the button that opened it,
// the first button in the box.
import { useEffect, type RefObject } from 'react'

export function useDismiss(open: boolean, box: RefObject<HTMLElement | null>, setOpen: (open: boolean) => void) {
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // the drawer and focus mode listen on window, which comes after the document
      e.stopPropagation()
      setOpen(false)
      box.current?.querySelector<HTMLButtonElement>('button')?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, box, setOpen])
}
