export interface InputAdapter {
  /** Return only text confirmed by the destination, in order. */
  deliver(text: string, signal: AbortSignal): string | Promise<string>
}
