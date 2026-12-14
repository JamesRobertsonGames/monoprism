import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

export function mockBrowser() {
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly measure: ResizeObserverCallback) {}
      observe(target: Element) {
        const entry = { contentRect: new DOMRect(0, 0, 1000, 620), target } as ResizeObserverEntry
        this.measure([entry], this)
      }
      disconnect() {}
      unobserve() {}
    },
  )
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open')
    }
  }
}
