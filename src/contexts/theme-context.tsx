"use client";
import { createContext, useContext, useEffect } from "react";
const ThemeContext = createContext({
  theme: "light" as const,
  toggleTheme: () => {},
});
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "light";
    try {
      localStorage.removeItem("theme");
    } catch {
      /* Storage may be disabled. */
    }
  }, []);
  return (
    <ThemeContext.Provider value={{ theme: "light", toggleTheme: () => {} }}>
      {children}
    </ThemeContext.Provider>
  );
}
export function useTheme() {
  return useContext(ThemeContext);
}
