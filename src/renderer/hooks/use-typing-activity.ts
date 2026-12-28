import { useEffect, useState } from 'react'

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase()
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type)
  }
  return false
}

/** Track whether the user is currently focused on an editable field or actively typing. */
export function useTypingActivity(): boolean {
  const [isTyping, setIsTyping] = useState(() =>
    typeof document !== 'undefined' ? isEditableElement(document.activeElement) : false
  )

  useEffect(() => {
    let cooldownTimer: number | null = null

    const clearCooldown = (): void => {
      if (cooldownTimer !== null) {
        window.clearTimeout(cooldownTimer)
        cooldownTimer = null
      }
    }

    const markActiveTyping = (): void => {
      setIsTyping(true)
      clearCooldown()
      cooldownTimer = window.setTimeout(() => {
        setIsTyping(isEditableElement(document.activeElement))
      }, 1200)
    }

    const handleFocusChange = (): void => {
      if (isEditableElement(document.activeElement)) {
        setIsTyping(true)
      } else if (cooldownTimer === null) {
        setIsTyping(false)
      }
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete') {
        if (isEditableElement(document.activeElement)) markActiveTyping()
      }
    }

    window.addEventListener('focusin', handleFocusChange)
    window.addEventListener('focusout', handleFocusChange)
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('input', markActiveTyping, true)

    return () => {
      clearCooldown()
      window.removeEventListener('focusin', handleFocusChange)
      window.removeEventListener('focusout', handleFocusChange)
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('input', markActiveTyping, true)
    }
  }, [])

  return isTyping
}
