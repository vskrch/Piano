import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachVideo, isVideoSounding, videoEmbedSrc } from "../../src/ui/videoAudio";

const NOCOOKIE = "https://www.youtube-nocookie.com";

class FakeFrame extends EventTarget {
  readonly contentWindow = { postMessage: vi.fn() };
}

let win: EventTarget;
const detachers: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  win = new EventTarget();
  vi.stubGlobal("window", win);
});

afterEach(() => {
  for (const detach of detachers.splice(0)) detach();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const asFrame = (f: FakeFrame) => f as unknown as HTMLIFrameElement;

/** A message event as the browser delivers it from `source` at `origin`. */
function post(data: unknown, source: unknown, origin = NOCOOKIE) {
  win.dispatchEvent(Object.assign(new Event("message"), { data, origin, source }));
}
const info = (playerState: number) => JSON.stringify({ event: "infoDelivery", info: { playerState } });

function attached(frame = new FakeFrame()) {
  const detach = attachVideo(asFrame(frame));
  detachers.push(detach);
  return { frame, detach, from: (data: unknown, origin?: string) => post(data, frame.contentWindow, origin) };
}

describe("videoEmbedSrc", () => {
  it("turns the player API on and names this page as the origin", () => {
    expect(videoEmbedSrc("dQw4w9WgXcQ", "http://127.0.0.1:4173")).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&enablejsapi=1&origin=http%3A%2F%2F127.0.0.1%3A4173",
    );
  });
});

describe("isVideoSounding", () => {
  it("is false when no player is attached", () => {
    expect(isVideoSounding()).toBe(false);
  });

  it("counts an attached player as sounding until it reports a state", () => {
    const v = attached();
    expect(isVideoSounding()).toBe(true);
    v.from(info(2));
    expect(isVideoSounding()).toBe(false);
  });

  it("follows playing, buffering, paused, ended and cued from infoDelivery", () => {
    const v = attached();
    const seen = [1, 2, 3, 0, 5, 1].map((state) => {
      v.from(info(state));
      return isVideoSounding();
    });
    expect(seen).toEqual([true, false, true, false, false, true]);
  });

  it("follows onStateChange", () => {
    const v = attached();
    v.from(JSON.stringify({ event: "onStateChange", info: 2 }));
    expect(isVideoSounding()).toBe(false);
    v.from(JSON.stringify({ event: "onStateChange", info: 1 }));
    expect(isVideoSounding()).toBe(true);
  });

  it("accepts the youtube.com origin too", () => {
    const v = attached();
    v.from(info(2), "https://www.youtube.com");
    expect(isVideoSounding()).toBe(false);
  });

  it("ignores a message from another origin", () => {
    const v = attached();
    v.from(info(2), "https://evil.example");
    v.from(info(2), "https://www.youtube-nocookie.com.evil.example");
    expect(isVideoSounding()).toBe(true);
  });

  it("ignores a message from another window", () => {
    const v = attached();
    post(info(2), { postMessage: vi.fn() });
    post(info(2), null);
    expect(isVideoSounding()).toBe(true);
  });

  it("ignores malformed or unrelated messages and keeps the last state", () => {
    const v = attached();
    v.from(info(2));
    for (const junk of ["not json {", "null", "42", "[]", { event: "infoDelivery", info: { playerState: 1 } }, JSON.stringify({ event: "infoDelivery", info: { playerState: "1" } }), JSON.stringify({ event: "onReady" }), JSON.stringify({ event: "onStateChange", info: "1" })]) {
      v.from(junk);
    }
    expect(isVideoSounding()).toBe(false);
  });

  it("clears the state on detach and ignores later messages", () => {
    const v = attached();
    v.from(info(2));
    v.detach();
    expect(isVideoSounding()).toBe(false);
    v.from(info(1));
    expect(isVideoSounding()).toBe(false);
  });

  it("detach removes the very listeners it added", () => {
    const winAdd = vi.spyOn(win, "addEventListener");
    const winRemove = vi.spyOn(win, "removeEventListener");
    const frame = new FakeFrame();
    const frameAdd = vi.spyOn(frame, "addEventListener");
    const frameRemove = vi.spyOn(frame, "removeEventListener");
    const detach = attachVideo(asFrame(frame));
    detach();
    expect(winRemove).toHaveBeenCalledWith("message", winAdd.mock.calls[0]![1]);
    expect(frameRemove).toHaveBeenCalledWith("load", frameAdd.mock.calls[0]![1]);
    frame.dispatchEvent(new Event("load"));
    vi.advanceTimersByTime(1000);
    expect(frame.contentWindow.postMessage).not.toHaveBeenCalled();
  });

  it("forgets a state when the player reloads, and asks the player to report on load", () => {
    const v = attached();
    v.from(info(2));
    v.frame.dispatchEvent(new Event("load"));
    expect(v.frame.contentWindow.postMessage).toHaveBeenCalledWith(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), NOCOOKIE);
    expect(isVideoSounding()).toBe(true);
  });

  it("follows only the newest player, and an old detach leaves it alone", () => {
    const winRemove = vi.spyOn(win, "removeEventListener");
    const winAdd = vi.spyOn(win, "addEventListener");
    const firstFrame = new FakeFrame();
    const frameRemove = vi.spyOn(firstFrame, "removeEventListener");
    const frameAdd = vi.spyOn(firstFrame, "addEventListener");
    const first = attached(firstFrame);
    expect(winRemove).not.toHaveBeenCalled();
    const second = attached();
    // Attaching the second player already let go of the first one's handlers, before any detach.
    expect(winRemove).toHaveBeenCalledWith("message", winAdd.mock.calls[0]![1]);
    expect(frameRemove).toHaveBeenCalledWith("load", frameAdd.mock.calls[0]![1]);
    first.from(info(2));
    expect(isVideoSounding()).toBe(true);
    second.from(info(2));
    expect(isVideoSounding()).toBe(false);
    first.detach();
    second.from(info(1));
    expect(isVideoSounding()).toBe(true);
    second.detach();
    expect(isVideoSounding()).toBe(false);
  });

  describe("asking the player to report", () => {
    const hello = JSON.stringify({ event: "listening", id: 1, channel: "widget" });

    it("repeats every 250 ms from load until the player answers", () => {
      const v = attached();
      const sent = vi.mocked(v.frame.contentWindow.postMessage);
      v.frame.dispatchEvent(new Event("load"));
      expect(sent).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(750);
      expect(sent).toHaveBeenCalledTimes(4);
      expect(sent).toHaveBeenLastCalledWith(hello, NOCOOKIE);
      v.from(info(1));
      vi.advanceTimersByTime(5000);
      expect(sent).toHaveBeenCalledTimes(4);
    });

    it("gives up after 40 tries", () => {
      const v = attached();
      v.frame.dispatchEvent(new Event("load"));
      vi.advanceTimersByTime(60_000);
      expect(v.frame.contentWindow.postMessage).toHaveBeenCalledTimes(40);
    });

    it("is not stopped by a message from another window, and starts again on reload", () => {
      const v = attached();
      const sent = vi.mocked(v.frame.contentWindow.postMessage);
      v.frame.dispatchEvent(new Event("load"));
      post(info(1), { postMessage: vi.fn() });
      vi.advanceTimersByTime(250);
      expect(sent).toHaveBeenCalledTimes(2);
      v.from(info(1));
      v.frame.dispatchEvent(new Event("load"));
      expect(sent).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(250);
      expect(sent).toHaveBeenCalledTimes(4);
    });

    it("stops the timer when detached", () => {
      const v = attached();
      v.frame.dispatchEvent(new Event("load"));
      v.detach();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
