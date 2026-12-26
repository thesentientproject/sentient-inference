export interface AccentColors {
  primary: string;
  secondary: string;
}

export const DEFAULT_ACCENT: AccentColors = { primary: "#8b5cf6", secondary: "#22d3ee" };

const STORAGE_KEY = "sentinel_accent_v2";
const HEX = /^#[0-9a-fA-F]{6}$/;

export function normalizeAccent(raw: unknown): AccentColors {
  const p = raw as { primary?: unknown; secondary?: unknown } | null;
  const primary = typeof p?.primary === "string" && HEX.test(p.primary) ? p.primary.toLowerCase() : DEFAULT_ACCENT.primary;
  const secondary = typeof p?.secondary === "string" && HEX.test(p.secondary) ? p.secondary.toLowerCase() : DEFAULT_ACCENT.secondary;
  return { primary, secondary };
}

export function loadAccent(): AccentColors {
  try {
    return normalizeAccent(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null"));
  } catch {
    return DEFAULT_ACCENT;
  }
}

export function applyAccent(accent: AccentColors) {
  const safe = normalizeAccent(accent);
  const root = document.documentElement;
  root.style.setProperty("--accent", safe.primary);
  root.style.setProperty("--accent-hover", safe.primary);
  root.style.setProperty("--accent-cyan", safe.secondary);
  root.style.setProperty("--gradient-accent", `linear-gradient(100deg, ${safe.primary} 0%, ${safe.primary} 48%, ${safe.secondary} 100%)`);
  root.style.setProperty("--accent-soft", `${safe.primary}29`);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(safe));
}

export function clearAccent() {
  const root = document.documentElement;
  for (const prop of ["--accent", "--accent-hover", "--accent-cyan", "--gradient-accent", "--accent-soft"]) {
    root.style.removeProperty(prop);
  }
  localStorage.removeItem(STORAGE_KEY);
}
