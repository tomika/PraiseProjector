import React from "react";
import { useLocalization } from "./LocalizationContext";
import { TooltipTextsContext, tooltipTexts } from "./tooltipTexts";
import { useSettings } from "../hooks/useSettings";

export { useTooltips, type TooltipKey } from "./tooltipTexts";

export const TooltipProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { language } = useLocalization();
  const { settings } = useSettings();
  // Respect the showTooltips setting
  return <TooltipTextsContext.Provider value={tooltipTexts(language, settings?.showTooltips ?? true)}>{children}</TooltipTextsContext.Provider>;
};
