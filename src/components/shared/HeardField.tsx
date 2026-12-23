import { useId } from 'react'
import { HEARD_LABEL, HEARD_OPTIONS, isHeard, type Heard } from '@lib/heard'

/**
 * "How did you hear about us?" — optional (Kaden, 22 Dec 2026: "should be
 * optional"), one tap on a phone (a native select). Left blank, the booking
 * goes through without it.
 */
export default function HeardField({ value, onChange, disabled }: { value: Heard | ''; onChange: (v: Heard | '') => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="field" style={{ marginTop: '1rem' }}>
      <label className="field-label" htmlFor={id}>
        {HEARD_LABEL}
        <span className="field-optional"> (optional)</span>
      </label>
      <select
        id={id}
        className="field-input"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value
          onChange(isHeard(v) ? v : '')
        }}
      >
        <option value="">Pick one</option>
        {HEARD_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
    </div>
  )
}
