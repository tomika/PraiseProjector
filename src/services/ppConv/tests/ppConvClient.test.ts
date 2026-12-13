import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPpConvRequest, type PpConvHttpRequest, type PpConvHttpResponse } from "../../../../common/pp-conv";
import { fetchPpConvTransport, parsePpConvJob, PpConvClient, PpConvError, type PpConvJob, type PpConvTransport } from "../ppConvClient";
import { ppConvResultFiles } from "../ppConvImport";

const encoder = new TextEncoder();

function json(status: number, data: unknown, headers: Record<string, string> = {}): PpConvHttpResponse {
  return {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
    body: encoder.encode(JSON.stringify(data)).slice().buffer,
  };
}

type Handler = (request: PpConvHttpRequest) => PpConvHttpResponse | Promise<PpConvHttpResponse>;

function recordingTransport(handler: Handler) {
  const requests: PpConvHttpRequest[] = [];
  // Like the real transports, a request stops when its signal aborts.
  const transport: PpConvTransport = (_baseUrl, request, signal) =>
    new Promise<PpConvHttpResponse>((resolve, reject) => {
      const aborted = () => reject(new DOMException("aborted", "AbortError"));
      if (signal?.aborted) return aborted();
      signal?.addEventListener("abort", aborted, { once: true });
      requests.push(request);
      Promise.resolve(handler(request)).then(resolve, reject);
    });
  return { requests, transport };
}

const CAPABILITIES = {
  protocolVersion: 1,
  name: "pp-conv",
  version: "1.0",
  operations: [
    { id: "auto", input: [".png", ".PDF"], output: null, outputs: [".chp", ".zip", ".mxl"] },
    { id: "chords", input: [".png"], output: ".chp", outputs: [".chp"] },
  ],
};

function job(revision: number, state: string, extra: Partial<PpConvJob> & Record<string, unknown> = {}) {
  return {
    id: "abc123",
    operation: "auto",
    state,
    percent: 0,
    stage: state,
    error: "",
    revision,
    position: null,
    route: null,
    detected: null,
    resultName: "",
    mediaType: "",
    ...extra,
  };
}

test("capabilities carry the token and give the accepted suffixes in lower case", async () => {
  const { requests, transport } = recordingTransport(() => json(200, CAPABILITIES));
  const service = await new PpConvClient("http://h:1", "secret", transport).capabilities();
  assert.equal(service.version, "1.0");
  assert.deepEqual(service.operations[0].input, [".png", ".pdf"]);
  assert.equal(requests[0].headers?.Authorization, "Bearer secret");
  assert.equal(requests[0].path, "/api/capabilities");
});

test("refusals of the service become typed errors", async () => {
  const cases: Array<[PpConvHttpResponse, string]> = [
    [json(401, { error: "a token is required" }), "unauthorized"],
    [json(403, { error: "unknown Host header" }), "refused"],
    [json(404, { error: "not found" }), "invalid"],
    [json(200, { hello: true }), "invalid"],
    [{ status: 200, headers: {}, body: encoder.encode("<html>").slice().buffer }, "invalid"],
    [json(500, { error: "internal" }), "http"],
  ];
  for (const [response, kind] of cases) {
    const { transport } = recordingTransport(() => response);
    await assert.rejects(new PpConvClient("http://h:1", "", transport).capabilities(), (error: unknown) => {
      assert.ok(error instanceof PpConvError);
      assert.equal(error.kind, kind);
      return true;
    });
  }
  const { transport } = recordingTransport(() => json(403, { error: "unknown Host header; set PPCONV_ALLOWED_HOSTS" }));
  await assert.rejects(new PpConvClient("http://h:1", "", transport).capabilities(), /PPCONV_ALLOWED_HOSTS/);
});

test("a conversion submits the picture, follows the job and fetches the result", async () => {
  const states = [
    job(3, "running", { percent: 1, stage: "detect" }),
    job(5, "queued", { stage: "queued", position: 2, route: "chords-auto", detected: { kind: "chords" } }),
    job(9, "done", { percent: 100, stage: "done", route: "chords-auto", resultName: "kép.chp", mediaType: "text/plain; charset=utf-8" }),
  ];
  const { requests, transport } = recordingTransport((request) => {
    if (request.method === "POST" && request.path === "/api/jobs") return json(202, job(2, "queued"));
    if (request.path === "/api/jobs/abc123") return json(200, states.shift());
    if (request.path === "/api/jobs/abc123/result")
      return { status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: encoder.encode("{title: Kép}").slice().buffer };
    throw new Error(`unexpected ${request.method} ${request.path}`);
  });
  const updates: string[] = [];
  const picture = encoder.encode("png").slice().buffer;
  const result = await new PpConvClient("http://h:1", "", transport).convert(
    { data: picture, name: "kép.png", mediaType: "image/png", operation: "auto" },
    { onUpdate: (current) => updates.push(`${current.state}:${current.stage}`) }
  );
  assert.equal(result.kind, "chp");
  assert.equal(result.name, "kép.chp");
  assert.equal(new TextDecoder().decode(result.data), "{title: Kép}");
  assert.deepEqual(updates, ["queued:queued", "running:detect", "queued:queued", "done:done"]);
  const submit = requests[0];
  assert.deepEqual(submit.query, { operation: "auto", name: "kép.png", source: "PraiseProjector", format: ".png" });
  assert.equal(submit.headers?.["Content-Type"], "image/png");
  assert.equal(submit.body, picture);
  assert.deepEqual(requests[1].query, { since: "2", wait: "25" });
  assert.deepEqual(requests[2].query, { since: "3", wait: "25" });
});

