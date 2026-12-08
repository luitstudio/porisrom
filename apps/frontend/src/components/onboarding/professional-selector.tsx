"use client";

import * as React from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { MultiSelectTags } from "@/components/onboarding/multi-select-tags";
import type { TaxonomyItem } from "@/lib/onboarding-types";

type Props = {
  label: string;
  options: TaxonomyItem[];
  selected: TaxonomyItem[];
  onChange: (items: TaxonomyItem[]) => void;
  creatable?: boolean;
  createKind?: "skill" | "profession";
  recommendedCategoryIds?: string[];
};

function subscribeDesktop(callback: () => void) {
  const media = window.matchMedia("(min-width: 1024px)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function ProfessionalSelector({ label, options, selected, onChange, creatable = false, createKind = "skill", recommendedCategoryIds = [] }: Props) {
  const desktop = React.useSyncExternalStore(subscribeDesktop, () => window.matchMedia("(min-width: 1024px)").matches, () => false);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const desktopContainer = React.useRef<HTMLDivElement>(null);
  const [query, setQuery] = React.useState("");
  const normalized = query.normalize("NFKC").trim().replace(/\s+/gu, " ");
  const all = [...options, ...selected.filter(item => !options.some(option => option.id === item.id))];
  const matches = all.filter(item => `${item.name} ${item.professionGroup ?? ""}`.toLocaleLowerCase().includes(normalized.toLocaleLowerCase())).sort((a, b) => Number(recommendedCategoryIds.includes(b.categoryId ?? "")) - Number(recommendedCategoryIds.includes(a.categoryId ?? "")));
  const canCreate = creatable && normalized.length >= 2 && normalized.length <= 60 && /^[\p{L}\p{N}][\p{L}\p{N} .+#&'()/-]*$/u.test(normalized) && !all.some(item => item.name.toLocaleLowerCase() === normalized.toLocaleLowerCase());
  function toggle(item: TaxonomyItem) {
    onChange(selected.some(value => value.id === item.id) ? selected.filter(value => value.id !== item.id) : [...selected, item]);
  }
  if (desktop) {
    const sorted = [...all].sort((a, b) => Number(recommendedCategoryIds.includes(b.categoryId ?? "")) - Number(recommendedCategoryIds.includes(a.categoryId ?? "")));
    return <div ref={desktopContainer} className="flex min-w-0 flex-col gap-2"><span className="text-sm font-medium">{label}</span><MultiSelectTags
      options={sorted.map(item => item.id)} selected={selected.map(item => item.id)} optionLabels={Object.fromEntries(sorted.map(item => [item.id, item.name]))} optionGroups={createKind === "profession" ? Object.fromEntries(sorted.map(item => [item.id, item.professionGroup ?? "Other"] )) : undefined}
      placeholder={`Select ${label.toLowerCase()}`} allowCustom={creatable}
      onCreate={name => { const value = name.normalize("NFKC").trim().replace(/\s+/gu, " "); if (value.length >= 2 && value.length <= 60 && /^[\p{L}\p{N}][\p{L}\p{N} .+#&'()/-]*$/u.test(value)) onChange([...selected, { id: `custom:${value.toLocaleLowerCase()}`, name: value }]); }}
      onChange={ids => onChange(ids.map(id => all.find(item => item.id === id)).filter((item): item is TaxonomyItem => Boolean(item)))}
    />{createKind === "profession" && <button type="button" className="self-start text-xs text-primary underline" onClick={() => { desktopContainer.current?.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.click(); setTimeout(() => document.querySelector<HTMLInputElement>("[cmdk-input]")?.focus(), 0); }}>Other / Not listed? Add your profession</button>}</div>;
  }
  return <div className="flex min-w-0 flex-col gap-2">
    <span className="text-sm font-medium">{label}</span>
    <button type="button" onClick={() => dialog.current?.showModal()} className="dropdown-trigger flex min-h-11 w-full items-center justify-between rounded-xl border border-[#d5d8e0] bg-white px-4 text-left text-sm text-[#111] focus-visible:outline-2 focus-visible:outline-offset-2" aria-label={`Select ${label}`}>
      {selected.length ? `${selected.length} selected` : `Select ${label.toLowerCase()}`}<ChevronDown className="size-4" />
    </button>
    <div className="flex flex-wrap gap-1.5">{selected.map(item => <span key={item.id} className="flex min-h-9 min-w-0 max-w-full items-center gap-1 rounded-full bg-[#eceef1] py-1 pl-3 pr-1 text-xs font-medium text-[#111]"><span className="min-w-0 break-words">{item.name}</span><button type="button" aria-label={`Remove ${item.name}`} onClick={() => toggle(item)} className="flex size-8 items-center justify-center rounded-full"><X className="size-3" /></button></span>)}</div>
    <dialog ref={dialog} aria-label={`Select ${label}`} onClose={() => setQuery("")} className="dropdown-dialog fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none flex-col rounded-t-2xl open:flex border border-[#dde0e6] bg-white p-4 text-[#111] shadow-xl backdrop:bg-black/50 sm:inset-0 sm:m-auto sm:max-h-[min(70dvh,36rem)] sm:w-[28rem] sm:rounded-xl">
      <div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold">{label}</h2><button type="button" className="min-h-11 px-3 text-sm font-semibold text-primary" onClick={() => dialog.current?.close()}>Done</button></div>
      <input autoComplete="off" type="search" aria-label={`Search ${label}`} value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${label.toLowerCase()}`} className="mb-2 min-h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      {createKind === "profession" && <button type="button" className="self-start pb-2 text-xs text-primary underline" onClick={() => dialog.current?.querySelector<HTMLInputElement>("input")?.focus()}>Other / Not listed? Add your profession</button>}
      <div className="min-h-0 overflow-y-auto overscroll-contain" style={{ WebkitOverflowScrolling: "touch" }}>
        {[...new Set(matches.map(item => createKind === "profession" ? item.professionGroup ?? "Other" : ""))].map(group => <div key={group || "all"}>
          {group && <p className="px-3 pt-3 pb-1 text-xs font-semibold text-muted-foreground">{group}</p>}
          {matches.filter(item => (createKind === "profession" ? item.professionGroup ?? "Other" : "") === group).map(item => <button type="button" key={item.id} onClick={() => toggle(item)} aria-pressed={selected.some(value => value.id === item.id)} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-[#f5f5f6] aria-pressed:bg-[#eef0f2] focus-visible:outline-2"><span className="min-w-0 flex-1 break-words">{item.name}</span>{selected.some(value => value.id === item.id) && <Check className="size-4 text-[#111]" />}</button>)}
        </div>)}
        {matches.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">No matching {label.toLowerCase()} found.</p>}
        {canCreate && <button type="button" onClick={() => { onChange([...selected, { id: `custom:${normalized.toLocaleLowerCase()}`, name: normalized }]); setQuery(""); }} className="min-h-11 w-full rounded-lg px-3 text-left text-sm font-medium text-primary">Add &quot;{normalized}&quot; as a new {createKind}</button>}
      </div>
    </dialog>
  </div>;
}
