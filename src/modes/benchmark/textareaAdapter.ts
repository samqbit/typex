import type { InputAdapter } from '../../engine/adapter.ts'

export function textareaAdapter(field: HTMLTextAreaElement): InputAdapter {
  return {
    deliver(text, signal) {
      signal.throwIfAborted()
      const offset = field.value.length
      field.setRangeText(text, offset, offset, 'end')
      const accepted = field.value.slice(offset)
      field.scrollTop = field.scrollHeight
      return accepted
    },
  }
}
