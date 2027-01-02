import { useEffect, useRef, useState } from 'react'
import { AppWindow } from 'lucide-react'
import { cn } from '../../lib/utils'

const MAX_CONCURRENT_ICON_CALLS = 2
const ICON_CACHE_MAX = 250

const iconMemoryCache = new Map<string, string | null>()

interface QueueEntry {
  exePath: string
  size: 16 | 32 | 48
  key: string
  canceled: boolean
  resolve: (value: string | null) => void
}

const iconQueue: QueueEntry[] = []
let activeCount = 0

function setCache(key: string, value: string | null): void {
  if (iconMemoryCache.size >= ICON_CACHE_MAX) {
    const oldest = iconMemoryCache.keys().next().value
    if (oldest !== undefined) iconMemoryCache.delete(oldest)
  }
  iconMemoryCache.set(key, value)
}

function pumpQueue(): void {
  while (activeCount < MAX_CONCURRENT_ICON_CALLS && iconQueue.length > 0) {
    const job = iconQueue.shift()!
    if (job.canceled) {
      job.resolve(null)
      continue
    }
    if (iconMemoryCache.has(job.key)) {
      job.resolve(iconMemoryCache.get(job.key) ?? null)
      continue
    }
    activeCount++
    window.api.appIcon(job.exePath, job.size)
      .then((res) => {
        const value = res.ok && typeof res.data === 'string' && res.data.length > 0 ? res.data : null
        setCache(job.key, value)
        job.resolve(value)
      })
      .catch(() => {
        setCache(job.key, null)
        job.resolve(null)
      })
      .finally(() => {
        activeCount--
        // Yield briefly so scrolling and clicks stay smooth on Windows.
        setTimeout(pumpQueue, 8)
      })
  }
}

function requestAppIcon(exePath: string, size: 16 | 32 | 48): { promise: Promise<string | null>; cancel: () => void } {
  const key = `${exePath.toLowerCase()}:${size}`
  if (iconMemoryCache.has(key)) {
    return { promise: Promise.resolve(iconMemoryCache.get(key) ?? null), cancel: () => undefined }
  }
  let entry!: QueueEntry
  const promise = new Promise<string | null>((resolve) => {
    entry = { exePath, size, key, canceled: false, resolve }
    iconQueue.push(entry)
    pumpQueue()
  })
  return {
    promise,
    cancel: () => {
      entry.canceled = true
    }
  }
}

export function AppIcon({
  exePath,
  size = 32,
  className
}: {
  exePath?: string | null
  size?: 16 | 32 | 48
  className?: string
}): JSX.Element {
  const hostRef = useRef<HTMLSpanElement | null>(null)
  const validPath = exePath && exePath.toLowerCase().endsWith('.exe') ? exePath : null
  const cacheKey = validPath ? `${validPath.toLowerCase()}:${size}` : ''
  const [src, setSrc] = useState<string | null>(() => (cacheKey ? iconMemoryCache.get(cacheKey) ?? null : null))

  useEffect(() => {
    if (!validPath) {
      setSrc(null)
      return
    }
    if (iconMemoryCache.has(cacheKey)) {
      setSrc(iconMemoryCache.get(cacheKey) ?? null)
      return
    }

    let disposed = false
    let cancelRequest: (() => void) | null = null
    const startFetch = (): void => {
      if (disposed || cancelRequest) return
      const req = requestAppIcon(validPath, size)
      cancelRequest = req.cancel
      void req.promise.then((data) => {
        if (!disposed) setSrc(data)
      })
    }

    const node = hostRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      startFetch()
      return () => {
        disposed = true
        cancelRequest?.()
      }
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          startFetch()
        }
      },
      { rootMargin: '80px' }
    )
    observer.observe(node)

    return () => {
      disposed = true
      observer.disconnect()
      cancelRequest?.()
    }
  }, [validPath, cacheKey, size])

  if (src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        draggable={false}
        className={cn('shrink-0 rounded-md object-contain', className ?? 'h-6 w-6')}
      />
    )
  }

  return (
    <span
      ref={hostRef}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-md border bg-muted/60 text-muted-foreground',
        className ?? 'h-6 w-6'
      )}
      aria-hidden
    >
      <AppWindow className="h-3/5 w-3/5" />
    </span>
  )
}
