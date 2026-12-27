/**
 * Whether Song Lab's embedded YouTube player is sounding, so "Play on my piano" does not judge the video as the
 * learner. It uses the embed's postMessage protocol (`enablejsapi=1`), with no script from YouTube.
 */

const EMBED_HOST = "https://www.youtube-nocookie.com";
const TRUSTED_ORIGINS: readonly string[] = [EMBED_HOST, "https://www.youtube.com"];
const PLAYING = 1;
const BUFFERING = 3;

/** The reference video's embed address, with the player API on and this page as its origin. */
export function videoEmbedSrc(videoId: string, origin: string): string {
  return `${EMBED_HOST}/embed/${videoId}?rel=0&enablejsapi=1&origin=${encodeURIComponent(origin)}`;
}

interface Attached {
  frame: HTMLIFrameElement;
  /** The player's last reported state, or null while it has reported nothing. */
  state: number | null;
  /** Stops listening and resending; safe to call twice. */
  stop: () => void;
}

/** YouTube's own widget script says "listening" every 250 ms until the player answers. */
const RESEND_MS = 250;
const MAX_TRIES = 40;

let current: Attached | null = null;

/** The player state in a YouTube widget message, or null for anything else. */
function stateOf(data: unknown): number | null {
  if (typeof data !== "string") return null;
  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof msg !== "object" || msg === null) return null;
  const { event, info } = msg as { event?: unknown; info?: unknown };
  if (event === "onStateChange") return typeof info === "number" ? info : null;
  if (event !== "infoDelivery" && event !== "initialDelivery") return null;
  const state = typeof info === "object" && info !== null ? (info as { playerState?: unknown }).playerState : undefined;
  return typeof state === "number" ? state : null;
}

/**
 * Starts tracking the player in `frame`; the returned function stops, and clears what was learned.
 * Works as a React ref callback (React 19 runs the returned function when the iframe goes away).
 */
export function attachVideo(frame: HTMLIFrameElement): () => void {
  current?.stop();
  let timer: ReturnType<typeof setInterval> | undefined;
  let replied = false;
  const hello = () => frame.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), EMBED_HOST);
  const quiet = () => {
    clearInterval(timer);
    timer = undefined;
  };
  // The player only sends its state to a page that says it is listening, and only once it has loaded.
  const onLoad = () => {
    me.state = null;
    replied = false;
    quiet();
    hello();
    let tries = 1;
    timer = setInterval(() => {
      if (replied || tries >= MAX_TRIES) return quiet();
      tries += 1;
      hello();
    }, RESEND_MS);
  };
  const onMessage = (event: MessageEvent) => {
    if (!TRUSTED_ORIGINS.includes(event.origin) || event.source !== frame.contentWindow) return;
    replied = true;
    const state = stateOf(event.data);
    if (state !== null) me.state = state;
  };
  const me: Attached = {
    frame,
    state: null,
    stop: () => {
      quiet();
      frame.removeEventListener("load", onLoad);
      window.removeEventListener("message", onMessage);
      if (current === me) current = null;
    },
  };
  current = me;
  frame.addEventListener("load", onLoad);
  window.addEventListener("message", onMessage);
  return me.stop;
}

/**
 * True while an attached player plays or buffers. A player that has not reported yet counts as sounding:
 * judging the video's sound as the learner is worse than not judging for a moment.
 */
export function isVideoSounding(): boolean {
  if (!current) return false;
  return current.state === null || current.state === PLAYING || current.state === BUFFERING;
}
