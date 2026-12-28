import React, { useContext, useMemo } from "react";
import { hotStableContext } from "../utils/hotStableContext";
import { readPersistedSettings } from "../services/settingsStore";
import { useLocalization, type Language } from "./LocalizationContext";
import enTooltips from "./tooltips.en.json";
import huTooltips from "./tooltips.hu.json";

/** The tooltip texts without the app's settings context, so that the client view can use them too. */

// Type for tooltip keys
export type TooltipKey = keyof typeof enTooltips;

// Available tooltip translations
const tooltips: Record<Language, typeof enTooltips> = {
  en: enTooltips,
  hu: huTooltips,
};

export interface TooltipTexts {
  getTooltip: (key: TooltipKey) => string | undefined;
  tt: (key: TooltipKey) => string | undefined; // Shorter alias
  /** The tooltip text even when tooltips are switched off: accessible names (aria-label). */
  tl: (key: TooltipKey) => string;
}

export const TooltipTextsContext = hotStableContext<TooltipTexts | undefined>(import.meta.hot, "tooltipContext", undefined);

export function tooltipTexts(language: Language, shown: boolean): TooltipTexts {
  const tl = (key: TooltipKey): string => tooltips[language][key] || tooltips.en[key] || key;
  const tt = (key: TooltipKey) => (shown ? tl(key) : undefined);
  return { getTooltip: tt, tt, tl };
}

/** For a tree without `SettingsProvider` (the client view, the message window). */
export const PersistedTooltipProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language } = useLocalization();
  const texts = useMemo(() => tooltipTexts(language, readPersistedSettings().showTooltips !== false), [language]);
  return <TooltipTextsContext.Provider value={texts}>{children}</TooltipTextsContext.Provider>;
};

// Hook to use tooltips
export const useTooltips = () => {
  const context = useContext(TooltipTextsContext);
  if (!context) {
    throw new Error("useTooltips must be used within a TooltipProvider");
  }
  return context;
};
