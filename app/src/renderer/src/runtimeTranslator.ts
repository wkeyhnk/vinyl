import { translateRuntimeText } from './i18n'

const CJK_RE = /[\u4e00-\u9fff]/
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'] as const
let installed = false

function translateRawText(raw: string): string {
  if (!CJK_RE.test(raw)) return raw
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw)
  if (!match) return raw
  const [, lead, core, trail] = match
  if (!core) return raw
  const translated = translateRuntimeText(core)
  if (!translated || translated === core) return raw
  return lead + translated + trail
}

function translateTextNode(node: Node): void {
  if (node.nodeType !== Node.TEXT_NODE) return
  const value = node.nodeValue
  if (!value || !CJK_RE.test(value)) return
  const next = translateRawText(value)
  if (next !== value) node.nodeValue = next
}

function translateElementAttrs(el: Element): void {
  for (const attr of ATTRS) {
    const value = el.getAttribute(attr)
    if (!value || !CJK_RE.test(value)) continue
    const next = translateRawText(value)
    if (next !== value) el.setAttribute(attr, next)
  }
}

function walk(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root)
    return
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return
  if (root.nodeType === Node.ELEMENT_NODE) translateElementAttrs(root as Element)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  let current = walker.nextNode()
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) translateTextNode(current)
    else if (current.nodeType === Node.ELEMENT_NODE) translateElementAttrs(current as Element)
    current = walker.nextNode()
  }
}

/**
 * Fallback translator for dynamic strings coming from the main process (provider errors,
 * device labels, generated playlist names) that cannot be wrapped at compile time.
 * Static renderer copy is already localized through `__t`/`__tTpl` dictionaries.
 */
export function installRuntimeTranslator(): void {
  if (installed || typeof document === 'undefined' || !document.body) return
  installed = true
  walk(document.body)
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') {
        translateTextNode(mutation.target)
      } else if (mutation.type === 'attributes') {
        if (mutation.target.nodeType === Node.ELEMENT_NODE) {
          translateElementAttrs(mutation.target as Element)
        }
      } else if (mutation.type === 'childList') {
        mutation.addedNodes.forEach((node) => walk(node))
      }
    }
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRS]
  })
}
