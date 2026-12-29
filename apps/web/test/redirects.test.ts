import { describe, expect, it } from "vitest";
import { apiOrigin, apiRedirect } from "../lib/redirects";

const API = "https://kyro-api.example.net";
const env = { NEXT_PUBLIC_API_URL: API };
const ask = (path: string, init: RequestInit = {}, settings: Record<string, string | undefined> = env) => apiRedirect(new Request(`https://kyro.example.com${path}`, init), settings);
const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

describe("requests for the API that reach the website", () => {
  it("go to the API: /api/* without its prefix, and the rest with their path and query", () => {
    expect(ask("/api/v1/quote?symbol=AAPL")).toBe(`${API}/v1/quote?symbol=AAPL`);
    expect(ask("/api")).toBe(`${API}/`);
    expect(ask("/api/v1/normalize", { method: "POST", body: "{}" })).toBe(`${API}/v1/normalize`);
    for (const path of ["/openapi.json", "/llms.txt", "/health"]) expect(ask(path, { headers: { accept: BROWSER } })).toBe(API + path);
  });

  it("send machines on from /mcp, and leave the page to people and to the website's own navigation", () => {
    expect(ask("/mcp", { method: "POST", headers: { accept: "application/json, text/event-stream" }, body: "{}" })).toBe(`${API}/mcp`);
    expect(ask("/mcp", { headers: { accept: "text/event-stream" } })).toBe(`${API}/mcp`);
    expect(ask("/mcp")).toBe(`${API}/mcp`);
    expect(ask("/mcp", { headers: { accept: BROWSER } })).toBeNull();
    expect(ask("/mcp", { method: "HEAD", headers: { accept: BROWSER } })).toBeNull();
    expect(ask("/mcp", { headers: { accept: "*/*", rsc: "1" } })).toBeNull();
    expect(ask("/mcp?_rsc=abc", { headers: { accept: "*/*" } })).toBeNull();
  });

  it("leave other pages alone", () => {
    for (const path of ["/", "/docs", "/receipts", "/mcpx", "/apis", "/rpc"]) expect(ask(path)).toBeNull();
  });

  it("prefer KYRO_API_REDIRECT_URL, and never loop back or leave https", () => {
    expect(ask("/health", {}, { ...env, KYRO_API_REDIRECT_URL: "https://other.example.org/" })).toBe("https://other.example.org/health");
    expect(apiOrigin({ NEXT_PUBLIC_API_URL: "https://kyro.example.com" }, "https://kyro.example.com/mcp")).toBeNull();
    expect(apiOrigin({ NEXT_PUBLIC_API_URL: "http://api.example.com" })).toBeNull();
    expect(apiOrigin({ NEXT_PUBLIC_API_URL: "http://localhost:4000" })).toBe("http://localhost:4000");
    expect(apiOrigin({ NEXT_PUBLIC_API_URL: "http://localhost:4000", VERCEL: "1" })).toBeNull();
    expect(apiOrigin({ NEXT_PUBLIC_API_URL: "/api" })).toBeNull();
    expect(ask("/api/v1/quote", {}, {})).toBeNull();
  });

  it("keep /api/* for the staging backend where one is configured", () => {
    expect(ask("/api/v1/quote", {}, { ...env, BACKEND_URL: "https://backend.example.net", BACKEND_PASSWORD: "a-long-password" })).toBeNull();
  });
});
