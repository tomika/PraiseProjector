import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPpConvUrl,
  checkPpConvRequest,
  isAllowedPpConvRoute,
  isBlockedMixedContent,
  normalizePpConvUrl,
  PP_CONV_MAX_UPLOAD_BYTES,
} from "../pp-conv";

test("service addresses are normalised and bad ones refused", () => {
  assert.equal(normalizePpConvUrl(" http://127.0.0.1:8787/ "), "http://127.0.0.1:8787");
  assert.equal(normalizePpConvUrl("127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(normalizePpConvUrl("localhost:8787"), "http://localhost:8787");
  assert.equal(normalizePpConvUrl("https://Conv.Example/pp-conv//"), "https://conv.example/pp-conv");
  assert.equal(normalizePpConvUrl(""), null);
  assert.equal(normalizePpConvUrl("ftp://host"), null);
  assert.equal(normalizePpConvUrl("http://user:pw@host:8787"), null);
  assert.equal(normalizePpConvUrl("http://host:8787/?token=x"), null);
  assert.equal(normalizePpConvUrl("http://host:8787/#x"), null);
  assert.equal(normalizePpConvUrl("http://"), null);
});

test("an https page reaches plain http only on this device", () => {
  assert.equal(isBlockedMixedContent("https:", "http://192.168.1.10:8787"), true);
  assert.equal(isBlockedMixedContent("https:", "http://conv.example"), true);
  assert.equal(isBlockedMixedContent("https:", "http://127.0.0.1:8787"), false);
  assert.equal(isBlockedMixedContent("https:", "http://localhost:8787"), false);
  assert.equal(isBlockedMixedContent("https:", "http://[::1]:8787"), false);
  assert.equal(isBlockedMixedContent("https:", "https://conv.example"), false);
  assert.equal(isBlockedMixedContent("http:", "http://192.168.1.10:8787"), false);
  assert.equal(isBlockedMixedContent("file:", "http://192.168.1.10:8787"), false);
});

test("only the routes of the importer are allowed", () => {
  assert.equal(isAllowedPpConvRoute("GET", "/api/health"), true);
  assert.equal(isAllowedPpConvRoute("GET", "/api/capabilities"), true);
  // Read only: whether a vision model is downloaded.
  assert.equal(isAllowedPpConvRoute("GET", "/api/models"), true);
  assert.equal(isAllowedPpConvRoute("POST", "/api/jobs"), true);
  assert.equal(isAllowedPpConvRoute("GET", "/api/jobs/0123abcd"), true);
  assert.equal(isAllowedPpConvRoute("GET", "/api/jobs/0123abcd/result"), true);
  assert.equal(isAllowedPpConvRoute("POST", "/api/jobs/0123abcd/cancel"), true);
  for (const [method, path] of [
    ["GET", "/api/settings"],
    ["POST", "/api/settings"],
    ["POST", "/api/models/download"],
    ["POST", "/api/models"],
    ["GET", "/api/models/qwen/q4"],
    ["GET", "/api/jobs/../settings"],
    ["GET", "/api/jobs/XYZ"],
    ["GET", "/api/jobs/0123abcd/files/x"],
    ["POST", "/api/capabilities"],
    ["DELETE", "/api/jobs/0123abcd"],
    ["GET", "/"],
  ]) {
    assert.equal(isAllowedPpConvRoute(method, path), false, `${method} ${path}`);
  }
});

test("bridge requests are checked before they are sent", () => {
  const body = new ArrayBuffer(8);
  const ok = checkPpConvRequest("http://127.0.0.1:8787", {
    method: "POST",
    path: "/api/jobs",
    query: { operation: "auto", name: "kép.png", format: ".png", source: "PraiseProjector" },
    headers: { authorization: "Bearer t", "content-type": "image/png" },
    body,
    timeoutMs: 10 ** 9,
  });
  assert.ok(typeof ok !== "string", String(ok));
  assert.equal(
    ok.url,
    buildPpConvUrl("http://127.0.0.1:8787", "/api/jobs", { operation: "auto", name: "kép.png", format: ".png", source: "PraiseProjector" })
  );
  assert.deepEqual(ok.headers, { Authorization: "Bearer t", "Content-Type": "image/png" });
  assert.equal(ok.body, body);
  assert.equal(ok.timeoutMs, 5 * 60 * 1000);

  const refused: Array<[unknown, unknown]> = [
    ["http://127.0.0.1:8787/", { method: "GET", path: "/api/health" }], // not normalised
    ["file:///etc", { method: "GET", path: "/api/health" }],
    ["http://127.0.0.1:8787", { method: "PUT", path: "/api/settings" }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/status" }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", query: { token: "x" } }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", query: { wait: "x".repeat(301) } }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", headers: { Cookie: "a=b" } }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", headers: { Authorization: "Bearer a\r\nX: y" } }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", body }],
    ["http://127.0.0.1:8787", { method: "POST", path: "/api/jobs", body: "text" }],
    ["http://127.0.0.1:8787", { method: "POST", path: "/api/jobs", body: new ArrayBuffer(PP_CONV_MAX_UPLOAD_BYTES + 1) }],
    ["http://127.0.0.1:8787", { method: "GET", path: "/api/health", timeoutMs: -1 }],
    ["http://127.0.0.1:8787", null],
  ];
  for (const [base, request] of refused) {
    assert.equal(typeof checkPpConvRequest(base, request), "string", JSON.stringify([base, request]));
  }
});
