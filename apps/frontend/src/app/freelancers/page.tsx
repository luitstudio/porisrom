import Link from "next/link";
import type { Metadata } from "next";

import { FreelancerCard, type FreelancerSearchItem } from "@/components/discovery/freelancer-card";
import { FreelancerDiscoveryError } from "@/components/discovery/freelancer-discovery-error";
import { FreelancerDiscoveryTransition } from "@/components/discovery/freelancer-discovery-transition";
import { Footer } from "@/components/layout/footer";
import { Navbar } from "@/components/layout/navbar";
import { ASSAM_DISTRICTS } from "@/lib/assam-districts";
import { backendFetch } from "@/lib/backend-api";
import { fetchAsViewer, getViewer } from "@/lib/viewer";

const LAUNCH_STATE = "Assam";

export const metadata: Metadata = {
  title: "Find Freelancers — Porisrom",
};

const EXPERIENCE_RANGES = ["Less than 1 year", "1–2 years", "3–5 years", "5+ years"];

const RATING_OPTIONS = ["5", "4", "3", "2", "1"];

type Category = { id: string; name: string; slug: string };
type Skill = { id: string; name: string; categoryId: string | null };

type SearchResult = {
  items: FreelancerSearchItem[];
  page: number;
  pageSize: number;
  total: number;
};

function buildQueryString(params: Record<string, string | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  return query.toString();
}

