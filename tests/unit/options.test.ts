// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLook, loadOptionsOpen, OPTIONS_KEY, saveLook, saveOptionsOpen } from "../../src/ui/options";
import { downloadBlob } from "../../src/ui/download";
import { installUiStubs } from "./helpers/uiHarness";

installUiStubs();
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("view options", () => {
  it("starts simple and remembers the choice", () => {
    expect(loadOptionsOpen()).toBe(false);
    saveOptionsOpen(true);
    expect(loadOptionsOpen()).toBe(true);
    saveOptionsOpen(false);
    expect(localStorage.getItem(OPTIONS_KEY)).toBe("closed");
  });

  it("remembers theme and key names and ignores anything it does not know", () => {
    expect(loadLook()).toEqual({ theme: "dark", labels: "letters" });
    saveLook({ theme: "light", labels: "sargam" });
    expect(loadLook()).toEqual({ theme: "light", labels: "sargam" });
    localStorage.setItem("piano61.look", '{"theme":"neon","labels":3}');
    expect(loadLook()).toEqual({ theme: "dark", labels: "letters" });
    localStorage.setItem("piano61.look", "{");
    expect(loadLook()).toEqual({ theme: "dark", labels: "letters" });
  });

  it("carries on when storage is switched off", () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(loadOptionsOpen()).toBe(false);
    expect(loadLook()).toEqual({ theme: "dark", labels: "letters" });
    expect(() => saveOptionsOpen(true)).not.toThrow();
    expect(() => saveLook({ theme: "dark", labels: "off" })).not.toThrow();
  });
});

describe("downloads", () => {
  it("names the saved file", () => {
    const clicked: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    downloadBlob(new Blob(["x"]), "take.mid");
    expect(clicked).toEqual(["take.mid"]);
  });
});
