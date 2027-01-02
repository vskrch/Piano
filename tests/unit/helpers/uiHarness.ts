import { createElement, act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../../../src/ui/App";
// Loaded up front so the lazy settings panel resolves within one act() flush.
import "../../../src/ui/SettingsPanel";

/** Browser APIs jsdom lacks that the UI components touch on mount. */
export function installUiStubs(): void {
  class FakeResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  if (typeof globalThis.indexedDB === "undefined") {
    const stores = new Map<string, Map<string, unknown>>();
    const request = <T,>(result: T) => {
      const req: { result: T; error: null; onsuccess: (() => void) | null; onerror: (() => void) | null; onupgradeneeded: (() => void) | null } = {
        result, error: null, onsuccess: null, onerror: null, onupgradeneeded: null,
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    };
    const db = {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      createObjectStore: (name: string) => { stores.set(name, new Map()); return {}; },
      transaction: (name: string) => {
        const store = stores.get(name) ?? new Map<string, unknown>();
        const tx: { oncomplete: (() => void) | null; onerror: null; error: null; objectStore: () => Record<string, unknown> } = {
          oncomplete: null, onerror: null, error: null,
          objectStore: () => ({
            get: (key: string) => request(store.get(key)),
            put: (value: unknown, key: string) => { store.set(key, value); queueMicrotask(() => tx.oncomplete?.()); return request(undefined); },
            delete: (key: string) => { store.delete(key); queueMicrotask(() => tx.oncomplete?.()); return request(undefined); },
            getAll: () => request([...store.values()]),
          }),
        };
        return tx;
      },
      close: () => undefined,
      onversionchange: null as (() => void) | null,
      onclose: null as (() => void) | null,
    };
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: {
        open: () => {
          const req: { result: typeof db; error: null; onsuccess: (() => void) | null; onerror: (() => void) | null; onupgradeneeded: (() => void) | null } = {
            result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null,
          };
          queueMicrotask(() => {
            req.onupgradeneeded?.();
            req.onsuccess?.();
          });
          return req;
        },
      },
    });
  }
  if (typeof globalThis.localStorage === "undefined") {
    const values = new Map<string, string>();
    const storage: Storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => [...values.keys()][index] ?? null,
      removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, String(value)); },
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
  }
  if (typeof globalThis.ResizeObserver === "undefined") {
    Object.assign(globalThis, { ResizeObserver: FakeResizeObserver });
  }
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: () => undefined });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: () => "blob:x" });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: () => Promise.resolve() });
  if (typeof globalThis.requestAnimationFrame !== "function") {
    Object.assign(globalThis, { requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) });
    Object.assign(globalThis, { cancelAnimationFrame: (id: number) => clearTimeout(id) });
  }
}

export async function flushReact(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setImmediate(resolve));
  });
}

export async function mountApp(): Promise<{ host: HTMLElement; root: Root; unmount: () => void }> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(createElement(App));
  });
  await flushReact();
  await flushReact();
  return {
    host,
    root,
    unmount: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

export function findButton(host: ParentNode, name: string | RegExp): HTMLButtonElement | null {
  return [...host.querySelectorAll("button")].find((b) => {
    const text = b.textContent?.trim() ?? "";
    return typeof name === "string" ? text === name || b.getAttribute("aria-label") === name : name.test(text);
  }) as HTMLButtonElement | null;
}

export async function click(el: Element | null): Promise<void> {
  if (!el) throw new Error("missing element to click");
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

export async function mountElement(element: ReactElement): Promise<{ host: HTMLElement; root: Root; unmount: () => void }> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(element);
  });
  return { host, root, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

export function setSelect(el: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

export function setInput(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
