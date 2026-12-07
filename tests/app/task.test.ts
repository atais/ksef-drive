import { describe, expect, it } from 'vitest'
import { TaskState } from '../../src/app/task.svelte'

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
  // F7: busy and error are per key, so one row's action doesn't clobber another's.
  it('tracks busy per key: another key starting or finishing leaves this key busy', async () => {
    const state = new TaskState()
    let finishA!: () => void
    const a = state.run('fallback', () => new Promise<void>((resolve) => (finishA = resolve)), 'A')
    await state.run('fallback', async () => {}, 'B')
    expect(state.isBusy('A')).toBe(true)
    expect(state.busy).toBe(true)
    finishA()
    await a
    expect(state.isBusy('A')).toBe(false)
    expect(state.busy).toBe(false)
  })

  // Before the fix: the stale error stayed on the banner after the later success.
  it('clears an old error when a later action starts and nothing else is running', async () => {
    const state = new TaskState()
    await state.run('fallback', async () => {
      throw new Error('row A failed')
    }, 'A')
    expect(state.error).toBe('row A failed')
    await state.run('fallback', async () => 1, 'B')
    expect(state.error).toBeNull()
  })

  it('keeps an error while another action is still in flight', async () => {
    const state = new TaskState()
    let finishX!: () => void
    const x = state.run('fallback', () => new Promise<void>((resolve) => (finishX = resolve)), 'X')
    await state.run('fallback', async () => {
      throw new Error('row A failed')
    }, 'A')
    await state.run('fallback', async () => 1, 'B')
    expect(state.error).toBe('row A failed')
    finishX()
    await x
  })

  it('clears an error when the same key runs again and succeeds', async () => {
    const state = new TaskState()
    await state.run('fallback', async () => {
      throw new Error('row A failed')
    }, 'A')
    await state.run('fallback', async () => 1, 'A')
    expect(state.error).toBeNull()
  })
})
