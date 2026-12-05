import { describe, expect, it } from 'vitest'
import { TaskState } from './task.svelte'

// Imports the runes module (`$state` / `$derived` in task.svelte.ts): proves the
// Svelte plugin compiles .svelte.ts files under Vitest.
describe('TaskState', () => {
  it('is busy inside the action and idle after it, returning the value', async () => {
    const state = new TaskState()
    let busyInside = false
    const result = await state.run('fallback', async () => {
      busyInside = state.busy
      return 42
    })
    expect(busyInside).toBe(true)
    expect(result).toBe(42)
    expect(state.busy).toBe(false)
    expect(state.error).toBeNull()
  })

  it('turns a thrown Error into the error field and returns undefined', async () => {
    const state = new TaskState()
    const result = await state.run('fallback', async () => {
      throw new Error('boom')
    })
    expect(result).toBeUndefined()
    expect(state.error).toBe('boom')
    expect(state.busy).toBe(false)
  })
})
