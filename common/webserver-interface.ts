import { Display, PlaylistEntry } from "./pp-types";
import { ApiResponse } from "./ipc-types";

export type WebServerRemoteDisplayUpdate = {
  command: "song_update" | "display_update";
  id: string;
  /** Absent in an id-only update: the song shown keeps its highlight. */
  from?: number;
  to?: number;
  section?: number;
  abcRange?: Display["abcRange"];
  sectionRepeatCounts?: Display["sectionRepeatCounts"];
  sectionRepeatNonce?: number;
  transpose?: number;
  capo?: number;
  instructions?: string;
  title?: string;
  playlist?: PlaylistEntry[];
  /** The playlist row to show (see Display.playlistIndex); -1 = none. */
  playlistIndex?: number;
};

export type WebServerFrameOptions = {
  jpegQuality?: number;
  imageScale?: number;
  bgColor?: string;
  transient?: number;
};

export type WebServerConfig = {
  webServerEnabled?: boolean;
  webServerPort: number;
  webServerPath: string;
  webServerDomainName: string;
  webServerAcceptLanClientsOnly: boolean;
  longPollTimeout: number;
  allClientsCanUseLeaderMode: boolean;
  leaderModeClients: string[];
  stylesToClients: boolean;
  chordProStyles?: unknown;
};

export type WebServerSyncUpdate =
  | { kind: "config"; config: WebServerConfig }
  | { kind: "display"; display: Display }
  | { kind: "frame"; imageDataUrl: string | null; options?: WebServerFrameOptions }
  | { kind: "leader"; leaderName: string }
  | { kind: "appAssets"; assets: string[] }
  /** The shared settings profiles revision announced to followers (`Display.settingsProfilesRev`). */
  | { kind: "settingsProfilesRev"; rev: string }
  /** The projected message in short and its part on show, announced to followers (`Display.messageState`, `messageView`). */
  | { kind: "messageState"; state: string; view?: Record<string, unknown> };

export type WebServerConnectedClient = {
  id: string;
  deviceName: string;
  isLeaderModeClient: boolean;
  /** Explicit when the backend can distinguish a live row from a saved rule. */
  isConnected?: boolean;
  /** The host profile active on this client (its id on the host), when it reports one. */
  activeProfileId?: string;
};

export type WebServerQuery = { kind: "clients"; projectingOnly?: boolean } | { kind: "highlightController" };

export type WebServerQueryResult =
  | {
      kind: "clients";
      clients: WebServerConnectedClient[];
      count: number;
    }
  | {
      kind: "highlightController";
      clientId: string;
    };

/** The requesting client as the webserver identified it (set by the server, never taken from request headers). */
export type WebServerApiClient = {
  /** MAC address when resolved, the IP otherwise (the identifier of the leader list). */
  id: string;
  ip?: string;
  mac?: string;
  deviceName?: string;
  /** The request came from the host machine itself. */
  local?: boolean;
};

export type WebServerApiRequest = {
  requestId: string;
  method: string;
  path: string;
  query: Record<string, unknown>;
  body: unknown;
  headers: Record<string, unknown>;
  client?: WebServerApiClient;
};

export type WebServerApiResponse = ApiResponse & {
  requestId: string;
};

export type WebServerResponse =
  | {
      kind: "api";
      response: WebServerApiResponse;
    }
  | {
      kind: "highlightAccess";
      clientId: string;
      grant: boolean;
    };

export type WebServerEvent =
  | {
      kind: "remoteDisplayUpdate";
      update: WebServerRemoteDisplayUpdate;
    }
  | {
      kind: "apiRequest";
      request: WebServerApiRequest;
    }
  | {
      kind: "highlightAccessRequest";
      clientId: string;
    }
  | {
      kind: "highlightChanged";
      line: number;
      section?: number;
      abcRange?: Display["abcRange"];
    }
  | {
      kind: "highlightControllerChanged";
      clientId: string;
    };

export interface WebServerInterface {
  sync(update: WebServerSyncUpdate): Promise<void>;
  query(request: WebServerQuery): Promise<WebServerQueryResult>;
  respond(response: WebServerResponse): Promise<void>;
  onEvent(callback: (event: WebServerEvent) => void): () => void;
}

// Kotlin/JavascriptInterface-friendly wire contract.
export interface WebServerNativeWireInterface {
  syncJson(payloadJson: string): string | Promise<string>;
  queryJson(payloadJson: string): string | Promise<string>;
  respondJson(payloadJson: string): string | Promise<string>;
  registerEventSink?(sinkName: string): boolean | Promise<boolean>;
}
