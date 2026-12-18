"use client";

import * as React from "react";
import Link from "next/link";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Checkbox } from "@/components/ui/checkbox";
import { SummaryCard } from "@/components/onboarding/summary-card";
import { TERMS_SECTIONS } from "@/lib/onboarding-data";
import type {
  CustomerProfileData,
  FreelancerProfileData,
  OnboardingRole,
  PortfolioData,
  IdentityReviewStatus,
} from "@/lib/onboarding-types";

type TermsStepProps = {
  role: OnboardingRole;
  freelancerProfile: FreelancerProfileData;
  customerProfile: CustomerProfileData;
  portfolio: PortfolioData;
  email: string;
  identityDocumentStatus: IdentityReviewStatus;
  onEditProfile: () => void;
  onEditPortfolio: () => void;
  accepted: boolean;
  onAcceptedChange: (accepted: boolean) => void;
  onValidityChange: (valid: boolean) => void;
};

export function TermsStep({
  role,
  freelancerProfile,
  customerProfile,
  portfolio,
  email,
  identityDocumentStatus,
  onEditProfile,
  onEditPortfolio,
  accepted,
  onAcceptedChange,
  onValidityChange,
}: TermsStepProps) {
  const [termsAccepted, setTermsAccepted] = React.useState(accepted);
  const [privacyAccepted, setPrivacyAccepted] = React.useState(accepted);
  React.useEffect(() => {
    onValidityChange(accepted);
  }, [accepted, onValidityChange]);

  const summaryRows =
    role === "freelancer"
      ? [
          { label: "Name", value: freelancerProfile.name },
          { label: "Phone", value: freelancerProfile.phone },
          { label: "Email", value: email },
          {
            label: "Location",
            value: [freelancerProfile.district, freelancerProfile.state]
              .filter(Boolean)
              .join(", "),
          },
          { label: "Language", value: freelancerProfile.language },
          {
            label: "Professions",
            value: freelancerProfile.professions.map((item) => item.name).join(", "),
          },
          { label: "Experience", value: freelancerProfile.experience },
          { label: "About", value: freelancerProfile.about },
          { label: "Identity review", value: ({ not_submitted: "Not submitted", pending: "Pending review", approved: "Approved", rejected: "Rejected" })[identityDocumentStatus] },
          {
            label: "Portfolio links",
            value: portfolio.links.filter(Boolean).length
              ? `${portfolio.links.filter(Boolean).length} added`
              : "",
          },
          {
            label: "Skills",
            value: portfolio.skills.map((item) => item.name).join(", "),
          },
        ]
      : [
          { label: "Company name", value: customerProfile.companyName },
          { label: "Location", value: customerProfile.state },
          {
            label: "Business category",
            value: customerProfile.categories.map((item) => item.name).join(", "),
          },
        ];

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-4 lg:col-span-2">
        <div className="rounded-2xl bg-card shadow-sm">
          <Accordion className="px-2">
            {TERMS_SECTIONS.map((section) => (
              <AccordionItem key={section.title} value={section.title}>
                <AccordionTrigger className="px-2">
                  {section.title}
                </AccordionTrigger>
                <AccordionContent className="px-2 text-muted-foreground">
                  {section.body}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"><h2 className="text-base font-semibold">Agree to continue</h2>
          <label className="flex items-start gap-3 text-sm"><Checkbox checked={termsAccepted} onCheckedChange={(checked) => { const next = checked === true; setTermsAccepted(next); onAcceptedChange(next && privacyAccepted); }} className="mt-0.5 size-5" /><span>I agree to the <Link className="underline" href="/terms" target="_blank">Terms &amp; Conditions</Link>.</span></label>
          <label className="flex items-start gap-3 text-sm"><Checkbox checked={privacyAccepted} onCheckedChange={(checked) => { const next = checked === true; setPrivacyAccepted(next); onAcceptedChange(next && termsAccepted); }} className="mt-0.5 size-5" /><span>I agree to the Privacy Policy.</span></label>
        </div>
      </div>

      <div className="flex flex-col gap-3"><SummaryCard title="Review your information" rows={summaryRows} /><div className="flex gap-3"><button type="button" className="text-sm font-medium underline" onClick={onEditProfile}>Edit profile</button>{role === "freelancer" && <button type="button" className="text-sm font-medium underline" onClick={onEditPortfolio}>Edit portfolio</button>}</div></div>
    </div>
  );
}
