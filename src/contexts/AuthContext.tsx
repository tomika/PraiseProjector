import React, { useState, useRef, useContext, useEffect, ReactNode, useCallback } from "react";
import { hotStableContext } from "../utils/hotStableContext";
import { SessionResponse } from "../../common/pp-types";
import { basicLoginAuthorization, cloudApi, isAccessToken, isCloudApiErrorKind } from "../../common/cloudApi";
import { cloudApiBaseUrl } from "../config";
import { Database, DatabaseSwitchSupersededError } from "../../db-common/Database";

type AuthStatus = "guest" | "authenticated" | "offline";

interface AuthContextType {
  authStatus: AuthStatus;
  networkUnavailable: boolean;
  recheckNetworkAvailability: () => Promise<boolean>;
  restoreStoredSession: () => Promise<boolean>;
  isAuthenticated: boolean;
  isGuest: boolean;
  username: string | null;
  user: SessionResponse | null;
  token: string | null;
  isLoading: boolean;
  login: (username: string, password?: string) => Promise<boolean>;
  logout: () => Promise<void>;
  changeUser: () => Promise<string | null>;
  loadInitialCredentials: () => Promise<void>;
  updateToken: (newToken: string) => void;
  markSessionExpired: () => void;
  /** Persist the current session token to localStorage (called after "Remember Me" confirmation). */
  commitSession: () => void;
  onLoginSuccess?: (leaderId?: string) => void;
  setOnLoginSuccess: (callback: (leaderId?: string) => void) => void;
}

const AuthContext = hotStableContext<AuthContextType | undefined>(import.meta.hot, "authContext", undefined);
AuthContext.displayName = "AuthContext";

const shouldUseBearerHeader = typeof window !== "undefined" && !!window.electronAPI;
const AUTH_REQUEST_TIMEOUT_MS = 4_000;

/** The cloud credentials were accepted, but this device could not switch its
 * active database to the account (its stored database is unreadable, or the
 * current account's unsaved changes could not be stored), so the sign-in was
 * not applied. */
export class LocalDatabaseSwitchError extends Error {
  constructor(username: string) {
    super(`The local database could not be switched to "${username}"`);
    this.name = "LocalDatabaseSwitchError";
  }
}

export function isLocalDatabaseSwitchError(error: unknown): boolean {
  return error instanceof Error && error.name === "LocalDatabaseSwitchError";
}

async function getDeviceClientId(): Promise<string> {
  const key = "pp-client-id";
  let id = localStorage.getItem(key);
  if (!id) {
    const randomPart = Math.random().toString(36).slice(2);
    const hostname = (await window.electronAPI?.getHostname?.().catch(() => undefined)) ?? navigator.userAgent.slice(0, 20);
    id = hostname + ":" + randomPart;
    localStorage.setItem(key, id);
  }
  await window.hostDevice?.storePreference?.("clientId", id);
  return id;
}

async function configureNativeNotifications(sessionToken: string, acquirePermission: boolean): Promise<void> {
  const hostDevice = window.hostDevice;
  if (!hostDevice?.enableNotification) return;
  const preference = hostDevice.retrievePreference ? await Promise.resolve(hostDevice.retrievePreference("notifsEnabled")) : "";
  if (preference === "false") return;
  await Promise.resolve(hostDevice.enableNotification(sessionToken, "PraiseProjector", "PraiseProjector Notifications", 60, acquirePermission));
}

