/**
 * ClientViewApp — the client view as an embeddable React component, for hosting
 * inside the Electron desktop renderer (the "switch to new client UI" flow).
 *
 * It owns the adapter + store lifecycle (the standalone entry uses
 * mountClientView instead). `onHome` lets the host switch back to the main UI.
 */

import { useEffect, useRef, useState } from "react";
import { DirectClientApi, type DirectAuthBridge } from "../api/direct/DirectClientApi";
import { ClientViewStore } from "../controller/ClientViewStore";
import { ClientViewProvider } from "../controller/ClientViewContext";
import { ClientView } from "../ui/ClientView";
import type { ClientConfig } from "../api/ClientApi";
import { isLocalDatabaseSwitchError, useAuth } from "../../contexts/AuthContext";
import { LocalizationProvider, useLocalization } from "../../localization/LocalizationContext";
import { BootShell } from "../../shared/BootShell";
import "../ui/client-view.css";

export function ClientViewApp({ config, onHome }: { config?: ClientConfig; onHome?: () => void }) {
  const { isLoading } = useAuth();
  // The host resolves the account's local database before it first clears
  // isLoading; starting earlier can restore a saved song from the empty guest
  // database. Only that startup load gates the view: login, logout or a sign-out
  // in another tab raise isLoading again, and must not tear down the live store
  // with its dialogs, follow state and feedback.
  const [startupLoaded, setStartupLoaded] = useState(!isLoading);
  if (!isLoading && !startupLoaded) setStartupLoaded(true);

  return (
    <LocalizationProvider>{startupLoaded ? <ClientViewAppContent config={config} onHome={onHome} /> : <ClientViewLoading />}</LocalizationProvider>
  );
}

/** The app's loading screen continues while the account's database opens. */
function ClientViewLoading() {
  return <BootShell />;
}

function ClientViewAppContent({ config, onHome }: { config?: ClientConfig; onHome?: () => void }) {
  const { t } = useLocalization();
  const auth = useAuth();
  const { isAuthenticated, login, commitSession, logout, restoreStoredSession } = auth;
  const [api] = useState(() => new DirectClientApi());
  const [store] = useState(() => new ClientViewStore(api));
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);

  useEffect(() => {
    const bridge: DirectAuthBridge = {
      isAuthed: () => isAuthenticated,
      login: async (user, password, keepLoggedIn) => {
        let success: boolean;
        try {
          success = await login(user, password);
        } catch (error) {
          if (isLocalDatabaseSwitchError(error)) throw new Error(t("LoginLocalDatabaseError"));
          throw error;
        }
        if (!success) throw new Error(t("LoginFailed"));
        if (keepLoggedIn) {
          commitSession();
          await window.electronAPI?.persistCookies?.();
        } else {
          await window.electronAPI?.clearSessionCookies?.({ keepSession: true });
        }
      },
      logout: async () => {
        await logout();
      },
      restoreSession: async () => {
        await restoreStoredSession();
      },
    };
    api.setAuthBridge(bridge);
  }, [api, isAuthenticated, login, commitSession, logout, restoreStoredSession, t]);

  // In-process adapter: the embedded view shares the host app's live state
  // (CurrentSongStore + Database) rather than talking to the cloud.

  useEffect(() => {
    let active = true;
    void store.init({ entryMode: "embedded", ...config }).finally(() => {
      if (active) {
        readyRef.current = true;
        setReady(true);
      }
    });
    return () => {
      active = false;
      if (readyRef.current) store.syncHostSelectionToFullView();
      readyRef.current = false;
      store.dispose();
    };
  }, [store, config]);

  if (!ready) {
    return <ClientViewLoading />;
  }

  return (
    <ClientViewProvider store={store}>
      <ClientView onHome={onHome} />
    </ClientViewProvider>
  );
}
