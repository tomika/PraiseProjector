import { Display as PPDisplay, DisplayUpdateRequest as PPDisplayUpdateRequest } from "../../common/pp-types";
import type { WebServerApiClient, WebServerInterface } from "../../common/webserver-interface";
import type { McpBridgeRequest, McpBridgeResponse, McpServerStatus } from "../../common/mcp-bridge";
import type { PpConvBridgeResult, PpConvHttpRequest } from "../../common/pp-conv";
import type { PrintJobOptions, PrintJobResult, PrintPdfOptions } from "../../common/print-job";
import type {
  PpConvDetection,
  PpConvEngineId,
  PpConvInstallOptions,
  PpConvInstallProgress,
  PpConvInstallResult,
  PpConvSessionRestartResult,
  PpConvUpdateCheck,
} from "../../common/pp-conv-installer";
import { Settings } from "../types";

export type Display = PPDisplay;

export interface MonitorDisplay {
  id: string;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  rotation: number;
  internal: boolean;
}

export type DisplayUpdateRequest = PPDisplayUpdateRequest;

export type WindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized: boolean;
};

export interface IElectronAPI {
  // Window bounds management
  getWindowBounds?: () => Promise<WindowBounds | null>;
  setWindowBounds?: (bounds: WindowBounds) => Promise<void>;

  // Playlist file operations (optional - falls back to browser APIs)
  savePlaylistFile?: (content: string) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  loadPlaylistFile?: () => Promise<{ success: boolean; content?: string; error?: string }>;
  saveDatabaseFile?: (data: ArrayBuffer, defaultFileName?: string) => Promise<{ success: boolean; filePath?: string; error?: string }>;

  // Display/Monitor management (optional - for Electron projector functionality)
  getAllDisplays?: () => Promise<MonitorDisplay[]>;
  showDisplayWindow?: (displayId: string, imageData: string) => Promise<void>;
  hideDisplayWindow?: () => Promise<void>;
  isDisplayWindowOpen?: () => Promise<boolean>;

  // Current display state management (uses pp-types Display)
  setCurrentDisplay?: (display: Display) => Promise<void>;
  getMainWindowDisplayId?: () => Promise<string | null>;

  // Proxy operations
  proxyGet?: (
    baseUrl: string,
    path: string,
    headers?: Record<string, string>,
    options?: { requestId: string; timeoutMs?: number; clearCookiesAfterSnapshot?: boolean }
  ) => Promise<{ data: unknown; ppHeaders: Record<string, string> } | { error: { message: string; status?: number; data?: unknown } }>;
  proxyPost?: (
    baseUrl: string,
    path: string,
    data: unknown,
    headers?: Record<string, string>,
    options?: { requestId: string; timeoutMs?: number; clearCookiesAfterSnapshot?: boolean }
  ) => Promise<{ data: unknown; ppHeaders: Record<string, string> } | { error: { message: string; status?: number; data?: unknown } }>;
  proxyAbort?: (requestId: string) => void;

  // pp-conv conversion service (pictures, PDFs, recordings), reached from the main process
  ppConv?: {
    request: (requestId: string, baseUrl: string, request: PpConvHttpRequest) => Promise<PpConvBridgeResult>;
    abort: (requestId: string) => void;
  };
  // Installing pp-conv on this computer with Podman, Docker or wslc
  ppConvInstaller?: {
    detect: () => Promise<PpConvDetection>;
    install: (options: PpConvInstallOptions) => Promise<PpConvInstallResult>;
    start: (engine: PpConvEngineId) => Promise<PpConvInstallResult>;
    /** Restarts the wslc session that stopped answering (every container in it stops): only after the user agreed. */
    restartSession: (engine: PpConvEngineId) => Promise<PpConvSessionRestartResult>;
    /** The installed version against GitHub's latest; `force` asks GitHub even when it was asked recently. */
    checkUpdate: (force?: boolean) => Promise<PpConvUpdateCheck>;
    declineUpdate: (commit: string) => void;
    cancel: () => void;
    onProgress: (callback: (progress: PpConvInstallProgress) => void) => () => void;
  };

