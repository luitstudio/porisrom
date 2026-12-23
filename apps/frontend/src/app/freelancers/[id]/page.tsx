import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { cache } from "react";
import { ArrowLeft, Star } from "lucide-react";

import { AppLink } from "@/components/common/app-link";
import {
  ConnectionActionPanel,
  type ConnectionSummary,
} from "@/components/connections/connection-action-panel";
import { PortfolioGallery } from "@/components/discovery/portfolio-gallery";
import { initialsFor, mergeNames, Rating, Tag, VerifiedBadge } from "@/components/discovery/profile-ui";
import { Footer } from "@/components/layout/footer";
import { Navbar } from "@/components/layout/navbar";
import { CounterpartSafety } from "@/components/safety/safety-controls";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { BackendApiError, backendFetch } from "@/lib/backend-api";
import type { PortfolioItem } from "@/lib/portfolio-media";
import { loginPath } from "@/lib/return-path";
import { cn } from "@/lib/utils";
import { fetchAsViewer, getViewer } from "@/lib/viewer";

type FreelancerProfile = {
  id: string;
  userId: string;
  bio: string | null;
  profilePhotoUrl: string | null;
  state: string | null;
  district: string | null;
  languages: string[];
  experienceLevel: string | null;
  isBadgeVerified: boolean;
  ratingAvg: number;
  ratingCount: number;
  user: { name: string };
  categories: { category: { id: string; name: string } }[];
  customProfessions?: { id: string; name: string }[];
  skills: { skill: { id: string; name: string } }[];
  customSkills?: { id: string; name: string }[];
  portfolioItems: PortfolioItem[];
};

type ProfileReview = {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  author: { id: string; name: string };
};

