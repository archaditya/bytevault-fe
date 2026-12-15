const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Execute the actual Proxy function with only the NextResponse transport mocked.
function loadProxy(env) {
  const source = fs.readFileSync(path.join(__dirname, "../proxy.ts"), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, Headers, process: { env },
    require(name) {
      if (name === "node:net") return require(name);
      if (name === "next/server") return { NextResponse: { next: (options) => options } };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return exports.proxy;
}

const secret = "test-secret-which-is-at-least-32-characters";
function request(platformIP) {
  const headers = new Headers({
    "x-forwarded-for": "198.51.100.77",
    "x-bytevault-client-ip": "198.51.100.88",
    "x-bytevault-proxy-secret": "attacker-controlled",
  });
  if (platformIP !== undefined) headers.set("x-vercel-forwarded-for", platformIP);
  return { headers };
}

test("attests platform IP and overwrites caller-supplied claims", () => {
  const proxy = loadProxy({ VERCEL: "1", FRONTEND_PROXY_SECRET: secret });
  const headers = proxy(request("203.0.113.9")).request.headers;
  assert.equal(headers.get("x-bytevault-client-ip"), "203.0.113.9");
  assert.equal(headers.get("x-bytevault-proxy-secret"), secret);
});

test("never falls back to spoofed XFF when platform IP is missing or malformed", () => {
  const proxy = loadProxy({ VERCEL: "1", FRONTEND_PROXY_SECRET: secret });
  for (const ip of [undefined, "invalid", "203.0.113.9,198.51.100.77"]) {
    const headers = proxy(request(ip)).request.headers;
    assert.equal(headers.get("x-bytevault-client-ip"), null);
    assert.equal(headers.get("x-bytevault-proxy-secret"), null);
  }
});

test("strips caller claims when attestation is not configured for this runtime", () => {
  for (const env of [{}, { FRONTEND_PROXY_SECRET: secret }, { VERCEL: "1" },
    { VERCEL: "1", FRONTEND_PROXY_SECRET: "short" }]) {
    const headers = loadProxy(env)(request("203.0.113.9")).request.headers;
    assert.equal(headers.get("x-bytevault-client-ip"), null);
    assert.equal(headers.get("x-bytevault-proxy-secret"), null);
  }
});
