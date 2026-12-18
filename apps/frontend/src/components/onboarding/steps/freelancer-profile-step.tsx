"use client";

import * as React from "react";
import { Award, Briefcase, Camera, CircleCheck, Clock3, FileText, MapPin, User } from "lucide-react";

import { AvatarSelector } from "@/components/onboarding/avatar-uploader";
import { BentoCard } from "@/components/onboarding/bento-card";
import { FileDropField } from "@/components/onboarding/file-drop-field";
import { ProfessionalSelector } from "@/components/onboarding/professional-selector";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  EXPERIENCE_RANGES,
  LANGUAGES,
} from "@/lib/onboarding-data";
import { ASSAM_DISTRICTS } from "@/lib/assam-districts";
import type { FreelancerProfileData, TaxonomyItem, IdentityReviewStatus } from "@/lib/onboarding-types";

const MAX_IDENTITY_DOCUMENT_BYTES = 1024 * 1024;

type FreelancerProfileStepProps = {
  value: FreelancerProfileData;
  onChange: (value: FreelancerProfileData) => void;
  onValidityChange: (valid: boolean) => void;
  categories: TaxonomyItem[];
  skills: TaxonomyItem[];
  selectedSkills: TaxonomyItem[];
  onSkillsChange: (skills: TaxonomyItem[]) => void;
  identityDocumentStatus: IdentityReviewStatus;
};

export function FreelancerProfileStep({
  value,
  onChange,
  onValidityChange,
  categories,
  skills,
  selectedSkills,
  onSkillsChange,
  identityDocumentStatus,
}: FreelancerProfileStepProps) {
  function patch(next: Partial<FreelancerProfileData>) {
    onChange({ ...value, ...next });
  }

  React.useEffect(() => {
    onValidityChange(value.name.trim().length > 1 && value.professions.length > 0);
  }, [value.name, value.professions, onValidityChange]);

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3 [&_[data-slot=card]]:border [&_[data-slot=card]]:border-border [&_[data-slot=card]]:shadow-none">
      <div className="rounded-xl border border-border bg-card px-5 py-4 lg:col-span-3"><p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Your freelancer profile</p><h2 className="mt-1 text-base font-semibold text-foreground">Build trust with a complete profile</h2><p className="mt-1 text-sm leading-6 text-muted-foreground">Share the essentials now. You can save your progress and return at any time.</p></div>
      <BentoCard title="Profile photo" icon={Camera} rowSpan="2">
        <AvatarSelector
          value={value.profilePhotoFile}
          previewUrl={value.profilePhotoUrl}
          onPhotoChange={(profilePhotoFile) => patch({ profilePhotoFile })}
        />
      </BentoCard>

      <BentoCard title="Personal information" icon={User} span="2">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="freelancer-name" className="text-xs font-medium text-foreground">
              Full name
            </label>
            <Input
              id="freelancer-name"
              placeholder="Full name"
              value={value.name}
              onChange={(e) => patch({ name: e.target.value })}
              aria-invalid={value.name.length > 0 && value.name.trim().length < 2}
              className="min-h-11"
            />
            {value.name.length > 0 && value.name.trim().length < 2 && (
              <p className="text-xs text-destructive">Enter your full name.</p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="freelancer-phone" className="text-xs font-medium text-foreground">Phone number</label>
            <Input id="freelancer-phone" type="tel" autoComplete="tel" placeholder="+91 98765 43210" value={value.phone} onChange={(event) => patch({ phone: event.target.value })} className="min-h-11" />
            <p className="text-xs text-muted-foreground">Required to finish onboarding. Include a country code outside India.</p>
          </div>
          <Select
            value={value.language}
            onValueChange={(v) => patch({ language: v ?? "" })}
          >
            <SelectTrigger aria-label="Primary language" className="min-h-11 w-full">
              <SelectValue placeholder="Primary language" />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l} value={l}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <FileDropField
          accept=".pdf"
          allowedKinds={["pdf"]}
          fileLabel="Aadhaar PDF"
          hint="Upload your Aadhaar, both sides in one PDF, max 1 MB."
          maxSizeBytes={MAX_IDENTITY_DOCUMENT_BYTES}
          onFilesChange={(files) => patch({ aadhaarFiles: files.slice(0, 1) })}
        />
        <p className="text-xs leading-5 text-muted-foreground">
          Identity Document Review — your document is reviewed manually by Porisrom for identity verification.
        </p>
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground" aria-live="polite">
          {identityDocumentStatus === "pending" ? <Clock3 className="size-3.5 text-amber-600" /> : <CircleCheck className="size-3.5" />}
          {({ not_submitted: "Not submitted", pending: "Pending review", approved: "Approved", rejected: "Rejected — choose a replacement PDF" })[identityDocumentStatus]}
        </p>
      </BentoCard>

      <BentoCard title="Location" icon={MapPin}>
        <label htmlFor="freelancer-onboarding-address" className="text-xs font-medium text-foreground">Street or city</label>
        <Input
          id="freelancer-onboarding-address"
          placeholder="Street, city"
          value={value.address}
          onChange={(e) => patch({ address: e.target.value })}
          className="min-h-11"
        />
        <div className="grid grid-cols-1 gap-3 min-[430px]:grid-cols-2">
          <Input value="Assam" readOnly aria-label="State" className="min-h-11" />
          <Select
            value={value.district}
            onValueChange={(v) => patch({ district: v ?? "" })}
          >
            <SelectTrigger aria-label="Assam district" className="min-h-11 w-full">
              <SelectValue placeholder="Assam district" />
            </SelectTrigger>
            <SelectContent>
              {ASSAM_DISTRICTS.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </BentoCard>

      <BentoCard title="Professional Information" icon={Briefcase}>
        <p className="text-sm text-muted-foreground">Choose your professions and skills so clients can find your work.</p>
        <ProfessionalSelector label="Profession / Service Categories" options={categories} selected={value.professions} onChange={professions => patch({ professions })} creatable createKind="profession" />
        {value.professions.length === 0 && <p className="text-xs text-muted-foreground">Select at least one category to continue.</p>}
        <ProfessionalSelector label="Skills" options={skills} selected={selectedSkills} onChange={onSkillsChange} recommendedCategoryIds={value.professions.map(category => category.id)} creatable />
      </BentoCard>

      <BentoCard title="Experience" icon={Award}>
        <Select
          value={value.experience}
          onValueChange={(v) => patch({ experience: v ?? "" })}
        >
          <SelectTrigger aria-label="Total experience" className="min-h-11 w-full">
            <SelectValue placeholder="Total experience" />
          </SelectTrigger>
          <SelectContent>
            {EXPERIENCE_RANGES.map((range) => (
              <SelectItem key={range} value={range}>
                {range}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </BentoCard>

      <BentoCard title="About" icon={FileText} span="2">
        <label htmlFor="freelancer-onboarding-about" className="text-xs font-medium text-foreground">About your work</label>
        <Textarea
          id="freelancer-onboarding-about"
          placeholder="Tell clients about your experience and what makes you great to work with."
          rows={3}
          value={value.about}
          onChange={(e) => patch({ about: e.target.value })}
          className="min-h-24"
        />
      </BentoCard>
    </div>
  );
}
