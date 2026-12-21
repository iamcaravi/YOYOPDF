import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Regression coverage for large/long-PDF robustness fixes:
// - loadScriptOnce retries once and does not cache a failed load forever
//   (previously one CDN failure poisoned every later click in the page).
// - The shared operation controller has no whole-operation timeout by
//   default (the old flat 120s killed legitimate 50+ page conversions).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function loadLazyLoaders(failFirst) {
  const appended = [];
  const sandbox = {
    window: {},
    document: {
      head: {
        appendChild(script) {
          appended.push(script.src);
          queueMicrotask(() => {
            if (failFirst && appended.length === 1) script.onerror();
            else script.onload();
          });
        },
      },
      createElement: () => ({}),
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(resolve(ROOT, "js/core/lazy-loaders.js"), "utf8"), sandbox);
  return { sandbox, appended };
}

describe("loadScriptOnce", () => {
  it("retries once with a cache-busting query after a load failure", async () => {
    const { sandbox, appended } = loadLazyLoaders(true);
    await sandbox.loadScriptOnce("https://cdn.example/lib.js");
    expect(appended).toEqual([
      "https://cdn.example/lib.js",
      "https://cdn.example/lib.js?retry=1",
    ]);
  });

  it("does not cache a permanently failed load", async () => {
    const appended = [];
    const sandbox = {
      document: {
        head: {
          appendChild(script) {
            appended.push(script.src);
            queueMicrotask(() => script.onerror());
          },
        },
        createElement: () => ({}),
      },
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(resolve(ROOT, "js/core/lazy-loaders.js"), "utf8"), sandbox);
    await expect(sandbox.loadScriptOnce("https://cdn.example/lib.js")).rejects.toThrow("Failed to load");
    await expect(sandbox.loadScriptOnce("https://cdn.example/lib.js")).rejects.toThrow("Failed to load");
    // Second call attempted the network again instead of replaying the
    // cached rejection.
    expect(appended.length).toBe(4);
  });
});

describe("operation controller timeout", () => {
  it("has no whole-operation timeout by default", () => {
    const source = readFileSync(resolve(ROOT, "js/core/pdf-processing-utils.js"), "utf8");
    expect(source).toContain("options.timeoutMs ?? defaults.timeoutMs ?? 0");
    expect(source).not.toContain("?? 120000");
  });
});
