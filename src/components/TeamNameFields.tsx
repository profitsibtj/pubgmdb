import type { ReactNode } from "react";

interface TeamNameFieldsProps {
  names: string[];
  onChange: (names: string[]) => void;
  suggestionsId?: string;
  teamAction?: (name: string) => ReactNode;
}

export function TeamNameFields({ names, onChange, suggestionsId, teamAction }: TeamNameFieldsProps) {
  return (
    <div className="team-name-fields">
      {Array.from({ length: Math.max(16, names.length) }, (_, index) => (
        <div key={index} className="team-lineup-slot">
          <label className="team-name-field">
            <span aria-hidden="true">{index + 1}</span>
            <input
              type="text"
              aria-label={`Team ${index + 1}`}
              placeholder={`Team ${index + 1}`}
              list={suggestionsId}
              value={names[index] || ""}
              onChange={event => {
                const next = Array.from({ length: Math.max(names.length, index + 1) }, (_, slot) => names[slot] || "");
                next[index] = event.target.value;
                onChange(next);
              }}
            />
          </label>
          {names[index]?.trim() && teamAction?.(names[index].trim())}
        </div>
      ))}
    </div>
  );
}