  // General WebServer API request handler
  onWebserverApiRequest?: (
    callback: (apiRequest: {
      requestId?: string;
      method: string;
      path: string;
      query: Record<string, unknown>;
      body: unknown;
      headers: Record<string, unknown>;
      client?: WebServerApiClient;
    }) => void
  ) => () => void;
  sendWebserverApiResponse?: (response: { requestId?: string; status?: number; data: unknown; headers?: Record<string, string> }) => void;

  // Built-in MCP server bridge (see common/mcp-bridge.ts)
  onMcpRequest?: (callback: (request: McpBridgeRequest) => void) => () => void;
  sendMcpResponse?: (response: McpBridgeResponse) => void;
  getMcpStatus?: () => Promise<McpServerStatus>;
  regenerateMcpToken?: () => Promise<McpServerStatus>;

  // Close guard: while registered, closing the main window first asks the page.
  setCloseGuard?: (registered: boolean) => void;
  onCloseRequested?: (callback: () => void) => () => void;
  answerCloseRequest?: (proceed: boolean) => void;

  // Settings sync - frontend pushes settings to backend
  syncSettings?: (settings: Settings) => void;

  // Localization sync - frontend pushes language change (and string tables on first call) to backend
  updateLocalization?: (payload: { language: "en" | "hu"; strings?: Record<string, Record<string, string>> }) => void;

  // Sync leader name (for UDP offer - C# uses cmbLeader.Text which is the name, not ID)
  syncLeaderName?: (leaderName: string) => void;
  /** Announces the shared settings profiles revision to the webserver and PPD followers. */
  syncSettingsProfilesRev?: (rev: string) => void;
  /** Announces the projected message in short and its part on show to the webserver and PPD followers. */
  syncMessageState?: (state: string, view?: Record<string, unknown>) => void;

  // Internal Electron display window update (lossless frame)
  setDisplayWindowImage?: (
    imageDataUrl: string | null,
    options?: { jpegQuality?: number; imageScale?: number; bgColor?: string; transient?: number }
  ) => void;

  // Get connected clients from webserver (for leader-mode client selection)
  getProjectingClientsCount?: () => Promise<number>;
  getConnectedClients?: () => Promise<Array<{ id: string; deviceName: string; isLeaderModeClient: boolean; activeProfileId?: string }>>;

  // Highlight access control - matching C# WebServer HighlightAccessRequest/HighlightChanged pattern
  onHighlightAccessRequest?: (callback: (data: { clientId: string }) => void) => () => void;
  onHighlightChanged?: (callback: (data: { line: number; section?: number; abcRange?: Display["abcRange"] }) => void) => () => void;
  respondHighlightAccess?: (clientId: string, grant: boolean) => void;
  getRemoteHighlightController?: () => Promise<string>;
  onRemoteHighlightControllerChanged?: (callback: (data: { clientId: string }) => void) => () => void;

  // Remote display/song update from web clients (matching C# SongChanged/PlayListItemChanged)
  onRemoteDisplayUpdate?: (callback: (data: DisplayUpdateRequest) => void) => () => void;

  // UDP/P2P session scanning (for local network discovery)
  // These methods now use unified P2P transport (UDP + Bluetooth)
  udpScanSessions?: (broadcastAddress?: string) => Promise<{ success: boolean; address?: string; error?: string }>;
  udpGetDiscoveredSessions?: () => Promise<P2PSessionInfo[]>;

  // P2P watch mode - matching C# EnterSessionWatchingMode/ExitSessionWatchingMode
  // Accepts either prefixed endpoint IDs (udp_xxx, bt_xxx) or legacy raw parameters
  udpStartWatching?: (deviceIdOrEndpoint: string, hostId?: string, address?: string, port?: number) => Promise<{ success: boolean; error?: string }>;
  udpStopWatching?: () => Promise<{ success: boolean }>;
  onUdpDisplayUpdate?: (callback: (display: Display) => void) => () => void;
  onUdpSessionEnded?: (callback: () => void) => () => void;

