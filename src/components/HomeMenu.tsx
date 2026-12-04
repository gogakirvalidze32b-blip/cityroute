import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'

type Props = {
  demo?: boolean
  label?: string
  offlineContent?: ReactNode
}

type PanelPosition = {
  top: number
  left: number
  width: number
  maxHeight: number
}

export function HomeMenu({ demo = false, label, offlineContent }: Props) {
  const [open, setOpen] = useState(false)
  const [offlineOpen, setOfflineOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [panelPosition, setPanelPosition] = useState<PanelPosition | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  function toggleMenu() {
    if (open) {
      closeMenu()
      return
    }
    setOpen(true)
    setNotice(null)
  }

  function closeMenu() {
    setOpen(false)
    setOfflineOpen(false)
    setNotice(null)
    setPanelPosition(null)
  }

  useLayoutEffect(() => {
    if (!open) return

    function updatePanelPosition() {
      const toggle = toggleRef.current
      if (!toggle) return

      const bounds = toggle.getBoundingClientRect()
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth
      const viewportHeight = document.documentElement.clientHeight || window.innerHeight
      const margin = 12
      const gap = 8
      const maxWidth = 352
      const width = Math.min(maxWidth, Math.max(0, viewportWidth - margin * 2))
      const availableRight = viewportWidth - bounds.right - margin - gap
      const canOpenToRight = availableRight >= 240

      setPanelPosition({
        top: bounds.bottom + gap,
        left: canOpenToRight ? bounds.right + gap : viewportWidth - margin - width,
        width: canOpenToRight ? Math.min(width, availableRight) : width,
        maxHeight: Math.max(0, viewportHeight - bounds.bottom - gap - margin),
      })
    }

    updatePanelPosition()
    window.addEventListener('resize', updatePanelPosition)
    window.addEventListener('scroll', updatePanelPosition, true)
    return () => {
      window.removeEventListener('resize', updatePanelPosition)
      window.removeEventListener('scroll', updatePanelPosition, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return

    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) {
        closeMenu()
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') closeMenu()
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const panelStyle = panelPosition
    ? {
        top: `${panelPosition.top}px`,
        left: `${panelPosition.left}px`,
        width: `${panelPosition.width}px`,
        maxHeight: `${panelPosition.maxHeight}px`,
      }
    : undefined

  return (
    <div className="home-menu" ref={menuRef}>
      <button
        ref={toggleRef}
        type="button"
        className={`home-menu__toggle${label ? ' home-menu__toggle--labeled' : ''}`}
        aria-label={open ? 'მენიუს დახურვა' : 'მენიუს გახსნა'}
        aria-expanded={open}
        aria-controls="home-main-menu"
        onClick={toggleMenu}
      >
        {label && <span>{label}</span>}
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {open ? <path d="m6 6 12 12M18 6 6 18" /> : <path d="M4 6h16M4 12h16M4 18h16" />}
        </svg>
      </button>
      {open && panelPosition && (
        <nav
          id="home-main-menu"
          className="home-menu__panel"
          aria-label="მთავარი მენიუ"
          style={panelStyle}
        >
          {demo ? (
            <Link
              to="/preview-demo/profile"
              className="home-menu__item"
              data-menu-item="👤 ჩემი პროფილი"
              onClick={closeMenu}
            >
              <span>👤 ჩემი პროფილი</span>
            </Link>
          ) : (
            <Link
              to="/profile"
              className="home-menu__item"
              data-menu-item="👤 ჩემი პროფილი"
              onClick={closeMenu}
            >
              <span>👤 ჩემი პროფილი</span>
            </Link>
          )}
          <button
            type="button"
            className="home-menu__item"
            data-menu-item="⬇️ ოფლაინ პანელი"
            aria-expanded={offlineOpen}
            onClick={() => {
              setOfflineOpen((currentlyOpen) => !currentlyOpen)
              setNotice(null)
            }}
          >
            <span>⬇️ ოფლაინ პანელი</span>
          </button>
          {offlineOpen && offlineContent && (
            <div className="home-menu__offline-content" data-testid="home-menu-offline-content">
              {offlineContent}
            </div>
          )}
          <button
            type="button"
            className="home-menu__item"
            data-menu-item="⚙️ პარამეტრები"
            onClick={() => setNotice('პარამეტრების გვერდი მალე დაემატება.')}
          >
            <span>⚙️ პარამეტრები</span>
          </button>
          {demo ? (
            <button
              type="button"
              className="home-menu__item"
              data-menu-item="❔ დახმარება / Support"
              onClick={() => setNotice('DEMO რეჟიმში მხარდაჭერის გვერდი ხელმისაწვდომი არ არის.')}
            >
              <span>❔ დახმარება / Support</span>
            </button>
          ) : (
            <Link
              to="/support"
              className="home-menu__item"
              data-menu-item="❔ დახმარება / Support"
              onClick={closeMenu}
            >
              <span>❔ დახმარება / Support</span>
            </Link>
          )}
          {demo && (
            <Link
              to="/preview-demo/register"
              className="home-menu__item"
              data-menu-item="✉️ DEMO რეგისტრაცია"
              onClick={closeMenu}
            >
              <span>✉️ DEMO რეგისტრაცია</span>
            </Link>
          )}
          {notice && <p className="home-menu__notice" role="status">{notice}</p>}
        </nav>
      )}
    </div>
  )
}
