export type SettingsToggleKey =
  | "priceAlerts"
  | "scannerSignals"
  | "squareOffWarnings"
  | "newsAlerts"
  | "autoSquareOff";

export type SettingsPreferenceState = Record<SettingsToggleKey, boolean> & {
  defaultCapital: number;
  defaultLeverage: "1x" | "2x" | "3x";
};

export const SETTINGS_PREFS_KEY = "finpulse_settings_preferences";
export const SETTINGS_PROFILE_KEY = "finpulse_settings_profile_name";
const PAPER_TRADING_USER_KEY = "finpulse_paper_user_id";

const defaultSettingsPreferences: SettingsPreferenceState = {
  priceAlerts: true,
  scannerSignals: true,
  squareOffWarnings: true,
  newsAlerts: true,
  defaultCapital: 10000,
  defaultLeverage: "3x",
  autoSquareOff: true
};

export function readSettingsPreferences(): SettingsPreferenceState {
  try {
    const saved = localStorage.getItem(SETTINGS_PREFS_KEY);
    if (!saved) return defaultSettingsPreferences;
    return { ...defaultSettingsPreferences, ...JSON.parse(saved) } as SettingsPreferenceState;
  } catch {
    localStorage.removeItem(SETTINGS_PREFS_KEY);
    return defaultSettingsPreferences;
  }
}

export function getPaperTradingUserId(): string {
  const stored = localStorage.getItem(PAPER_TRADING_USER_KEY);
  if (stored) return stored;
  const generated = crypto.randomUUID();
  localStorage.setItem(PAPER_TRADING_USER_KEY, generated);
  return generated;
}