export default async function FreelancersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const keyword = typeof params.keyword === "string" ? params.keyword : undefined;
  const categoryId = typeof params.categoryId === "string" ? params.categoryId : undefined;
  const skillId = typeof params.skillId === "string" ? params.skillId : undefined;
  const district = typeof params.district === "string" ? params.district : undefined;
  const experienceLevel =
    typeof params.experienceLevel === "string" ? params.experienceLevel : undefined;
  const minRating = typeof params.minRating === "string" ? params.minRating : undefined;
  const verifiedOnly = params.verifiedOnly === "true";
  const page = typeof params.page === "string" ? Number(params.page) || 1 : 1;

  const isAuthenticated = (await getViewer()) !== null;
  const [categories, skills, result] = await Promise.all([
    backendFetch<Category[]>("/categories").catch(() => null),
    backendFetch<Skill[]>("/skills").catch(() => null),
    fetchAsViewer<SearchResult>(
      `/search/freelancers?${buildQueryString({
        keyword,
        categoryId,
        skillId,
        state: LAUNCH_STATE,
        district,
        experienceLevel,
        minRating,
        verifiedOnly: verifiedOnly ? "true" : undefined,
        page: String(page),
        pageSize: "12",
      })}`
    ).catch(() => null),
  ]);

  if (!categories || !skills || !result) {
    return <FreelancerDiscoveryError isAuthenticated={isAuthenticated} />;
  }

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const hasActiveFilters = Boolean(
    keyword || categoryId || skillId || district || experienceLevel || minRating || verifiedOnly || page > 1,
  );
  const activeFilterLabels = [
    keyword ? `Search: ${keyword}` : null,
    categoryId ? categories.find(({ id }) => id === categoryId)?.name ?? "Category" : null,
    skillId ? skills.find(({ id }) => id === skillId)?.name ?? "Skill" : null,
    district ? `${district}, Assam` : null,
    experienceLevel ?? null,
    minRating ? `${minRating}+ rating` : null,
    verifiedOnly ? "Verified only" : null,
  ].filter((label): label is string => Boolean(label));
  const pageHref = (nextPage: number) =>
    `/freelancers?${buildQueryString({
      keyword,
      categoryId,
      skillId,
      district,
      experienceLevel,
      minRating,
      verifiedOnly: verifiedOnly ? "true" : undefined,
      page: String(nextPage),
    })}`;

  return (
    <div className="flex flex-1 flex-col">
      <Navbar isAuthenticated={isAuthenticated} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pt-28 pb-16 sm:px-8 sm:pt-32">
        <FreelancerDiscoveryTransition>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">Find freelancers</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {result.total} approved freelancer{result.total === 1 ? "" : "s"} in {LAUNCH_STATE}
          </p>

        <form data-discovery-form className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4" method="get">
          <input
            type="search"
            name="keyword"
            defaultValue={keyword ?? ""}
            placeholder="Name, skill, or service"
            aria-label="Search freelancers"
            className="col-span-2 h-11 min-w-0 rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:col-span-1 md:text-sm"
          />
          <select
            name="categoryId"
            aria-label="Filter freelancers by category"
            defaultValue={categoryId ?? ""}
            className="h-11 min-w-0 w-full rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:text-sm"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            name="skillId"
            aria-label="Filter freelancers by skill"
            defaultValue={skillId ?? ""}
            className="h-11 min-w-0 w-full rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:text-sm"
          >
            <option value="">All skills</option>
            {skills.map((skill) => (
              <option key={skill.id} value={skill.id}>
                {skill.name}
              </option>
            ))}
          </select>
          <select
            name="district"
            aria-label="Filter freelancers by district"
            defaultValue={district ?? ""}
            className="h-11 min-w-0 w-full rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:text-sm"
          >
            <option value="">All Assam districts</option>
            {ASSAM_DISTRICTS.map((districtName) => (
              <option key={districtName} value={districtName}>
                {districtName}
              </option>
            ))}
          </select>
          <select
            name="experienceLevel"
            aria-label="Filter freelancers by experience"
            defaultValue={experienceLevel ?? ""}
            className="h-11 min-w-0 w-full rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:text-sm"
          >
            <option value="">Any experience</option>
            {EXPERIENCE_RANGES.map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </select>
          <select
            name="minRating"
            aria-label="Filter freelancers by minimum rating"
            defaultValue={minRating ?? ""}
            className="h-11 min-w-0 w-full rounded-lg border border-input bg-transparent px-3 text-base text-foreground md:text-sm"
          >
            <option value="">Any rating</option>
            {RATING_OPTIONS.map((rating) => (
              <option key={rating} value={rating}>
                {rating}+ rating
              </option>
            ))}
          </select>
          <label className="flex h-11 min-w-0 items-center gap-2 rounded-lg border border-input px-3 text-sm text-foreground">
            <input className="size-4 shrink-0" type="checkbox" name="verifiedOnly" value="true" defaultChecked={verifiedOnly} />
            Verified only
          </label>
          <button
            type="submit"
            className="col-span-2 h-11 w-full rounded-lg bg-primary md:col-span-1 px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Apply filters
          </button>
        </form>

        {hasActiveFilters && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {activeFilterLabels.map((label) => (
              <span key={label} className="max-w-full truncate rounded-full bg-accent px-3 py-1.5 text-xs text-accent-foreground">
                {label}
              </span>
            ))}
            <Link data-discovery-navigation href="/freelancers" className="ml-auto min-h-11 shrink-0 content-center px-2 text-sm font-medium text-primary hover:underline">
              Clear filters
            </Link>
          </div>
        )}

        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {result.items.map((item) => <FreelancerCard key={item.id} item={item} />)}
          {result.items.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-border px-6 py-14 text-center">
              <h2 className="text-lg font-semibold text-foreground">{hasActiveFilters ? "No freelancers match these filters" : "No freelancers are listed yet"}</h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                {hasActiveFilters
                  ? "Try a broader search, or remove a filter to see more people."
                  : "Profiles appear here once they’ve been reviewed and approved. Please check back soon."}
              </p>
              {hasActiveFilters && (
                <Link data-discovery-navigation href="/freelancers" className="mt-6 inline-flex min-h-11 items-center rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
                  Clear filters
                </Link>
              )}
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <nav className="mt-10 flex w-full items-center justify-between gap-2 text-sm sm:justify-center sm:gap-4" aria-label="Freelancer results pages">
            {page <= 1 ? (
              <span aria-disabled="true" className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border px-3 py-2 text-muted-foreground opacity-50 sm:flex-none sm:px-4">
                Previous
              </span>
            ) : (
              <Link
                data-discovery-navigation
                href={pageHref(page - 1)}
                className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border px-3 py-2 font-medium text-foreground hover:border-primary/40 hover:text-primary sm:flex-none sm:px-4"
              >
                Previous
              </Link>
            )}
            <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground sm:text-sm">Page {page} of {totalPages}</span>
            {page >= totalPages ? (
              <span aria-disabled="true" className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border px-3 py-2 text-muted-foreground opacity-50 sm:flex-none sm:px-4">
                Next
              </span>
            ) : (
              <Link
                data-discovery-navigation
                href={pageHref(page + 1)}
                className="flex min-h-11 flex-1 items-center justify-center rounded-lg border border-border px-3 py-2 font-medium text-foreground hover:border-primary/40 hover:text-primary sm:flex-none sm:px-4"
              >
                Next
              </Link>
            )}
          </nav>
        )}
        </FreelancerDiscoveryTransition>
      </main>

      <Footer />
    </div>
  );
}
