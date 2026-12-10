import {
  isSyncedProfileDoc,
  type PpdProfilesRequest,
  type PpdProfilesResult,
  type SettingsProfilesQueryResponse,
  type SharedProfileEntry,
} from "../../../common/settings-profiles-sync";
import type { CloudApiService } from "../../../common/cloudApi";
import type { SettingsProfilesTransport } from "./clientSync";

/** Profile requests over the host's webserver. */
export function httpSettingsProfilesTransport(api: CloudApiService): SettingsProfilesTransport {
  return {
    query: (since) => api.fetchSettingsProfilesQuery(since),
    update: (request) => api.sendSettingsProfileUpdate(request),
  };
}

class StaleProfileError extends Error {}

const QUERY_ATTEMPTS = 3;

/**
 * Profile requests over the PPD control plane: the manifest first, then every
 * changed document in chunks. A document changing meanwhile restarts the query.
 */
export function ppdSettingsProfilesTransport(request: (request: PpdProfilesRequest) => Promise<PpdProfilesResult>): SettingsProfilesTransport {
  const fetchDocument = async (id: string, rev: number): Promise<SharedProfileEntry["doc"]> => {
    let text = "";
    let count = 1;
    for (let chunk = 0; chunk < count; chunk++) {
      const result = await request({ kind: "get", id, rev, chunk });
      if (result.kind === "stale") throw new StaleProfileError(id);
      if (result.kind !== "chunk" || result.id !== id || result.chunk !== chunk) throw new Error("Unexpected PPD profile chunk");
      count = result.count;
      text += result.data;
    }
    const doc: unknown = JSON.parse(text);
    if (!isSyncedProfileDoc(doc)) throw new Error("Invalid PPD profile document");
    return doc;
  };

  const queryOnce = async (since: number): Promise<SettingsProfilesQueryResponse> => {
    const result = await request({ kind: "query", since });
    if (result.kind !== "manifest") throw new Error("Unexpected PPD profiles answer");
    const { changed, ...head } = result.manifest;
    const profiles: SharedProfileEntry[] = [];
    for (const header of changed) profiles.push({ ...header, doc: await fetchDocument(header.id, header.rev) });
    return { ...head, profiles };
  };

  return {
    query: async (since) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await queryOnce(since);
        } catch (error) {
          if (!(error instanceof StaleProfileError) || attempt >= QUERY_ATTEMPTS) throw error;
        }
      }
    },
    update: async (updateRequest) => {
      const result = await request({ kind: "update", request: updateRequest });
      if (result.kind !== "update") throw new Error("Unexpected PPD profile update answer");
      return result.response;
    },
  };
}
