import React, { useState } from "react";
import { Lock, RefreshCw } from "lucide-react";
import { apiRequest } from "../api";
import { SiteBrand, ThemeButton } from "./SiteChrome";
import levelUpDark from "../assets/level-up-id-dark.png";
import levelUpLight from "../assets/level-up-id-light.png";

interface AuthScreenProps {
  onLogin: (token: string) => void;
  isDarkMode: boolean;
  setIsDarkMode: (val: boolean) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onLogin,
  isDarkMode,
  setIsDarkMode
}) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError("");
    try {
      const data = await apiRequest<{ token: string }>("/auth", {
        method: "POST",
        body: { password }
      });
      onLogin(data.token);
    } catch (err: any) {
      setError(err.message || "Could not reach the API.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const levelUpLogo = isDarkMode ? levelUpDark : levelUpLight;

  return (
    <div className={`site-frame access-screen ${isDarkMode ? "theme-dark" : "theme-light"}`}>
      <header className="site-topbar">
        <SiteBrand />
        <ThemeButton isDarkMode={isDarkMode} onToggle={() => setIsDarkMode(!isDarkMode)} />
      </header>

      <main className="access-panel">
        <div className="login-icon"><Lock size={20} aria-hidden="true" /></div>
        <h1>PUBG Mobile Database</h1>
        <p className="login-description">Enter the viewer password to access schedules, results, and player stats.</p>

        <form onSubmit={handleSubmit}>
          <label htmlFor="access-password">Viewer password</label>
          <input
            id="access-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "login-error" : undefined}
          />
          {error && <p id="login-error" role="alert" className="login-error">{error}</p>}
          <button type="submit" className="site-button site-button-primary" disabled={isSubmitting}>
            {isSubmitting && <RefreshCw size={17} className="animate-spin" aria-hidden="true" />}
            {isSubmitting ? "Verifying…" : "Continue"}
          </button>
        </form>
      </main>

      <footer className="access-footer">
        <img src={levelUpLogo} alt="" width="24" height="24" />
        <span>© {new Date().getFullYear()} Level Up Indonesia</span>
      </footer>
    </div>
  );
};