test("the service's remaining time is read when it comes, and older services or bad values give none", () => {
  assert.deepEqual(parsePpConvJob(job(4, "running", { eta: { seconds: 95, basis: "history" } })).eta, { seconds: 95, basis: "history" });
  assert.deepEqual(parsePpConvJob(job(4, "queued", { eta: { seconds: 120, basis: "queue", startsIn: 30 } })).eta, {
    seconds: 120,
    basis: "queue",
    startsIn: 30,
  });
  assert.equal(parsePpConvJob(job(4, "running")).eta, null);
  assert.equal(parsePpConvJob(job(4, "running", { eta: null })).eta, null);
  for (const eta of ["95", { seconds: -1 }, { seconds: Number.NaN }, { basis: "history" }, [95]] as unknown[]) {
    const parsed = parsePpConvJob(job(4, "running", { eta: eta as PpConvJob["eta"] }));
    assert.equal(parsed.eta, null);
    assert.equal(parsed.state, "running");
  }
});

test("a failed job reports the service's error", async () => {
  const { transport } = recordingTransport((request) =>
    request.method === "POST" ? json(202, job(2, "queued")) : json(200, job(4, "failed", { error: "no usable ChordPro text found" }))
  );
  await assert.rejects(
    new PpConvClient("http://h:1", "", transport).convert({ data: new ArrayBuffer(1), name: "a.png", operation: "chords" }),
    (error: unknown) => error instanceof PpConvError && error.kind === "failed" && /no usable ChordPro/.test(error.message)
  );
});

test("a video upload keeps the chord system and the service's stage detail", async () => {
  const baseUrl = "http://h:1";
  const chart = "{title: Recording}\n{language: en}\n{key: B}\n{start_of_grid: Intro}\n| B H |\n{end_of_grid}\n[H]Lyrics\n";
  const { requests, transport } = recordingTransport((request) => {
    assert.notEqual(typeof checkPpConvRequest(baseUrl, request), "string");
    if (request.method === "POST") return json(202, job(2, "queued"));
    if (request.path.endsWith("/result")) {
      return { status: 200, headers: { "content-type": "text/plain" }, body: encoder.encode(chart).slice().buffer };
    }
    return request.query?.since === "2"
      ? json(200, job(3, "running", { stage: "recognize-vocal-clips", stageDetail: "Clip 2/4" }))
      : json(200, job(4, "done", { resultName: "Recording.chp" }));
  });
  const stages: string[] = [];
  const result = await new PpConvClient(baseUrl, "", transport).convert(
    { data: new ArrayBuffer(16), name: "song.mp4", mediaType: "video/mp4", operation: "audio-song" },
    { onUpdate: (current) => stages.push(current.stageDetail) }
  );
  assert.deepEqual(stages, ["", "Clip 2/4", ""]);
  const upload = requests[0];
  assert.equal(upload.query?.format, ".mp4");
  assert.equal(upload.headers?.["Content-Type"], "video/mp4");
  assert.deepEqual(JSON.parse(upload.query?.options ?? "null"), { audio_chord_system: "G" });
  assert.equal(typeof checkPpConvRequest(baseUrl, { ...upload, query: { ...upload.query, options: '{"keep":true}' } }), "string");
  const [file] = ppConvResultFiles(result, "song.mp4");
  assert.equal(file.name, "song.chp");
  assert.equal(await file.text(), chart);
});

