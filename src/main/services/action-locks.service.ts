interface Waiter {
  priority: number
  sequence: number
  resolve: () => void
}

interface LockState {
  active: boolean
  sequence: number
  waiters: Waiter[]
}

/** Serialize effects against the same app/setting target; a higher priority waiter runs first. */
export class ActionTargetLocks {
  private readonly locks = new Map<string, LockState>()

  isBusy(target: string | null): boolean {
    return target ? this.locks.get(target)?.active === true : false
  }

  async run<T>(target: string | null, priority: number, operation: () => Promise<T>): Promise<T> {
    if (!target) return operation()
    const state = this.locks.get(target) ?? { active: false, sequence: 0, waiters: [] }
    this.locks.set(target, state)
    if (state.active) {
      await new Promise<void>((resolve) => {
        state.waiters.push({ priority, sequence: state.sequence++, resolve })
        state.waiters.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence)
      })
    } else {
      state.active = true
    }
    try {
      return await operation()
    } finally {
      const next = state.waiters.shift()
      if (next) next.resolve()
      else {
        state.active = false
        this.locks.delete(target)
      }
    }
  }
}