  // P2P transport status
  p2pGetStatus?: () => Promise<P2PStatus>;

  // Bluetooth settings helper (opens OS Bluetooth settings for device pairing)
  openBluetoothSettings?: () => Promise<{ success: boolean; error?: string }>;

  // Auto-updater
  getAppVersion?: () => Promise<string>;
  checkForUpdates?: () => Promise<{ available?: boolean; updateAvailable?: boolean; version?: string; error?: string }>;
  downloadUpdate?: () => Promise<{ success: boolean; error?: string }>;
  installUpdate?: () => void;
  onUpdateAvailable?: (callback: (info: { version: string }) => void) => () => void;
  onUpdateNotAvailable?: (callback: () => void) => () => void;
  onUpdateDownloadProgress?: (callback: (progress: { percent: number }) => void) => () => void;
  onUpdateDownloaded?: (callback: (info: { version: string }) => void) => () => void;

  // File/folder operations for image management
  selectFolder?: () => Promise<string | null>;
  listImagesInFolder?: (folderPath: string) => Promise<{ path: string; name: string; dataUrl?: string }[]>;
  readImageAsDataUrl?: (imagePath: string) => Promise<string | null>;

  // Cloud API host from proxy-config.json (main process)
  getCloudApiHost?: () => Promise<string>;

  // Cookie persistence for "Remember Me" feature
  persistCookies?: () => Promise<boolean>;
  /** Clear memory and disk cookies; keepSession only disables/removes disk persistence. */
  clearSessionCookies?: (options?: { keepSession?: boolean }) => Promise<boolean>;

  // Hostname for device identification
  getHostname?: () => Promise<string>;

  // UFW firewall management (Linux only; returns { supported: false } on other platforms)
  ufwManage?: (
    action: "status" | "apply" | "remove",
    port?: number
  ) => Promise<{
    supported?: boolean;
    installed?: boolean;
    enabled?: boolean;
    success?: boolean;
    error?: string;
  }>;

  // Backend logging access
  logs?: {
    get: () => Promise<LogEntry[]>;
    clear: () => Promise<boolean>;
    openWindow: () => Promise<boolean>;
    onEntry: (callback: (entry: LogEntry) => void) => () => void;
    sendEntry: (entry: { timestamp: number; level: string; message: string; args?: unknown[] }) => void;
  };

  // Print preview window
  print?: {
    openWindow: () => Promise<boolean>;
    /** The print window's sheets through the system print dialog (the print window only). */
    printSheets: (options: PrintJobOptions) => Promise<PrintJobResult>;
    /** The print window's sheets as a PDF the user saves through a dialog (the print window only). */
    savePdf: (options: PrintPdfOptions) => Promise<PrintJobResult>;
  };
}

/**
 * Log entry from the Electron backend
 */
export interface LogEntry {
  timestamp: number;
  level: "log" | "warn" | "error" | "info" | "debug";
  message: string;
  args?: unknown[];
  source?: "frontend" | "backend";
}

/**
 * Unified P2P session info (works across UDP and Bluetooth transports)
 */
export interface P2PSessionInfo {
  id: string; // Prefixed endpoint ID (udp_ or bt_)
  name: string;
  deviceId: string;
  hostId: string;
  url: string;
  transport: "udp" | "bluetooth";
  address?: string;
  port?: number;
  detected: number;
  protocolVersion?: number;
  capabilities?: string[];
}

/**
 * P2P transport status
 */
export interface P2PStatus {
  udpAvailable: boolean;
  bluetoothAvailable: boolean;
  isAdvertising: boolean;
  isDiscovering: boolean;
}

/**
 * @deprecated Use P2PSessionInfo instead
 * Local session discovered via UDP broadcast (legacy interface)
 */
export interface LocalSessionInfo {
  id: string;
  name: string;
  deviceId: string;
  hostId: string; // hostname from offer's "id" field
  url: string;
  address: string;
  port: number;
  detected: number;
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
    webServer?: WebServerInterface;
  }
}