test("aborting a conversion cancels the job on the service", async () => {
  const controller = new AbortController();
  let release: (() => void) | undefined;
  const { requests, transport } = recordingTransport((request) => {
    if (request.method === "POST" && request.path === "/api/jobs") return json(202, job(2, "queued"));
    if (request.path === "/api/jobs/abc123/cancel") return json(200, job(3, "cancelled"));
    // The long poll stays open until the abort.
    return new Promise<PpConvHttpResponse>((resolve) => {
      release = () => resolve(json(200, job(3, "running")));
    });
  });
  const running = new PpConvClient("http://h:1", "", transport).convert(
    { data: new ArrayBuffer(1), name: "a.png", operation: "auto" },
    { signal: controller.signal, onUpdate: () => setTimeout(() => controller.abort(), 0) }
  );
  await assert.rejects(running, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
  release?.();
  assert.ok(requests.some((request) => request.method === "POST" && request.path === "/api/jobs/abc123/cancel"));
});

test("aborting while the picture is submitted answers at once and cancels the job the upload created", async () => {
  const controller = new AbortController();
  let answerSubmit: (() => void) | undefined;
  const requests: PpConvHttpRequest[] = [];
  // Unlike recordingTransport, the upload ignores the signal: the client must not pass one to it.
  const transport: PpConvTransport = (_baseUrl, request, signal) => {
    requests.push(request);
    if (request.method === "POST" && request.path === "/api/jobs") {
      assert.equal(signal, undefined);
      return new Promise<PpConvHttpResponse>((resolve) => {
        answerSubmit = () => resolve(json(202, job(2, "queued")));
      });
    }
    if (request.path === "/api/jobs/abc123/cancel") return Promise.resolve(json(200, job(3, "cancelled")));
    return Promise.reject(new Error(`unexpected ${request.method} ${request.path}`));
  };
  const running = new PpConvClient("http://h:1", "", transport).convert(
    { data: new ArrayBuffer(1), name: "a.png", operation: "auto" },
    { signal: controller.signal }
  );
  controller.abort();
  // The caller hears of the abort before the service has answered the upload.
  await assert.rejects(running, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
  assert.equal(requests.length, 1);
  answerSubmit?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    requests.map((request) => `${request.method} ${request.path}`),
    ["POST /api/jobs", "POST /api/jobs/abc123/cancel"]
  );
});

test("a failed upload after an abort leaves nothing to cancel", async () => {
  const controller = new AbortController();
  let failSubmit: (() => void) | undefined;
  const requests: PpConvHttpRequest[] = [];
  const transport: PpConvTransport = (_baseUrl, request) => {
    requests.push(request);
    return new Promise<PpConvHttpResponse>((_resolve, reject) => {
      failSubmit = () => reject(new PpConvError("unreachable", "connection reset"));
    });
  };
  const running = new PpConvClient("http://h:1", "", transport).convert(
    { data: new ArrayBuffer(1), name: "a.png", operation: "auto" },
    { signal: controller.signal }
  );
  controller.abort();
  await assert.rejects(running, (error: unknown) => error instanceof DOMException && error.name === "AbortError");
  failSubmit?.();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(requests.length, 1);
});

test("empty and oversized pictures are not sent", async () => {
  const { requests, transport } = recordingTransport(() => json(202, job(2, "queued")));
  const client = new PpConvClient("http://h:1", "", transport);
  await assert.rejects(client.submit({ data: new ArrayBuffer(0), name: "a.png", operation: "auto" }), PpConvError);
  await assert.rejects(client.submit({ data: new ArrayBuffer(64 * 1024 * 1024 + 1), name: "a.png", operation: "auto" }), /too large/);
  assert.equal(requests.length, 0);
});

test("the fetch transport tells a page the service refuses from one that is not reachable", async () => {
  const calls: RequestInit[] = [];
  const refusing = (async (_url: unknown, init?: RequestInit) => {
    calls.push(init ?? {});
    if (init?.mode === "no-cors") return new Response(null, { status: 200 });
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  const request: PpConvHttpRequest = { method: "GET", path: "/api/capabilities" };
  await assert.rejects(
    fetchPpConvTransport(refusing, "http:")("http://h:1", request),
    (error: unknown) => error instanceof PpConvError && error.kind === "cors"
  );
  assert.equal(calls[0].mode, "cors");
  assert.equal(calls[0].credentials, "omit");

  const silent = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  await assert.rejects(
    fetchPpConvTransport(silent, "http:")("http://h:1", request),
    (error: unknown) => error instanceof PpConvError && error.kind === "unreachable"
  );

  let fetched = false;
  const never = (async () => {
    fetched = true;
    return new Response(null);
  }) as typeof fetch;
  await assert.rejects(
    fetchPpConvTransport(never, "https:")("http://192.168.1.5:8787", request),
    (error: unknown) => error instanceof PpConvError && error.kind === "insecure"
  );
  assert.equal(fetched, false);

  const answering = (async () =>
    new Response('{"ok":1}', {
      status: 200,
      headers: { "Content-Type": "application/json", "X-PP-Job": "abc", "Set-Cookie": "x=y" },
    })) as typeof fetch;
  const response = await fetchPpConvTransport(answering, "https:")("http://127.0.0.1:8787", request);
  assert.equal(response.status, 200);
  assert.deepEqual(response.headers, { "content-type": "application/json", "x-pp-job": "abc" });
});

test("the model list tells whether a vision model is downloaded or downloading", async () => {
  const quant = (installed: boolean, state?: string) => ({ quant: "Q4_K_M", installed, task: state ? { state } : null });
  let models: unknown[] = [{ id: "qwen", kind: "vlm", quants: [quant(false), quant(false, "done")] }];
  const { requests, transport } = recordingTransport(() => json(200, { models }));
  const client = new PpConvClient("http://127.0.0.1:8787", "", transport);
  assert.deepEqual(await client.models(), { installed: 0, downloading: false });
  assert.equal(requests[0].path, "/api/models");
  models = [{ id: "qwen", quants: [quant(false, "running"), quant(true)] }];
  assert.deepEqual(await client.models(), { installed: 1, downloading: true });
  models = [{ id: "qwen" }];
  await assert.rejects(client.models(), (error: unknown) => error instanceof PpConvError && error.kind === "invalid");
});
