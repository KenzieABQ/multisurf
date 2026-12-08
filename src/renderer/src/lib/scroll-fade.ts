import { useCallback, useRef } from 'react'

// Scrolling areas fade out at an edge where more content is hidden, instead of
// cutting it off hard. Pair the ref with the `scroll-fade` class (styles.css).

function update(el: HTMLElement): void {
  const top = el.scrollTop > 1
  const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 1
  if (top) el.dataset.fadeTop = ''
  else delete el.dataset.fadeTop
  if (bottom) el.dataset.fadeBottom = ''
  else delete el.dataset.fadeBottom
}

/** A callback ref for a scrolling element that keeps its edge fades current. */
export function useScrollFade<T extends HTMLElement>(): (el: T | null) => void {
  const cleanup = useRef<(() => void) | null>(null)
  return useCallback((el: T | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!el) return
    const onScroll = () => update(el)
    const resize = new ResizeObserver(onScroll)
    resize.observe(el)
    const children = new MutationObserver(() => {
      for (const c of el.children) resize.observe(c)
      onScroll()
    })
    children.observe(el, { childList: true, subtree: true })
    for (const c of el.children) resize.observe(c)
    el.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    cleanup.current = () => {
      el.removeEventListener('scroll', onScroll)
      resize.disconnect()
      children.disconnect()
    }
  }, [])
}
