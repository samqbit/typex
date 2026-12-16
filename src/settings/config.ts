import { MIN_WPM } from '../engine/scheduler.ts'

export const passages = {
  Short: 'the quick brown fox jumps over the lazy dog',
  Medium: 'every quiet morning brings a little more light through the window and a new story to tell',
  Long: 'a small stream runs through the valley beyond the forest where the trees grow tall and the river bends toward the coast under a sky full of bright stars',
}

export type Passage = keyof typeof passages
export const defaults = { speed: MIN_WPM, engine: 'Adaptive', passage: 'Short' } as const
export const featureFlags = { cgeventEngineEnabled: false } as const