// Shared by the page and its metadata. A profile hidden by a block is reported by the backend as missing.
const getProfile = cache(async (id: string): Promise<FreelancerProfile | null> => {
  try {
    return await fetchAsViewer<FreelancerProfile>(`/freelancers/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof BackendApiError && err.status === 404) return null;
    throw err;
  }
});

/** Null when reviews could not be loaded: the rest of the profile is still useful. */
async function getReviews(id: string): Promise<ProfileReview[] | null> {
  return fetchAsViewer<ProfileReview[]>(`/freelancers/${encodeURIComponent(id)}/reviews`).catch(() => null);
}

const reviewDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const profile = await getProfile(id);
  return { title: profile ? `${profile.user.name} — Porisrom` : "Freelancer — Porisrom" };
}

export default async function FreelancerProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [viewer, profile, reviews] = await Promise.all([getViewer(), getProfile(id), getReviews(id)]);
  if (!profile) notFound();

  const firstName = profile.user.name.trim().split(/\s+/)[0];
  const professions = mergeNames(profile.categories.map(({ category }) => category.name), profile.customProfessions?.map(({ name }) => name));
  const skills = mergeNames(profile.skills.map(({ skill }) => skill.name), profile.customSkills?.map(({ name }) => name));
  const location = [profile.district, profile.state].filter(Boolean).join(", ");
  const details = [
    { label: "Experience", value: profile.experienceLevel },
    { label: "Location", value: location },
    { label: "Languages", value: profile.languages.join(", ") },
  ].filter(({ value }) => value);

  // Only a client can connect with a freelancer; messaging and work stay behind an accepted connection.
  const isClient = viewer?.user.role === "client" && viewer.user.id !== profile.userId;
  let connection: ConnectionSummary | null | undefined;
  if (viewer && isClient) {
    connection = await backendFetch<ConnectionSummary[]>("/connections", { accessToken: viewer.accessToken })
      .then(connections => connections.find(({ requesterId, receiverId }) =>
        (requesterId === viewer.user.id && receiverId === profile.userId) ||
        (requesterId === profile.userId && receiverId === viewer.user.id)) ?? null)
      .catch(() => undefined);
  }

  return (
    <div className="flex flex-1 flex-col">
      <Navbar isAuthenticated={viewer !== null} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pt-28 pb-16 sm:px-8 sm:pt-32">
        <Link href="/freelancers" className="inline-flex min-h-11 items-center gap-2 rounded text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Find freelancers
        </Link>

        <header className="mt-4 flex flex-col gap-6 border-b border-border pb-8 sm:flex-row sm:items-center">
          <Avatar className="size-24 shrink-0 sm:size-28">
            {profile.profilePhotoUrl && <AvatarImage src={profile.profilePhotoUrl} alt="" />}
            <AvatarFallback className="bg-accent text-2xl font-semibold text-accent-foreground">{initialsFor(profile.user.name)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="min-w-0 text-3xl leading-tight font-semibold tracking-tight break-words text-foreground">{profile.user.name}</h1>
              {profile.isBadgeVerified && <VerifiedBadge />}
            </div>
            {professions.length > 0 && <p className="mt-1.5 text-base break-words text-muted-foreground">{professions.join(" · ")}</p>}
            <Rating average={profile.ratingAvg} count={profile.ratingCount} className="mt-3" />
          </div>
          {!viewer && (
            <div className="sm:max-w-60 sm:text-right">
              <AppLink href={loginPath(`/freelancers/${profile.id}`)} className={cn(buttonVariants(), "h-12 w-full rounded-xl px-6 text-base sm:w-auto")}>Log in to connect</AppLink>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">Clients can message {firstName} once a connection request is accepted.</p>
            </div>
          )}
          {viewer && isClient && (connection === undefined
            ? <p role="status" className="text-sm text-muted-foreground sm:max-w-60">Your connection status couldn&apos;t load. Refresh the page to try again.</p>
            : <ConnectionActionPanel viewerUserId={viewer.user.id} profileUserId={profile.userId} connection={connection} currentPath={`/freelancers/${profile.id}`} messagesBasePath="/dashboard/client/messages" className="shrink-0" />)}
        </header>

        <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-14">
          <div className="grid min-w-0 content-start gap-10">
            <section aria-labelledby="about">
              <h2 id="about" className="text-xl font-semibold tracking-tight text-foreground">About</h2>
              {profile.bio
                ? <p className="mt-3 max-w-[70ch] text-base leading-7 break-words whitespace-pre-line text-foreground/85">{profile.bio}</p>
                : <p className="mt-3 text-sm text-muted-foreground">{firstName} hasn&apos;t added a description yet.</p>}
            </section>

            <section aria-labelledby="portfolio">
              <h2 id="portfolio" className="text-xl font-semibold tracking-tight text-foreground">Portfolio</h2>
              <PortfolioGallery items={profile.portfolioItems} />
            </section>

            <section aria-labelledby="reviews">
              <h2 id="reviews" className="text-xl font-semibold tracking-tight text-foreground">Reviews</h2>
              {reviews === null ? (
                <p role="status" className="mt-3 text-sm text-muted-foreground">Reviews couldn&apos;t load. Refresh the page to try again.</p>
              ) : reviews.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No reviews yet. Clients can leave one after completed work.</p>
              ) : (
                <ul className="mt-2 divide-y divide-border">
                  {reviews.map(review => (
                    <li key={review.id} className="py-5">
                      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                        <span className="min-w-0 text-sm font-semibold break-words text-foreground">{review.author.name}</span>
                        <time dateTime={review.createdAt} className="text-xs text-muted-foreground">{reviewDate.format(new Date(review.createdAt))}</time>
                      </div>
                      <span role="img" aria-label={`${review.rating} out of 5`} className="mt-1.5 flex gap-0.5">
                        {[1, 2, 3, 4, 5].map(star => <Star key={star} aria-hidden="true" className={cn("size-3.5", star <= review.rating ? "fill-foreground text-foreground" : "text-border")} />)}
                      </span>
                      {review.comment && <p className="mt-3 max-w-[70ch] text-sm leading-6 break-words whitespace-pre-line text-foreground/85">{review.comment}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside className="grid content-start gap-8 max-lg:order-first" aria-label="Professional details">
            {details.length > 0 && (
              <dl className="grid gap-4 rounded-2xl border border-border bg-card p-5">
                {details.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 text-sm font-medium break-words text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {skills.length > 0 && (
              <section aria-labelledby="skills">
                <h2 id="skills" className="text-sm font-semibold text-foreground">Skills</h2>
                <div className="mt-3 flex flex-wrap gap-2">{skills.map(skill => <Tag key={skill}>{skill}</Tag>)}</div>
              </section>
            )}
          </aside>
        </div>

        {viewer && viewer.user.id !== profile.userId && <div className="mt-12 border-t border-border pt-4"><CounterpartSafety targetUserId={profile.userId} /></div>}
      </main>

      <Footer />
    </div>
  );
}
