export type PortfolioItem = { id: string; title: string; type: string; url: string; description: string | null };

export type PortfolioMedia =
  | { kind: "image"; url: string }
  | { kind: "video"; provider: "YouTube" | "Vimeo"; url: string; embedUrl: string }
  | { kind: "link"; url: string; host: string };

/** Parses a user-supplied link, accepting only plain web addresses (no javascript:, data: or embedded credentials). */
export function safeExternalUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function youTubeId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const segments = url.pathname.split("/").filter(Boolean);
  let id: string | null = null;
  if (host === "youtu.be") id = segments[0] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = segments[0] === "watch" ? url.searchParams.get("v") : ["shorts", "embed", "live"].includes(segments[0]) ? segments[1] ?? null : null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

function vimeoEmbed(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "vimeo.com" && host !== "player.vimeo.com") return null;
  const match = /^\/(?:video\/)?(\d+)(?:\/([0-9a-f]+))?\/?$/i.exec(url.pathname);
  if (!match) return null;
  const query = new URLSearchParams({ autoplay: "1", dnt: "1" });
  // Unlisted videos carry a hash that the player needs.
  const hash = match[2] ?? url.searchParams.get("h");
  if (hash && /^[0-9a-f]+$/i.test(hash)) query.set("h", hash);
  return `https://player.vimeo.com/video/${match[1]}?${query}`;
}

/** Decides how a portfolio item is shown. Embed addresses are rebuilt from a validated id, never taken from the user. */
export function portfolioMedia(item: Pick<PortfolioItem, "type" | "url">): PortfolioMedia | null {
  const url = safeExternalUrl(item.url);
  if (!url) return null;
  const youTube = youTubeId(url);
  if (youTube) return { kind: "video", provider: "YouTube", url: url.href, embedUrl: `https://www.youtube-nocookie.com/embed/${youTube}?autoplay=1&rel=0` };
  const vimeo = vimeoEmbed(url);
  if (vimeo) return { kind: "video", provider: "Vimeo", url: url.href, embedUrl: vimeo };
  if (item.type === "image") return { kind: "image", url: url.href };
  return { kind: "link", url: url.href, host: url.hostname.replace(/^www\./, "") };
}
