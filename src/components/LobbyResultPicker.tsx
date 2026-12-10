import { useId, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Team } from "../types";

const RANKS = Array.from({ length: 16 }, (_, index) => index + 1);
const KILLS = Array.from({ length: 35 }, (_, index) => index + 1);

interface LobbyResultPickerProps {
  team: Team;
  availableTeams: string[];
  lobbySize: number;
  onApply: (teamName: string, rank: number, kills: number) => void;
  onClose: () => void;
}

export function LobbyResultPicker({
  team, availableTeams, lobbySize, onApply, onClose
}: LobbyResultPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [name, setName] = useState(team.name);
  const [rank, setRank] = useState(team.placement);
  const hasTeam = Boolean(name);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  useLayoutEffect(() => {
    heading.current?.focus();
  }, [hasTeam]);

  const chooseKills = (kills: number) => {
    onApply(name, rank, kills);
    dialog.current?.close();
  };

  return (
    <dialog ref={dialog} className="lobby-picker" aria-labelledby={titleId} onClose={onClose}>
      <button type="button" className="site-button site-button-icon lobby-picker-close" aria-label="Close picker" onClick={() => dialog.current?.close()}>
        <X size={18} aria-hidden="true" />
      </button>
      <h2 id={titleId} ref={heading} tabIndex={-1}>
        {hasTeam ? name : "Select a Team"}
      </h2>

      {!hasTeam ? (
        availableTeams.length > 0 ? (
          <div className="lobby-picker-options lobby-picker-teams" aria-label="Available teams" role="group">
            {availableTeams.map(option => (
              <button type="button" key={option} onClick={() => setName(option)}>{option}</button>
            ))}
          </div>
        ) : <p className="lobby-picker-team">Add teams in the tournament's lobby settings.</p>
      ) : (
        <>
          <p className="lobby-picker-team">Select a rank, then click the kill count.</p>
          <div className="lobby-picker-fields">
            <section>
              <h3>Rank</h3>
              <div className="lobby-picker-options lobby-picker-ranks" aria-label="Rank 1 to 16" role="group">
                {RANKS.map(option => (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={rank === option}
                    disabled={option > lobbySize}
                    onClick={() => setRank(option)}
                  >
                    {option}
                  </button>
                ))}
              </div>
            </section>
            <section>
              <h3>Kills</h3>
              <div className="lobby-picker-options lobby-picker-kills" aria-label="Kills 1 to 35" role="group">
                {KILLS.map(option => (
                  <button type="button" key={option} aria-pressed={team.eliminationPoints === option} onClick={() => chooseKills(option)}>
                    {option}
                  </button>
                ))}
              </div>
              {!KILLS.includes(team.eliminationPoints) && (
                <button type="button" className="site-button lobby-picker-keep" onClick={() => chooseKills(team.eliminationPoints)}>
                  Keep {team.eliminationPoints} {team.eliminationPoints === 1 ? "kill" : "kills"}
                </button>
              )}
            </section>
          </div>
        </>
      )}
    </dialog>
  );
}
