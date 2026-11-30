import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consumeGitHubOAuthCallback, isGitHubOAuthConfigured } from "@/lib/github-oauth";
import { loadSettings, saveSettings } from "@/lib/storage-gist";

describe("github-oauth", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env = { ...origEnv };
    delete process.env.NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID;
    delete process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL;
  });

  afterEach(() => {
    process.env = origEnv;
    vi.unstubAllGlobals();
  });

  it("reports unconfigured when env vars are missing", () => {
    expect(isGitHubOAuthConfigured()).toBe(false);
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID = "cid_123";
    expect(isGitHubOAuthConfigured()).toBe(false);
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL = "https://oauth.example.com";
    expect(isGitHubOAuthConfigured()).toBe(true);
  });

  it("rejects callback when state mismatches and cleans URL", async () => {
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID = "cid_123";
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL = "https://oauth.example.com";

    const replaceState = vi.fn();
    const sessionMap = new Map<string, string>([["work-ledger-github-oauth-state", "expected-state"]]);
    vi.stubGlobal("window", {
      location: { href: "https://example.com/WorkLedger/?code=abc&state=wrong-state" },
      history: { replaceState },
    });
    vi.stubGlobal("document", { title: "WorkLedger" });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => sessionMap.get(k) ?? null,
      removeItem: (k: string) => { sessionMap.delete(k); },
    });

    const res = await consumeGitHubOAuthCallback();
    expect(res.status).toBe("error");
    expect(replaceState).toHaveBeenCalledWith({}, "WorkLedger", "/WorkLedger/");
  });

  it("exchanges code for access_token when state matches", async () => {
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_CLIENT_ID = "cid_123";
    process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL = "https://oauth.example.com";

    const replaceState = vi.fn();
    const sessionMap = new Map<string, string>([
      ["work-ledger-github-oauth-state", "valid-state"],
      ["work-ledger-github-oauth-redirect", "https://example.com/WorkLedger/"],
    ]);
    vi.stubGlobal("window", {
      location: { href: "https://example.com/WorkLedger/?code=oauth_code_1&state=valid-state" },
      history: { replaceState },
    });
    vi.stubGlobal("document", { title: "WorkLedger" });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => sessionMap.get(k) ?? null,
      removeItem: (k: string) => { sessionMap.delete(k); },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: "gho_token_xyz" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await consumeGitHubOAuthCallback();
    expect(res).toEqual({ status: "success", token: "gho_token_xyz" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith({}, "WorkLedger", "/WorkLedger/");
  });

  it("remains backward-compatible with legacy PAT settings without authType", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    store.set("work-ledger-settings", JSON.stringify({ token: "ghp_old", gistId: "gist_1" }));
    expect(loadSettings()).toEqual({ token: "ghp_old", gistId: "gist_1" });

    saveSettings({ token: "gho_new", gistId: "gist_1", authType: "oauth", githubLogin: "exfeitu" });
    expect(loadSettings()).toEqual({
      token: "gho_new",
      gistId: "gist_1",
      authType: "oauth",
      githubLogin: "exfeitu",
    });
  });
});
