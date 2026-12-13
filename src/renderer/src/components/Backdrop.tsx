import { useEffect, useRef } from 'react'
import { reduceMotion } from '../motion'

// One pointer position for the whole window.
const pointer = { x: -1e4, y: -1e4 }
addEventListener('pointermove', (e) => {
  pointer.x = e.clientX
  pointer.y = e.clientY
})
document.addEventListener('pointerleave', () => {
  pointer.x = pointer.y = -1e4
})

interface Blob {
  x: number
  y: number
  r: number
  s: number // current scale, grows while the pointer is over the blob
  vx: number
  vy: number
  ph: number[] // one phase per outline point, so the edge wobbles unevenly
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a)
const POINTS = 9

// The blob's outline: points around a circle that drift in and out, joined by smooth curves.
function outline(ctx: CanvasRenderingContext2D, b: Blob, t: number): void {
  const R = b.r * b.s
  const p: [number, number][] = []
  for (let i = 0; i < POINTS; i++) {
    const a = (i / POINTS) * Math.PI * 2
    const k = 1 + (reduceMotion ? 0 : 0.16 * Math.sin(t * 0.6 + b.ph[i]))
    p.push([b.x + Math.cos(a) * R * k, b.y + Math.sin(a) * R * k])
  }
  const mid = (u: [number, number], v: [number, number]): [number, number] => [
    (u[0] + v[0]) / 2,
    (u[1] + v[1]) / 2
  ]
  ctx.beginPath()
  const s = mid(p[POINTS - 1], p[0])
  ctx.moveTo(s[0], s[1])
  for (let i = 0; i < POINTS; i++) {
    const e = mid(p[i], p[(i + 1) % POINTS])
    ctx.quadraticCurveTo(p[i][0], p[i][1], e[0], e[1])
  }
  ctx.closePath()
}

// A glowing gold blob: warm light in the middle, darker gold toward the edge, soft glow around it.
function draw(ctx: CanvasRenderingContext2D, b: Blob, t: number, dpr: number): void {
  const R = b.r * b.s
  const pulse = reduceMotion ? 1 : 1 + 0.08 * Math.sin(t * 0.8 + b.ph[0])
  ctx.save()
  ctx.shadowColor = 'rgba(244,190,72,0.8)'
  ctx.shadowBlur = R * 0.9 * pulse * dpr
  const g = ctx.createRadialGradient(b.x - R * 0.2, b.y - R * 0.25, R * 0.1, b.x, b.y, R * 1.15)
  g.addColorStop(0, '#FFE9A3')
  g.addColorStop(0.35, '#F0C65C')
  g.addColorStop(0.75, '#C9922B')
  g.addColorStop(1, '#8A6220')
  ctx.fillStyle = g
  outline(ctx, b, t)
  ctx.fill()
  ctx.restore()
}

// The window's background: gold blobs drifting slowly, growing when the pointer is over them.
// Everything else in the app sits above this layer, on translucent panels.
export default function Backdrop(): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const blobs: Blob[] = []
    let dpr = 1
    let w = 0
    let h = 0
    let raf = 0
    let last = 0

    const ro = new ResizeObserver(() => {
      dpr = devicePixelRatio || 1
      const ow = w
      const oh = h
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (!blobs.length) {
        const n = Math.max(3, Math.min(6, Math.round(w / 240)))
        const k = Math.min(1, w / 900)
        for (let i = 0; i < n; i++) {
          const a = rnd(0, Math.PI * 2)
          const sp = rnd(6, 14)
          blobs.push({
            x: rnd(0, w),
            y: rnd(0, h),
            r: rnd(80, 170) * k,
            s: 1,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            ph: Array.from({ length: POINTS }, () => rnd(0, Math.PI * 2))
          })
        }
      } else if (ow && oh) {
        blobs.forEach((b) => {
          b.x *= w / ow
          b.y *= h / oh
        })
      }
    })

    const tick = (ts: number): void => {
      const dt = Math.min(0.05, (ts - last) / 1000 || 0)
      last = ts
      const r = canvas.getBoundingClientRect()
      const px = pointer.x - r.left
      const py = pointer.y - r.top
      ctx.clearRect(0, 0, w, h)
      for (const b of blobs) {
        if (!reduceMotion) {
          b.x += b.vx * dt
          b.y += b.vy * dt
          if (b.x < 0) b.vx = Math.abs(b.vx)
          else if (b.x > w) b.vx = -Math.abs(b.vx)
          if (b.y < 0) b.vy = Math.abs(b.vy)
          else if (b.y > h) b.vy = -Math.abs(b.vy)
        }
        const hit = Math.hypot(px - b.x, py - b.y) < b.r * b.s * 0.9
        b.s += ((hit ? 1.55 : 1) - b.s) * Math.min(1, dt * 5)
        draw(ctx, b, ts / 1000, dpr)
      }
      raf = requestAnimationFrame(tick)
    }

    // Stop drawing while the window is hidden or minimised.
    const onVisibility = (): void => {
      cancelAnimationFrame(raf)
      if (document.visibilityState === 'visible') {
        last = performance.now()
        raf = requestAnimationFrame(tick)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    ro.observe(canvas)
    onVisibility()
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="backdrop" aria-hidden="true" />
}
