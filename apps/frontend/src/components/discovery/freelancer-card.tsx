import Link from "next/link";

import { initialsFor, mergeNames, Rating, VerifiedBadge } from "@/components/discovery/profile-ui";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export type FreelancerSearchItem = {
  id: string;
  bio: string | null;
  profilePhotoUrl: string | null;
  state: string | null;
  district: string | null;
  experienceLevel: string | null;
  isBadgeVerified: boolean;
  ratingAvg: number;
  ratingCount: number;
  user: { name: string };
  categories: { category: { id: string; name: string } }[];
  customProfessions?: { id: string; name: string }[];
  skills?: { skill: { id: string; name: string } }[];
  customSkills?: { id: string; name: string }[];
  _count?: { portfolioItems: number };
};

const VISIBLE_SKILLS = 4;

export function FreelancerCard({ item }: { item: FreelancerSearchItem }) {
  const professions = mergeNames(item.categories.map(({ category }) => category.name), item.customProfessions?.map(({ name }) => name));
  const skills = mergeNames(item.skills?.map(({ skill }) => skill.name) ?? [], item.customSkills?.map(({ name }) => name));
  const location = [item.district, item.state].filter(Boolean).join(", ");
  const works = item._count?.portfolioItems ?? 0;
  const details = [location, item.experienceLevel && `${item.experienceLevel} experience`].filter(Boolean);

  return (
    <article className="group relative flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card p-5 transition-[border-color,box-shadow] hover:border-foreground/25 hover:shadow-[0_12px_32px_-20px_rgba(23,25,35,0.35)] has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <div className="flex items-start gap-4">
        <Avatar className="size-14 shrink-0">
          {item.profilePhotoUrl && <AvatarImage src={item.profilePhotoUrl} alt="" />}
          <AvatarFallback className="bg-accent text-base font-semibold text-accent-foreground">{initialsFor(item.user.name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="min-w-0 text-base font-semibold break-words text-foreground">
              {/* The stretched link makes the whole card clickable while keeping one clear link for assistive technology. */}
              <Link href={`/freelancers/${item.id}`} className="outline-none after:absolute after:inset-0 after:rounded-2xl">{item.user.name}</Link>
            </h2>
            {item.isBadgeVerified && <VerifiedBadge />}
          </div>
          {professions.length > 0 && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{professions.join(" · ")}</p>}
          <Rating average={item.ratingAvg} count={item.ratingCount} className="mt-1.5" />
        </div>
      </div>

      {item.bio && <p className="mt-4 line-clamp-3 text-sm leading-6 break-words text-foreground/80">{item.bio}</p>}

      {skills.length > 0 && (
        <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Skills">
          {skills.slice(0, VISIBLE_SKILLS).map(skill => (
            <li key={skill} className="max-w-full truncate rounded-full bg-secondary px-2.5 py-1 text-xs text-foreground">{skill}</li>
          ))}
          {skills.length > VISIBLE_SKILLS && <li className="px-1 py-1 text-xs text-muted-foreground">+ more</li>}
        </ul>
      )}

      {(details.length > 0 || works > 0) && (
        <div className="mt-auto pt-5">
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-4 text-xs text-muted-foreground">
            {details.map(detail => <span key={detail}>{detail}</span>)}
            {works > 0 && <span>{works} portfolio item{works === 1 ? "" : "s"}</span>}
          </div>
        </div>
      )}
    </article>
  );
}
