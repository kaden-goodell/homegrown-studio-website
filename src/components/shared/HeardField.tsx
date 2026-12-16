import { forwardRef, useId, useImperativeHandle, useRef, useState } from 'react'
import { HEARD_LABEL, HEARD_MISSING, HEARD_OPTIONS, isHeard, type Heard } from '@lib/heard'

export interface HeardFieldHandle {
  /** True when an answer is picked; otherwise shows the error (and focuses the field, unless an earlier field already has a problem). */
  check(focus?: boolean): boolean
}

/** "How did you hear about us?" — required, one tap on a phone (a native select). */
const HeardField = forwardRef<HeardFieldHandle, { value: Heard | ''; onChange: (v: Heard | '') => void; disabled?: boolean }>(
  function HeardField({ value, onChange, disabled }, ref) {
    const id = useId()
    const errorId = `${id}-error`
    const [problem, setProblem] = useState(false)
    const selectRef = useRef<HTMLSelectElement>(null)
    useImperativeHandle(ref, () => ({
      check(focus = true) {
        if (isHeard(value)) return true
        setProblem(true)
        if (focus) selectRef.current?.focus()
        return false
      },
    }), [value])
    return (
      <div className="field" style={{ marginTop: '1rem' }}>
        <label className="field-label" htmlFor={id}>{HEARD_LABEL}</label>
        <select
          ref={selectRef}
          id={id}
          className="field-input"
          value={value}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? errorId : undefined}
          onChange={(e) => {
            const v = e.target.value
            onChange(isHeard(v) ? v : '')
            if (isHeard(v)) setProblem(false)
          }}
        >
          <option value="" disabled>Pick one</option>
          {HEARD_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        {problem && <p id={errorId} role="alert" className="field-error">{HEARD_MISSING}</p>}
      </div>
    )
  },
)

export default HeardField
