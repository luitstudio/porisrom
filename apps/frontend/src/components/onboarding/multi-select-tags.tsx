"use client";

import * as React from "react";
import { Check, ChevronDown, Plus, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

type MultiSelectTagsProps = {
  options: string[];
  selected: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  allowCustom?: boolean;
  onCreate?: (name: string) => void;
  optionLabels?: Record<string, string>;
  optionGroups?: Record<string, string>;
  popoverContentClassName?: string;
};

export function MultiSelectTags({
  options,
  selected,
  onChange,
  placeholder = "Select options",
  allowCustom = false,
  onCreate,
  optionLabels = {},
  optionGroups = {},
  popoverContentClassName,
}: MultiSelectTagsProps) {
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");

  function toggle(value: string) {
    if (selected.includes(value)) {
      onChange(selected.filter((v) => v !== value));
    } else {
      onChange([...selected, value]);
    }
  }

  function remove(value: string) {
    onChange(selected.filter((v) => v !== value));
  }

  const trimmedSearch = search.trim();
  const canAddCustom =
    allowCustom &&
    trimmedSearch.length > 0 &&
    !options.some((o) => (optionLabels[o] ?? o).toLowerCase() === trimmedSearch.toLowerCase()) &&
    !selected.some((s) => (optionLabels[s] ?? s).toLowerCase() === trimmedSearch.toLowerCase());

  const groups = [...new Set(options.map(option => optionGroups[option] ?? ""))];
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              className="dropdown-trigger flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-[#d5d8e0] bg-white px-4 py-2 text-left text-sm text-[#111] outline-none focus-visible:ring-2 focus-visible:ring-[#7d8491]"
              aria-label={selected.length === 0 ? placeholder : `${selected.length} selected`}
            />
          }
        >
          <span className={cn("min-w-0 truncate", selected.length === 0 && "text-muted-foreground")}>
            {selected.length === 0
              ? placeholder
              : `${selected.length} selected`}
          </span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </PopoverTrigger>
        <PopoverContent className={cn("dropdown-surface w-[min(var(--anchor-width),calc(100vw-2rem))] min-w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-[#dde0e6] bg-white p-2 text-[#111] shadow-[0_12px_30px_rgba(0,0,0,0.12)]", popoverContentClassName)} align="start" sideOffset={6}>
          <Command className="dropdown-command" shouldFilter={!allowCustom}>
            <CommandInput
              placeholder={`Search ${placeholder.replace(/^select\s+/i, "").toLowerCase()}...`}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              <CommandEmpty>No results found.</CommandEmpty>
              {groups.map(group => <CommandGroup key={group || "all"} heading={group || undefined}>
                {options.filter(option => (optionGroups[option] ?? "") === group).filter(option =>
                  allowCustom ? `${optionLabels[option] ?? option} ${group}`.toLowerCase().includes(search.toLowerCase()) : true
                ).map(option => {
                  const isSelected = selected.includes(option);
                  return <CommandItem key={option} value={option} keywords={[optionLabels[option] ?? option, group]} onSelect={() => toggle(option)} className={cn("min-h-11", isSelected && "dropdown-selected")}>
                    <span className="min-w-0 flex-1 break-words">{optionLabels[option] ?? option}</span>{isSelected && <Check className="size-4 text-[#111]" aria-label="Selected" />}
                  </CommandItem>;
                })}
              </CommandGroup>)}
              {canAddCustom && <CommandGroup><CommandItem value={trimmedSearch} onSelect={() => { if (onCreate) onCreate(trimmedSearch); else onChange([...selected, trimmedSearch]); setSearch(""); }}><Plus className="size-3.5" />Add &quot;{trimmedSearch}&quot;</CommandItem></CommandGroup>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((value) => (
            <span
              key={value}
              className="flex min-h-9 min-w-0 max-w-full items-center gap-1 rounded-full bg-[#eceef1] py-1 pl-3 pr-1 text-xs font-medium text-[#111]"
            >
              <span className="min-w-0 truncate">{optionLabels[value] ?? value}</span>
              <button
                type="button"
                aria-label={`Remove ${optionLabels[value] ?? value}`}
                onClick={() => remove(value)}
                className="flex size-8 shrink-0 items-center justify-center rounded-full text-accent-foreground/60 hover:bg-background/60 hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
