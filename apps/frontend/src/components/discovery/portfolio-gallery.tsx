"use client";

import * as React from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, ImageOff, Play } from "lucide-react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { portfolioMedia, type PortfolioItem } from "@/lib/portfolio-media";

const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
/** Default given to links that onboarding saves without asking for a name. */
const UNNAMED = "Portfolio link";

/** Images and links are supplied by freelancers, so nothing sends them our address and videos load only on request. */
export function PortfolioGallery({ items }: { items: PortfolioItem[] }) {
  const entries = items.flatMap(item => {
    const media = portfolioMedia(item);
    return media ? [{ item, media }] : [];
  });
  const images = entries.flatMap(({ item, media }) => (media.kind === "image" ? [{ item, url: media.url }] : []));
  const videos = entries.flatMap(({ item, media }) => (media.kind === "video" ? [{ item, media }] : []));
  const links = entries.flatMap(({ item, media }) => (media.kind === "link" ? [{ item, media }] : []));
  const [open, setOpen] = React.useState<number | null>(null);

  if (entries.length === 0) {
    return <p className="mt-4 rounded-2xl border border-dashed border-border px-6 py-8 text-center text-sm text-muted-foreground">No portfolio items yet.</p>;
  }

  const current = open === null ? null : images[open];
  const step = (delta: number) => setOpen(index => (index === null ? null : (index + delta + images.length) % images.length));

  return (
    <div className="mt-4 grid gap-6">
      {images.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {images.map(({ item, url }, index) => (
            <li key={item.id} className="min-w-0">
              <button type="button" onClick={() => setOpen(index)} aria-label={`View ${item.title}`} className={`group block w-full overflow-hidden rounded-xl border border-border bg-secondary text-left ${FOCUS}`}>
                <PortfolioImage src={url} alt="" className="aspect-4/3 w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transform-none" />
              </button>
              <p className="mt-2 truncate text-sm font-medium text-foreground">{item.title}</p>
            </li>
          ))}
        </ul>
      )}

      {videos.length > 0 && (
        <ul className="grid gap-4 sm:grid-cols-2">
          {videos.map(({ item, media }) => (
            <li key={item.id} className="min-w-0">
              <VideoEmbed title={item.title === UNNAMED ? `${media.provider} video` : item.title} provider={media.provider} embedUrl={media.embedUrl} />
              {item.description && <p className="mt-2 text-sm leading-6 break-words text-muted-foreground">{item.description}</p>}
            </li>
          ))}
        </ul>
      )}

      {links.length > 0 && (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {links.map(({ item, media }) => (
            <li key={item.id}>
              <a href={media.url} target="_blank" rel="noopener noreferrer nofollow ugc" className={`flex min-h-14 items-center gap-4 rounded-2xl px-4 py-3 transition-colors hover:bg-secondary ${FOCUS}`}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">{item.title === UNNAMED ? media.host : item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.description || (item.title === UNNAMED ? "External link" : media.host)}</span>
                </span>
                <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={current !== null} onOpenChange={isOpen => { if (!isOpen) setOpen(null); }}>
        {current && (
          <DialogContent
            className="max-w-[calc(100%-1.5rem)] gap-3 rounded-2xl p-3 sm:max-w-4xl sm:p-4"
            onKeyDown={event => {
              if (images.length < 2) return;
              if (event.key === "ArrowLeft") step(-1);
              if (event.key === "ArrowRight") step(1);
            }}
          >
            <DialogTitle className="truncate pr-10 text-sm font-semibold">{current.item.title}</DialogTitle>
            <div className="relative flex items-center justify-center overflow-hidden rounded-xl bg-secondary">
              <PortfolioImage key={current.item.id} src={current.url} alt={current.item.title} className="max-h-[70dvh] min-h-40 w-full object-contain" />
            </div>
            {(current.item.description || images.length > 1) && (
              <div className="flex items-center justify-between gap-4">
                <p className="min-w-0 text-sm leading-6 break-words text-muted-foreground">{current.item.description}</p>
                {images.length > 1 && (
                  <div className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <button type="button" onClick={() => step(-1)} aria-label="Previous image" className={`flex size-11 items-center justify-center rounded-full hover:bg-secondary ${FOCUS}`}><ChevronLeft className="size-5" /></button>
                    <span aria-live="polite" className="tabular-nums">{(open ?? 0) + 1} / {images.length}</span>
                    <button type="button" onClick={() => step(1)} aria-label="Next image" className={`flex size-11 items-center justify-center rounded-full hover:bg-secondary ${FOCUS}`}><ChevronRight className="size-5" /></button>
                  </div>
                )}
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function PortfolioImage({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [failed, setFailed] = React.useState(false);
  // An image can fail before hydration attaches onError.
  const check = React.useCallback((node: HTMLImageElement | null) => {
    if (node?.complete && node.naturalWidth === 0) setFailed(true);
  }, []);
  if (failed) {
    return (
      <span className={`flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground ${className}`}>
        <ImageOff className="size-5" aria-hidden="true" />Image unavailable
      </span>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- arbitrary freelancer-supplied hosts must not go through our image optimizer
  return <img ref={check} src={src} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={className} />;
}

function VideoEmbed({ title, provider, embedUrl }: { title: string; provider: string; embedUrl: string }) {
  const [playing, setPlaying] = React.useState(false);
  if (playing) {
    return (
      <iframe
        src={embedUrl} title={title} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        className="aspect-video w-full rounded-xl border border-border bg-black"
      />
    );
  }
  return (
    <button type="button" onClick={() => setPlaying(true)} aria-label={`Play ${title} from ${provider}`} className={`group flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-xl bg-[#171923] p-4 text-center text-white ${FOCUS}`}>
      <span className="flex size-14 items-center justify-center rounded-full bg-white text-[#171923] transition-transform group-hover:scale-105 motion-reduce:transform-none"><Play className="ml-0.5 size-6 fill-current" aria-hidden="true" /></span>
      <span className="line-clamp-2 text-sm font-medium break-words">{title}</span>
      <span className="text-xs text-white/70">Plays from {provider}</span>
    </button>
  );
}
