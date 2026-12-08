import { useMemo } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'
import { cn } from '@/lib/utils'

/** Release notes (Markdown), laid out as a changelog: sections with a marker, items with their lead in bold. */
export function Changelog({ markdown, className }: { markdown: string; className?: string }) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(markdown.replace(/```[\s\S]*?```/g, '').replace(/^Installed copies[^\n]*$/m, ''), { async: false, gfm: true }) as string, { FORBID_TAGS: ['style', 'form', 'input', 'img'] }),
    [markdown]
  )
  return (
    <div
      className={cn('changelog selectable text-base leading-relaxed text-fg-2', className)}
      onClick={(e) => {
        const link = (e.target as HTMLElement).closest('a')
        if (!link) return
        e.preventDefault()
        if (/^https?:/.test(link.href)) void window.api.openExternal(link.href)
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
