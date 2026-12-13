const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Extracts a strict 11-character YouTube video ID from standard watch, short, embed,
 * or YouTube Music URLs (or a bare 11-char video ID). Rejects everything else.
 */
export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (ID_RE.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith("http") ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const seg = url.pathname.slice(1);
      return ID_RE.test(seg) ? seg : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = url.searchParams.get("v");
      if (url.pathname === "/watch" && v && ID_RE.test(v)) return v;
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1] && ID_RE.test(parts[1])) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}
