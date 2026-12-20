/**
 * Whether a drag holds a file. Sandboxed browsers may only pass on its address,
 * which looks like a dragged link; that may go into text fields, so it only
 * counts elsewhere.
 */
export function carriesFile(e: DragEvent): boolean {
  const types = e.dataTransfer?.types ?? []
  if (types.includes('Files')) return true
  const isTextField = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
  return !isTextField && (types.includes('text/uri-list') || types.includes('text/x-moz-url'))
}

/** Keep the browser from leaving the page to show a file dropped next to where it belongs. */
export function ignoreStrayFileDrops() {
  const prevent = (e: DragEvent) => { if (carriesFile(e)) e.preventDefault() }
  window.addEventListener('dragover', prevent)
  window.addEventListener('drop', prevent)
}

export const FILE_WITHHELD = 'The browser did not hand over the dropped file. Use the button to choose it instead.'
