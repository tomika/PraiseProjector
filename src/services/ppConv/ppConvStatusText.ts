import type { StringKey } from "../../localization/LocalizationContext";
import type { PpConvStatus } from "../../hooks/usePpConvService";
import { PpConvError } from "./ppConvClient";
import { ppConvInputSuffixes } from "./ppConvImport";

export type PpConvStatusTone = "muted" | "success" | "danger";

type Translate = (key: StringKey) => string;

function fill(text: string, ...args: string[]): string {
  return args.reduce((result, arg, index) => result.replace(`{${index}}`, arg), text);
}

function pageOrigin(): string {
  return typeof window !== "undefined" && window.location ? window.location.origin : "";
}

/** One sentence about why a request to the service failed. */
export function ppConvErrorText(error: unknown, t: Translate, baseUrl: string): string {
  if (!(error instanceof PpConvError)) return fill(t("PpConvErrorHttp"), error instanceof Error ? error.message : String(error));
  switch (error.kind) {
    case "unreachable":
      return fill(t("PpConvErrorUnreachable"), baseUrl);
    case "cors":
      return fill(t("PpConvErrorCors"), `PPCONV_CORS_ORIGINS=${pageOrigin()}`);
    case "insecure":
      return t("PpConvErrorInsecure");
    case "unauthorized":
      return t("PpConvErrorUnauthorized");
    case "refused":
      return fill(t("PpConvErrorRefused"), error.message);
    case "invalid":
      return t("PpConvErrorInvalid");
    case "timeout":
      return t("PpConvErrorTimeout");
    case "too-large":
      return t("PpConvErrorTooLarge");
    case "rejected":
      return fill(t("PpConvErrorRejected"), error.message);
    default:
      return fill(t("PpConvErrorHttp"), error.message);
  }
}

export function ppConvStatusText(status: PpConvStatus, t: Translate, baseUrl: string): { text: string; tone: PpConvStatusTone } {
  switch (status.state) {
    case "off":
      return { text: t("PpConvStatusOff"), tone: "muted" };
    case "invalid-url":
      return { text: t("PpConvStatusInvalidUrl"), tone: "danger" };
    case "checking":
      return { text: t("PpConvStatusChecking"), tone: "muted" };
    case "ready": {
      const { service } = status;
      const name = [service.name, service.version].filter(Boolean).join(" ");
      return { text: fill(t("PpConvStatusReady"), name, ppConvInputSuffixes(service.operations).join(", ")), tone: "success" };
    }
    case "error":
      return { text: ppConvErrorText(status.error, t, baseUrl), tone: "danger" };
  }
}
