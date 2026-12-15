export function metric(value: number | null) {
  return value == null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export function dateTime(ms: number) {
  return new Date(ms).toLocaleString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: 'numeric',
    month: 'short',
  })
}
