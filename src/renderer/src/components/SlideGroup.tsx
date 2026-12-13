import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

export interface SlideItem<T extends string> {
  id: T
  label: string
  count?: number
}

interface Props<T extends string> {
  items: SlideItem<T>[]
  value: T
  onSelect: (id: T) => void
  label: string
  variant: 'nav' | 'toggle' // nav = pick a screen, toggle = pick one of a few options
  vertical?: boolean
  className?: string
}

// A row or column of buttons where the highlight slides to the one you pick.
export default function SlideGroup<T extends string>({
  items,
  value,
  onSelect,
  label,
  variant,
  vertical = false,
  className = ''
}: Props<T>): React.JSX.Element {
  const btns = useRef<(HTMLButtonElement | null)[]>([])
  const [box, setBox] = useState({ pos: 0, size: 0 })
  const [ready, setReady] = useState(false)
  const idx = Math.max(
    0,
    items.findIndex((i) => i.id === value)
  )
  const shape = items.map((i) => `${i.label}${i.count ?? ''}`).join('|') // widths change when counts change

  const measure = (): void => {
    const b = btns.current[idx]
    if (b)
      setBox(
        vertical
          ? { pos: b.offsetTop, size: b.offsetHeight }
          : { pos: b.offsetLeft, size: b.offsetWidth }
      )
  }
  useLayoutEffect(measure, [idx, shape, vertical])
  useEffect(() => {
    addEventListener('resize', measure)
    document.fonts?.ready.then(measure)
    // Skip the slide on first paint, only animate real changes.
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)))
    return () => {
      removeEventListener('resize', measure)
      cancelAnimationFrame(id)
    }
  }, [idx, shape, vertical])

  const indicator = {
    transform: vertical ? `translateY(${box.pos}px)` : `translateX(${box.pos}px)`,
    [vertical ? 'height' : 'width']: box.size,
    transition: ready ? undefined : 'none'
  } as CSSProperties

  return (
    <div
      className={`slide ${vertical ? 'v' : 'h'} ${className}`}
      role={variant === 'toggle' ? 'group' : undefined}
      aria-label={label}
    >
      <i style={indicator} />
      {items.map((it, k) => (
        <button
          key={it.id}
          ref={(el) => {
            btns.current[k] = el
          }}
          aria-current={variant === 'nav' && it.id === value ? 'page' : undefined}
          aria-pressed={variant === 'toggle' ? it.id === value : undefined}
          onClick={() => onSelect(it.id)}
        >
          {it.label}
          {it.count !== undefined && <b>{it.count}</b>}
        </button>
      ))}
    </div>
  )
}