async function disableNativeNotificationRegistration(): Promise<void> {
  const hostDevice = window.hostDevice;
  if (!hostDevice) return;
  if (hostDevice.disableNotification) {
    await Promise.resolve(hostDevice.disableNotification());
  } else if (hostDevice.enableNotification) {
    // Compatibility with older Android hosts where an empty token was the
    // notification-unregister operation.
    await Promise.resolve(hostDevice.enableNotification("", "PraiseProjector", "PraiseProjector Notifications", 60, false));
  }
  await Promise.resolve(hostDevice.cancelAllNotifications?.());
}

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<SessionResponse | null>(null);
  const [token, _setToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const setToken = (t: string | null) => {
    tokenRef.current = t;
    _setToken(t);
  };
  const [username, _setUsername] = useState<string | null>(null);
  const usernameRef = useRef<string | null>(null);
  const setUsername = (value: string | null) => {
    usernameRef.current = value;
    _setUsername(value);
  };
  const persistSessionRef = useRef(!shouldUseBearerHeader);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("guest");
  const [networkUnavailable, setNetworkUnavailable] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isVerificationPending, setIsVerificationPending] = useState(false);
  const [onLoginSuccess, setOnLoginSuccessCallback] = useState<((leaderId?: string) => void) | undefined>();
  const guestCookieCleanupRetriedRef = useRef(false);
  // Monotonic auth-intent counter. Every login/logout bumps it so a backgrounded
  // logout can tell whether it still represents the current intent before it wipes
  // cookies. Guards against a stale logout clearing a newer session's cookie jar.
  const authEpochRef = useRef(0);
  const authRequestControllerRef = useRef<AbortController | null>(null);
  const credentialLoadRef = useRef<Promise<void> | null>(null);
  // This provider chooses the first account to open (the stored sign-in). Held
  // already while rendering: descendants' effects ask for the database before
  // this provider's own effect starts the startup load, which releases it.
  useState(() => Database.holdInitialOpen());

  const beginAuthChange = useCallback(() => {
    authEpochRef.current++;
    authRequestControllerRef.current?.abort();
    credentialLoadRef.current = null;
    cloudApi.resetSession();
    setIsVerificationPending(false);
    return authEpochRef.current;
  }, []);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== cloudApi.getSessionStateKey() || event.newValue !== "signed-out") return;
      if (cloudApi.isSessionEnabled() || (!usernameRef.current && !tokenRef.current)) return;
      beginAuthChange();
      cloudApi.setSessionEnabled(false);
      authRequestControllerRef.current = null;
      setUser(null);
      setToken(null);
      setUsername(null);
      setAuthStatus("guest");
      setNetworkUnavailable(false);
      cloudApi.setFixedHeader("X-PP-Expected-User", "");
      setIsLoading(true);
      const epoch = authEpochRef.current;
      // A guest identity over the previous account's database is safe: no cloud
      // session is active. A failed switch only leaves that database open.
      void Database.switchUser("")
        .catch((error) => console.error("Auth", "Could not switch to the guest database after a sign-out in another window", error))
        .finally(() => {
          if (authEpochRef.current === epoch) setIsLoading(false);
        });
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [beginAuthChange]);

  const setOnLoginSuccess = useCallback((callback: (leaderId?: string) => void) => {
    setOnLoginSuccessCallback(() => callback);
  }, []);

  /** Persist tokens from a successful session response.
   *  When `persist` is true (default), the access token is written to
   *  localStorage so it can survive page reloads / short app restarts.
   *  Set `persist=false` for fresh logins until the user decides on "Remember Me". */
  const applySession = useCallback((session: SessionResponse, persist = true, acquireNotifications = false) => {
    persistSessionRef.current = persist;
    setUser(session);
    setToken(session.token);
    setNetworkUnavailable(false);
    cloudApi.setToken(shouldUseBearerHeader ? session.token : null);
    cloudApi.setFixedHeader("X-PP-Expected-User", session.login);
    setAuthStatus("authenticated");
    localStorage.removeItem("auth_token");
    if (persist) {
      localStorage.setItem("pp_session_token", session.token);
    } else {
      // Remove stale token from a previous user so it doesn't get sent on restart.
      localStorage.removeItem("pp_session_token");
    }
    if (session.token)
      void configureNativeNotifications(session.token, acquireNotifications).catch((error) =>
        console.error("Notifications", "Failed to configure native notifications", error)
      );
  }, []);

  const verifySession = async (
    username: string,
    authToken?: string | null,
    options?: { signal?: AbortSignal; epoch?: number }
  ): Promise<SessionResponse | null> => {
    try {
      if (options?.signal?.aborted || (options?.epoch !== undefined && authEpochRef.current !== options.epoch)) return null;
      const authType = authToken ? (authToken.startsWith("Bearer ") ? "Bearer" : authToken.startsWith("Basic ") ? "Basic" : "raw") : "cookie-only";
      console.debug("[Auth] verifySession:", { username, authType });
      const clientId = await getDeviceClientId();
      if (options?.signal?.aborted || (options?.epoch !== undefined && authEpochRef.current !== options.epoch)) return null;
      const response = await cloudApi.fetchSession(clientId, {
        authToken: authToken ?? null,
        skipRefresh: true,
        signal: options?.signal,
        timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
      });
      if (options?.epoch !== undefined && authEpochRef.current !== options.epoch) return null;
      if (response.login === username) {
        console.debug("[Auth] verifySession: success for", username);
        return response;
      }
      // Another tab may have logged in as a different user. Reject this restore
      // without logging that newer session out of the shared browser cookie jar.
      console.debug("[Auth] verifySession: login mismatch, expected", username, "got", response.login);
      return null;
    } catch (error) {
      if (!isCloudApiErrorKind(error, "auth")) {
        throw error;
      }
      console.debug("[Auth] verifySession: failed", error instanceof Error ? error.message : error);
      return null;
    }
  };

  const performCredentialLoad = useCallback(async () => {
    const myEpoch = authEpochRef.current;
    const controller = new AbortController();
    authRequestControllerRef.current = controller;

    setIsLoading(true);
    setIsVerificationPending(true);
    try {
      const storedUsername = localStorage.getItem("auth_username")?.trim() || "";
      // At startup the stored account's local database opens before anything is
      // awaited, and every consumer waits for it (Database.holdInitialOpen). Null
      // when an account is already open.
      const initialOpen = Database.openInitialAccount(storedUsername);
      // Awaited below; settled here so a failure is never reported as unhandled.
      initialOpen?.catch(() => undefined);

      // The local database first: it needs neither the cloud endpoint nor the
      // client id, so a failing cloud setup below cannot leave it undecided.
      if (storedUsername) {
        setUsername(storedUsername);
        try {
          // The startup open is not superseded: a sign-in or sign-out meanwhile
          // queues its own switch after it, and no session is applied before.
          if (initialOpen) await initialOpen;
          // Superseded (e.g. a sign-out in another window meanwhile): never
          // publish this account's database after the identity has changed.
          await Database.switchUser(storedUsername, { isCurrent: () => authEpochRef.current === myEpoch });
        } catch (error) {
          if (error instanceof DatabaseSwitchSupersededError || authEpochRef.current !== myEpoch) return;
          // The stored account's database could not be opened (the database
          // reports this to the user). Its cloud session must never be restored
          // over another account's database: run as a guest instead. The stored
          // credentials are kept, so a later start opens the account again.
          console.error("Auth", `The local database of "${storedUsername}" could not be opened; continuing as a guest`, error);
          setUsername(null);
          setUser(null);
          setToken(null);
          setNetworkUnavailable(false);
          cloudApi.setToken(null);
          cloudApi.setFixedHeader("X-PP-Expected-User", "");
          cloudApi.setSessionEnabled(false);
          setAuthStatus("guest");
          try {
            await Database.switchUser("");
          } catch (guestError) {
            console.error("Auth", "The guest database could not be opened either", guestError);
          }
          return;
        }
      } else {
        setUsername(null);
        setUser(null);
        setToken(null);
        setNetworkUnavailable(false);
        cloudApi.setToken(null);
        cloudApi.setFixedHeader("X-PP-Expected-User", "");
        cloudApi.setSessionEnabled(false);

        // Switch to the guest (anonymous) database without a cloud round-trip.
        // The DB switch is local; the gated effects
        // (App state restore / playlist song load) safely proceed once it is done
        // — they re-resolve the ready database via Database.waitForReady().
        setAuthStatus("guest");
        if (initialOpen) {
          try {
            await initialOpen;
          } catch (error) {
            console.error("Auth", "The guest database could not be opened", error);
          }
        }
        if (Database.getCurrentUsername() !== "") {
          await Database.switchUser("");
        }
      }
      if (authEpochRef.current !== myEpoch) return;

      // In Electron, resolve the cloud API base URL from the main process (proxy-config.json)
      // before any API calls (isLoading stays set until then). Without this, the renderer falls
      // back to window.location.origin which is file:// in production builds, causing proxy
      // validation to fail.
      if (window.electronAPI?.getCloudApiHost) {
        const host = await window.electronAPI.getCloudApiHost();
        if (authEpochRef.current !== myEpoch) return;
        if (host) {
          cloudApi.setBaseUrl(host);
        }
      } else {
        // Web mode: use the build-time / runtime resolved base URL
        cloudApi.setBaseUrl(cloudApiBaseUrl);
      }

      // Set clientId early so cloudApi can use it for automatic token refresh.
      const clientId = await getDeviceClientId();
      if (authEpochRef.current !== myEpoch) return;
      cloudApi.setClientId(clientId);

      const storedLegacyToken = localStorage.getItem("auth_token")?.trim() || "";
      const storedSessionToken = tokenRef.current || localStorage.getItem("pp_session_token")?.trim() || "";
      if (localStorage.getItem("pp_session_token")) persistSessionRef.current = true;
      cloudApi.setFixedHeader("X-PP-Expected-User", storedUsername);
      console.debug("[Auth] loadInitialCredentials:", {
        hasUsername: !!storedUsername,
        hasSessionToken: !!storedSessionToken,
        hasLegacyToken: !!storedLegacyToken,
        isElectron: !!window.electronAPI,
      });

      // The local database is now ready. Unblock the UI immediately so offline
      // startup (state restore + playlist song switching) is never gated on the
      // network session verification below, which hangs until the TCP timeout
      // when offline. Verification still runs and is awaited (so
      // restoreStoredSession() reflects its outcome), but only updates auth
      // state — it no longer holds up local rendering.
      setIsLoading(false);
      // Guest API requests omit credentials even if an offline logout left
      // HttpOnly cookies behind. The online cleanup effect can revoke them.
      if (!storedUsername) return;

      let session: SessionResponse | null = null;
      let networkUnavailable = false;

      // Only a legacy long-lived token can restore the session as a Bearer. A v2
      // access token is renewed with the refresh cookie (see fetchSession), which
      // is exactly the cookie-only attempt below; sending it first would repeat
      // the same /session request whenever renewal is rejected.
      if (storedSessionToken && !isAccessToken(storedSessionToken)) {
        console.debug("[Auth] loadInitialCredentials: trying Bearer token");
        try {
          session = await verifySession(storedUsername, `Bearer ${storedSessionToken}`, {
            signal: controller.signal,
            epoch: myEpoch,
          });
        } catch (error) {
          if (isCloudApiErrorKind(error, "network")) {
            networkUnavailable = true;
          } else {
            throw error;
          }
        }
      }

      // If Bearer token failed or was missing, try cookie-only session renewal.
      // In browser mode the browser sends the HttpOnly pp_refresh cookie; in
      // Electron mode the proxy cookie jar does the same.
      if (!session && !networkUnavailable) {
        console.debug("[Auth] loadInitialCredentials: trying cookie-only renewal");
        try {
          session = await verifySession(storedUsername, null, { signal: controller.signal, epoch: myEpoch });
        } catch (error) {
          if (isCloudApiErrorKind(error, "network")) {
            networkUnavailable = true;
          } else {
            throw error;
          }
        }
      }

      // Backward-compatible fallback for older deployments that stored token in localStorage.
      if (!session && !networkUnavailable && storedLegacyToken) {
        console.debug("[Auth] loadInitialCredentials: trying legacy token");
        try {
          session = await verifySession(storedUsername, storedLegacyToken, {
            signal: controller.signal,
            epoch: myEpoch,
          });
        } catch (error) {
          if (isCloudApiErrorKind(error, "network")) {
            networkUnavailable = true;
          } else {
            throw error;
          }
        }
      }

      if (authEpochRef.current !== myEpoch) return;

      if (session) {
        console.debug("[Auth] loadInitialCredentials: session restored for", storedUsername);
        applySession(session, persistSessionRef.current);
        return;
      }

      if (networkUnavailable) {
        console.debug("[Auth] loadInitialCredentials: network unavailable, preserving stored session data");
        setUser(null);
        setToken(null);
        setNetworkUnavailable(true);
        cloudApi.setToken(null);
        setAuthStatus("offline");
        return;
      }

      console.debug("[Auth] loadInitialCredentials: all methods failed, setting offline");
      localStorage.removeItem("auth_token");
      localStorage.removeItem("pp_session_token");
      await window.electronAPI?.clearSessionCookies?.();
      if (authEpochRef.current !== myEpoch) return;
      setUser(null);
      setToken(null);
      setNetworkUnavailable(false);
      cloudApi.setToken(null);
      setAuthStatus("offline");
    } catch (error) {
      if (authEpochRef.current !== myEpoch) return;
      if (!isCloudApiErrorKind(error, "aborted")) {
        console.error("Auth", "Failed to load initial credentials", error);
        // Keep stored credentials on outages, rate limits and invalid server
        // responses. Only a definitive auth failure above may discard them.
        setUser(null);
        setToken(null);
        cloudApi.setToken(null);
        setNetworkUnavailable(isCloudApiErrorKind(error, "network"));
        setAuthStatus(usernameRef.current ? "offline" : "guest");
      }
    } finally {
      // Opened (the stored account or the guest fallback), superseded by a
      // sign-in/out that switches itself, or failed: consumers may stop waiting.
      Database.releaseInitialOpen();
      if (authRequestControllerRef.current === controller) {
        authRequestControllerRef.current = null;
      }
      if (authEpochRef.current === myEpoch) {
        setIsVerificationPending(false);
        setIsLoading(false);
      }
    }
  }, [applySession]);

  const loadInitialCredentials = useCallback((): Promise<void> => {
    // Never run two loads concurrently (e.g. React StrictMode double-mount): the
    // server may rotate the session token on first use, so a second parallel
    // request with the same token would get 401. Share completion as well as the
    // request: callers restoring a session must wait for an already-running
    // startup verification to apply its result.
    if (credentialLoadRef.current) return credentialLoadRef.current;
    // A restore must not abort an explicit login/logout already in progress.
    if (authRequestControllerRef.current) return Promise.resolve();
    const request = performCredentialLoad();
    credentialLoadRef.current = request;
    const clear = () => {
      if (credentialLoadRef.current === request) credentialLoadRef.current = null;
    };
    void request.then(clear, clear);
    return request;
  }, [performCredentialLoad]);

  // The startup load: it opens the first account and releases the hold above,
  // so this provider starts it itself (shared with any earlier restore call).
  useEffect(() => {
    void loadInitialCredentials();
  }, [loadInitialCredentials]);

  const login = async (username: string, password?: string): Promise<boolean> => {
    if (!password) return false;
    // Invalidate any in-flight logout so its backgrounded cookie-clear cannot wipe
    // the session cookie this login is about to establish.
    const myEpoch = beginAuthChange();
    const controller = new AbortController();
    authRequestControllerRef.current = controller;
    setUser(null);
    setToken(null);
    localStorage.removeItem("pp_session_token");
    localStorage.removeItem("auth_token");
    setIsLoading(true);
    try {
      const authToken = basicLoginAuthorization(username, password);
      const clientId = await getDeviceClientId();
      if (authEpochRef.current !== myEpoch) return false;
      cloudApi.setClientId(clientId);
      // Explicit user switch/login: clear fixed expected-user header so the
      // session request is not constrained by the previous authenticated user.
      cloudApi.setFixedHeader("X-PP-Expected-User", "");
      // Clear active HttpOnly cookie auth before switching users so the new
      // login cannot be shadowed by stale cookies from a previous account.
      try {
        cloudApi.setToken(null);
        await cloudApi.logoutSession(clientId, {
          signal: controller.signal,
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          clearCookiesAfterSnapshot: true,
        });
      } catch {
        // Ignore pre-login logout errors and continue with explicit credentials.
      }
      if (authEpochRef.current !== myEpoch) return false;
      const session = await verifySession(username, authToken, { signal: controller.signal, epoch: myEpoch });
      if (authEpochRef.current !== myEpoch) return false;
      if (session && session.token) {
        // Switch the local database BEFORE applying the identity. A failed
        // switch publishes nothing, so the previous identity stays over its
        // still-active database; the new cloud session must never be applied
        // over another account's data (a sync would upload it there). A newer
        // sign-in/out supersedes this one: the switch is then abandoned inside
        // the switch queue, right before publishing, so this account's
        // database never becomes active under another identity.
        try {
          await Database.switchUser(username, { isCurrent: () => authEpochRef.current === myEpoch });
        } catch (error) {
          // Superseded: the newer attempt owns the session and its cookies.
          if (error instanceof DatabaseSwitchSupersededError || authEpochRef.current !== myEpoch) return false;
          console.error("Auth", `The local database could not be switched to "${username}"; sign-in cancelled`, error);
          try {
            // Revoke the session just created for the rejected sign-in.
            await cloudApi.logoutSession(clientId, {
              signal: controller.signal,
              timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
              clearCookiesAfterSnapshot: true,
            });
          } catch {
            // Best effort: the session was never applied locally.
          }
          throw new LocalDatabaseSwitchError(username);
        }
        if (authEpochRef.current !== myEpoch) return false;

        // Don't persist session token yet — wait for "Remember Me" decision.
        // In non-Electron mode, always persist (browser cookies handle refresh).
        const isElectron = typeof window !== "undefined" && !!window.electronAPI;
        applySession(session, !isElectron, true);
        setUsername(username);
        localStorage.setItem("auth_username", username);

        if (onLoginSuccess) {
          onLoginSuccess(session.leaderId);
        }

        return true;
      }
      setNetworkUnavailable(false);
      setAuthStatus(usernameRef.current ? "offline" : "guest");
      return false;
    } catch (error) {
      if (authEpochRef.current !== myEpoch) return false;
      if (isLocalDatabaseSwitchError(error)) {
        setNetworkUnavailable(false);
        setAuthStatus(usernameRef.current ? "offline" : "guest");
        throw error;
      }
      if (isCloudApiErrorKind(error, "network")) {
        setNetworkUnavailable(true);
        setAuthStatus(usernameRef.current ? "offline" : "guest");
        throw error;
      }
      console.error("Auth", "Login failed", error);
      setNetworkUnavailable(false);
      setAuthStatus(usernameRef.current ? "offline" : "guest");
      return false;
    } finally {
      if (authRequestControllerRef.current === controller) {
        authRequestControllerRef.current = null;
      }
      if (authEpochRef.current === myEpoch) setIsLoading(false);
    }
  };

  const logout = async () => {
    // Snapshot this logout's intent. A later login/logout bumps the epoch, letting
    // the backgrounded task below detect it has been superseded.
    const myEpoch = beginAuthChange();
    cloudApi.setSessionEnabled(false);
    const controller = new AbortController();
    authRequestControllerRef.current = controller;
    setIsLoading(true);
    let logoutRequestStarted = false;
    try {
      try {
        await disableNativeNotificationRegistration();
      } catch (error) {
        console.error("Notifications", "Failed to disable native notifications", error);
      }
      if (authEpochRef.current !== myEpoch) return;
      const clientId = await getDeviceClientId();
      if (authEpochRef.current !== myEpoch) return;
      cloudApi.setClientId(clientId);
      cloudApi.setToken(null);
      // The server-side logout must not block the local sign-out: when offline it
      // would hang until the TCP timeout. Fire it in the background and clear the
      // persisted cookies only AFTER the request has been sent (so the logout
      // request still carries the session cookie), while the local sign-out below
      // runs immediately.
      logoutRequestStarted = true;
      void (async () => {
        try {
          await cloudApi.logoutSession(clientId, {
            signal: controller.signal,
            timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
            clearCookiesAfterSnapshot: true,
          });
        } catch (error) {
          if (!isCloudApiErrorKind(error, "aborted")) {
            console.error("Auth", "Logout API call failed", error);
          }
        } finally {
          if (authRequestControllerRef.current === controller) {
            authRequestControllerRef.current = null;
          }
        }
      })();
    } catch (error) {
      // Local sign-out (below) must always run, even if resolving the client id
      // fails — never let logout() reject.
      console.error("Auth", "Logout failed", error);
    } finally {
      if (authEpochRef.current === myEpoch && !logoutRequestStarted) {
        await window.electronAPI?.clearSessionCookies?.();
        if (authRequestControllerRef.current === controller) authRequestControllerRef.current = null;
      }
      if (authEpochRef.current === myEpoch) {
        setUser(null);
        setToken(null);
        setUsername(null);
        setAuthStatus("guest");
        setNetworkUnavailable(false);
        cloudApi.setToken(null);
        cloudApi.setFixedHeader("X-PP-Expected-User", "");
        localStorage.removeItem("auth_username");
        localStorage.removeItem("auth_token");
        localStorage.removeItem("pp_session_token");

        // The identity is cleared first: a guest identity over the previous
        // account's database is safe (no cloud session). A failed switch, e.g.
        // unsaved changes that cannot be stored, keeps that database open and
        // must not make logout() reject or leave the UI loading.
        try {
          await Database.switchUser("");
        } catch (error) {
          console.error("Auth", "Could not switch to the guest database after sign-out", error);
        }

        if (authEpochRef.current === myEpoch) setIsLoading(false);
      }
    }
  };

  const updateToken = useCallback(
    (newToken: string) => {
      if (newToken && usernameRef.current && !authRequestControllerRef.current) {
        setToken(newToken);
        setNetworkUnavailable(false);
        if (!username) {
          const storedUsername = localStorage.getItem("auth_username")?.trim() || "";
          if (storedUsername) {
            setUsername(storedUsername);
          }
        }
        setAuthStatus("authenticated");
        cloudApi.setToken(shouldUseBearerHeader ? newToken : null);
        localStorage.removeItem("auth_token");
        if (persistSessionRef.current) localStorage.setItem("pp_session_token", newToken);
        void configureNativeNotifications(newToken, false).catch((error) =>
          console.error("Notifications", "Failed to refresh native notification registration", error)
        );
      }
    },
    [username]
  );

  const recheckNetworkAvailability = useCallback(async (): Promise<boolean> => {
    try {
      const clientId = await getDeviceClientId();
      cloudApi.setClientId(clientId);
      cloudApi.invalidatePeekCache();
      await cloudApi.fetchPeek(true);
      setNetworkUnavailable(false);
      return true;
    } catch (error) {
      if (isCloudApiErrorKind(error, "network")) {
        setNetworkUnavailable(true);
        return false;
      }
      // Auth/HTTP errors still mean the server is reachable.
      setNetworkUnavailable(false);
      return true;
    }
  }, []);

  const restoreStoredSession = useCallback(async (): Promise<boolean> => {
    await loadInitialCredentials();
    // applySession updates this ref synchronously in every runtime. Browser
    // and Android sessions deliberately leave cloudApi's bearer token empty
    // because subsequent requests authenticate with HttpOnly cookies.
    return !!tokenRef.current;
  }, [loadInitialCredentials]);

  const markSessionExpired = useCallback(() => {
    beginAuthChange();
    authRequestControllerRef.current = null;
    setIsLoading(false);
    void disableNativeNotificationRegistration().catch((error) => console.error("Notifications", "Failed to disable native notifications", error));
    setUser(null);
    setToken(null);
    setNetworkUnavailable(false);
    cloudApi.setToken(null);
    localStorage.removeItem("auth_token");
    localStorage.removeItem("pp_session_token");
    setAuthStatus(username ? "offline" : "guest");
    cloudApi.setFixedHeader("X-PP-Expected-User", username ?? "");
    if (!username) window.electronAPI?.clearSessionCookies?.();
  }, [username, beginAuthChange]);

  const commitSession = useCallback(() => {
    const t = tokenRef.current;
    if (t) {
      persistSessionRef.current = true;
      localStorage.setItem("pp_session_token", t);
    }
  }, []);

  const changeUser = async (): Promise<string | null> => {
    await logout();
    return null;
  };

  // One-shot hardening for guest mode: if a previous authenticated cookie
  // survived an offline transition, retry server-side logout once when online.
  useEffect(() => {
    const isGuestMode = authStatus === "guest" && !username;
    if (!isGuestMode) {
      guestCookieCleanupRetriedRef.current = false;
      return;
    }
    if (isLoading || isVerificationPending || guestCookieCleanupRetriedRef.current) return;

    const tryGuestCookieCleanup = async () => {
      if (guestCookieCleanupRetriedRef.current) return;
      guestCookieCleanupRetriedRef.current = true;
      const myEpoch = authEpochRef.current;
      try {
        const clientId = await getDeviceClientId();
        if (authEpochRef.current !== myEpoch || usernameRef.current || authRequestControllerRef.current) return;
        cloudApi.setClientId(clientId);
        cloudApi.setToken(null);
        cloudApi.setFixedHeader("X-PP-Expected-User", "");
        await cloudApi.logoutSession(clientId, {
          timeoutMs: AUTH_REQUEST_TIMEOUT_MS,
          clearCookiesAfterSnapshot: true,
        });
      } catch (error) {
        console.debug("[Auth] guest cleanup retry failed", error);
      }
    };

    if (navigator.onLine) {
      void tryGuestCookieCleanup();
      return;
    }

    const handleOnline = () => {
      window.removeEventListener("online", handleOnline);
      void tryGuestCookieCleanup();
    };

    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [authStatus, username, isLoading, isVerificationPending]);

  // Listen for automatic token refresh events from cloudApi.
  // When cloudApi transparently refreshes the access token via the refresh cookie,
  // it dispatches this event so we can update React state and localStorage.
  useEffect(() => {
    const handleTokensRefreshed = (e: Event) => {
      const detail = (e as CustomEvent).detail as { accessToken?: string; login?: string };
      if (detail.accessToken && detail.login === usernameRef.current) {
        updateToken(detail.accessToken);
      }
    };

    window.addEventListener("pp-tokens-refreshed", handleTokensRefreshed);
    return () => window.removeEventListener("pp-tokens-refreshed", handleTokensRefreshed);
  }, [updateToken]);

  const value = {
    authStatus,
    networkUnavailable,
    recheckNetworkAvailability,
    restoreStoredSession,
    isAuthenticated: authStatus === "authenticated",
    isGuest: !username,
    username,
    user,
    token,
    isLoading,
    login,
    logout,
    changeUser,
    loadInitialCredentials,
    updateToken,
    markSessionExpired,
    commitSession,
    onLoginSuccess,
    setOnLoginSuccess,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
