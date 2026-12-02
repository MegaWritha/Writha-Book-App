import React, { createContext, useContext, useState, useMemo, useEffect, useCallback, ReactNode } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Colors, { ThemeColors } from "@/constants/colors";

const THEME_STORAGE_KEY = "writha:appearance:v1";

interface Settings {
  fontSize: number;
  fontFamily: string;
}

interface ThemeContextValue {
  isDark: boolean;
  colors: any;
  toggleNightMode: () => void;
  setNightMode: (enabled: boolean) => void;
  settings: Settings;
  updateSettings: (newSettings: Partial<Settings>) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Writha starts in light mode regardless of the device's system setting.
  const [isDark, setIsDark] = useState(false);
  const [isThemeReady, setIsThemeReady] = useState(false);
  const [settings, setSettings] = useState<Settings>({
    fontSize: 18,
    fontFamily: "serif",
  });

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (active && (saved === "dark" || saved === "light")) {
          setIsDark(saved === "dark");
        }
      })
      .catch((error) => console.warn("Could not load appearance preference:", error))
      .finally(() => { if (active) setIsThemeReady(true); });
    return () => { active = false; };
  }, []);

  const colors = isDark ? Colors.dark : Colors.light;

  const setNightMode = useCallback((enabled: boolean) => {
    setIsDark(enabled);
    AsyncStorage.setItem(THEME_STORAGE_KEY, enabled ? "dark" : "light")
      .catch((error) => console.warn("Could not save appearance preference:", error));
  }, []);

  const toggleNightMode = useCallback(() => {
    setIsDark((current) => {
      const next = !current;
      AsyncStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light")
        .catch((error) => console.warn("Could not save appearance preference:", error));
      return next;
    });
  }, []);

  const updateSettings = (newSettings: Partial<Settings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
  };

  const value = useMemo(() => ({
    isDark,
    colors,
    toggleNightMode,
    setNightMode,
    settings,
    updateSettings,
  }), [isDark, colors, settings, toggleNightMode, setNightMode]);

  if (!isThemeReady) return null;

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
