import type { RoleSummary } from '@pos/shared';

export function RolePicker({ roles, value, onChange, disabled }: { roles: RoleSummary[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="fieldset" disabled={disabled}>
      <legend>Role</legend>
      <div className="choice-grid">
        {roles.map((r) => (
          <label key={r.id} className="choice">
            <input
              type="checkbox"
              checked={value.includes(r.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))}
            />
            <span>
              <strong>{r.name}</strong>
              {r.description && <small className="muted">{r.description}</small>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
