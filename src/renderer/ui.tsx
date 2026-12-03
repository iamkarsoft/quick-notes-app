import { useEffect, type ReactNode } from 'react'
import { useStore } from './store.ts'

// Lucide shapes. "c:x,y,r" draws a circle, "r:x,y,w,h,rx" a rectangle; anything else is a path.
const ICONS: Record<string, string[]> = {
  compose: ['M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z'],
  format: ['m3 15 4-8 4 8', 'M4 13h6', 'c:18,12,3', 'M21 9v6'],
  checklist: ['r:3,5,6,6,1', 'm3 17 2 2 4-4', 'M13 6h8', 'M13 12h8', 'M13 18h8'],
  eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', 'c:12,12,3'],
  eyeOff: ['M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49', 'M14.084 14.158a3 3 0 0 1-4.242-4.242', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143', 'm2 2 20 20'],
  pencil: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
  more: ['c:12,12,1', 'c:19,12,1', 'c:5,12,1'],
  sidebar: ['r:3,3,18,18,2', 'M9 3v18'],
  pin: ['M12 17v5', 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
  note: ['M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z', 'M15 3v4a2 2 0 0 0 2 2h4'],
  newNote: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M9 15h6', 'M12 18v-6'],
  search: ['c:11,11,8', 'm21 21-4.3-4.3'],
  sync: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  github: ['M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4', 'M9 18c-4.51 2-5-2-7-2'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  copy: ['r:8,8,14,14,2', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
}
export function Icon({ n, s = 16 }: { n: string; s?: number }) {
  return <svg className="icon" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {(ICONS[n] ?? []).map((d, i) => {
      if (d.startsWith('c:')) { const [cx, cy, r] = d.slice(2).split(','); return <circle key={i} cx={cx} cy={cy} r={r} /> }
      if (d.startsWith('r:')) { const [x, y, w, h, rx] = d.slice(2).split(','); return <rect key={i} x={x} y={y} width={w} height={h} rx={rx} /> }
      return <path key={i} d={d} />
    })}
  </svg>
}

/** An icon button with a tooltip. */
export function Tool({ icon, label, onClick, disabled, pressed, spin, className = '' }: { icon: string; label: string; onClick(e: React.MouseEvent): void; disabled?: boolean; pressed?: boolean; spin?: boolean; className?: string }) {
  return <button type="button" className={`tool ${pressed ? 'on' : ''} ${className}`} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
    {spin ? <span className="spin"><Icon n={icon} /></span> : <Icon n={icon} />}</button>
}

export function Modal({ title, children, onClose, onSubmit, submit, disabled }: { title: string; children: ReactNode; onClose(): void; onSubmit(): void; submit: string; disabled?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() } }
    addEventListener('keydown', k, true)
    return () => removeEventListener('keydown', k, true)
  }, [onClose])
  return <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <form className="modal" role="dialog" aria-label={title} onSubmit={(e) => { e.preventDefault(); if (!disabled) onSubmit() }}>
      <h2>{title}</h2>
      {children}
      <div className="row end"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit" disabled={disabled}>{submit}</button></div>
    </form>
  </div>
}

export function Toast() {
  const t = useStore((s) => s.toast)
  useEffect(() => {
    if (!t) return
    const id = setTimeout(() => { if (useStore.getState().toast?.n === t.n) useStore.setState({ toast: null }) }, t.undo || t.bad ? 6000 : 2600)
    return () => clearTimeout(id)
  }, [t])
  if (!t) return null
  return <div className={`toast ${t.bad ? 'bad' : ''}`} role={t.bad ? 'alert' : 'status'}><span>{t.text}</span>
    {t.undo && <button className="link" onClick={() => { t.undo!(); useStore.setState({ toast: null }) }}>Undo</button>}</div>
}
