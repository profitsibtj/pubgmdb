import { Moon, Sun } from "lucide-react";
import pubgMobileLogo from "../assets/pubg-mobile.png";

export function SiteBrand() {
  return (
    <div className="site-brand">
      <img className="site-brand-mark" src={pubgMobileLogo} alt="PUBG Mobile" width="192" height="143" />
      <div>
        <strong>Database Esports</strong>
        <span>Level Up Indonesia</span>
      </div>
    </div>
  );
}

interface ThemeButtonProps {
  isDarkMode: boolean;
  onToggle: () => void;
}

export function ThemeButton({ isDarkMode, onToggle }: ThemeButtonProps) {
  const label = isDarkMode ? "Switch to light mode" : "Switch to dark mode";
  const Icon = isDarkMode ? Sun : Moon;

  return (
    <button type="button" className="site-button site-button-icon" onClick={onToggle} aria-label={label} title={label}>
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
