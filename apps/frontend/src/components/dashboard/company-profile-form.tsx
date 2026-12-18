"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, FileText, Image, MapPin, Tag } from "lucide-react";
import { updateCompanyProfileAction, uploadCompanyLogoAction, type UpdateCompanyProfileInput } from "@/app/dashboard/client/settings/actions";
import type { CompanyOwnerProfile } from "@/app/dashboard/client/settings/page";
import { CompanyDocumentUploadForm } from "./company-document-upload-form";
import { GoogleLinkSettingsCard } from "@/components/auth/google-link-settings-card";
import { AvatarSelector } from "@/components/onboarding/avatar-uploader";
import { MultiSelectTags } from "@/components/onboarding/multi-select-tags";
import { ProfessionalSelector } from "@/components/onboarding/professional-selector";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { STATES } from "@/lib/onboarding-data";
import { ASSAM_DISTRICTS } from "@/lib/assam-districts";
import type { TaxonomyItem } from "@/lib/onboarding-types";
import { COMPANY_BUSINESS_CATEGORIES, INDIVIDUAL_HIRING_PURPOSES } from "../../../../../packages/shared-types/src/client-profile-catalog";
import styles from "@/app/dashboard/client/settings/client-settings.module.css";

type Props = { profile: CompanyOwnerProfile; categories: TaxonomyItem[]; email: string; googleLinkResult?: string };
type FieldErrors = Partial<Record<"name" | "phone" | "website" | "about", string>>;
const phoneValid = (value: string) => { const compact = value.trim().replace(/[\s().-]/g, ""); return /^[+\d\s().-]+$/.test(value.trim()) && (/^\d{10}$/.test(compact) || /^\+[1-9]\d{7,14}$/.test(compact)); };
function choices(items: readonly string[]) { return items.map(value => ({ id: value, name: value })); }

export function CompanyProfileForm({ profile, categories, email, googleLinkResult }: Props) {
  const router = useRouter();
  const [form, setForm] = React.useState<UpdateCompanyProfileInput>({ companyName: profile.companyName, ...(profile.clientType ? { name: profile.user?.name ?? profile.companyName, phone: profile.user?.phone ?? "", contactPerson: profile.contactPerson ?? "", websiteUrl: profile.websiteUrl ?? "", district: profile.district ?? "", businessCategory: profile.businessCategory ?? "", hiringPurpose: profile.hiringPurpose ?? "" } : {}), logoUrl: profile.logoUrl ?? "", about: profile.about ?? "", address: profile.address ?? "", state: profile.state ?? "", categoryIds: profile.categories.map(({ category }) => category.id) });
  const [message, setMessage] = React.useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [errors, setErrors] = React.useState<FieldErrors>({});
  const [logoFile, setLogoFile] = React.useState<File | null>(null);
  const [savedLogoUrl, setSavedLogoUrl] = React.useState(profile.logoUrl);
  const [pending, startTransition] = React.useTransition();
  const individual = profile.clientType === "individual";
  const typed = Boolean(profile.clientType);
  const options = profile.clientType === "company" ? COMPANY_BUSINESS_CATEGORIES : INDIVIDUAL_HIRING_PURPOSES;
  const categoryValue = profile.clientType === "company" ? form.businessCategory : form.hiringPurpose;
  const selectedCategory = options.filter(item => item.id === categoryValue);
  const stateOptions = Array.from(new Set([...STATES, ...(form.state ? [form.state] : [])]));
  const status = profile.verificationStatus;
  function patch(next: Partial<UpdateCompanyProfileInput>) { setForm(current => ({ ...current, ...next })); setMessage(null); setErrors({}); }
  function save() {
    if (pending) return;
    const next: FieldErrors = {};
    if (!form.companyName.trim()) next.name = individual ? "Enter your full name." : "Enter your company name.";
    if (form.phone?.trim() && !phoneValid(form.phone)) next.phone = "Enter a valid phone number.";
    if ((form.about?.length ?? 0) > 2000) next.about = "Use no more than 2,000 characters.";
    if (form.websiteUrl?.trim()) { try { if (!["http:", "https:"].includes(new URL(form.websiteUrl).protocol)) throw new Error(); } catch { next.website = "Enter a valid HTTP or HTTPS URL."; } }
    setErrors(next); if (Object.keys(next).length) { setMessage({ kind: "error", text: "Please check the highlighted fields." }); return; }
    setMessage(null);
    startTransition(async () => {
      let profileSaved = false;
      try {
        const result = await updateCompanyProfileAction(form);
        if (!result.success) { setMessage({ kind: "error", text: result.error }); return; }
        profileSaved = true;
        if (logoFile) {
          const logoForm = new FormData(); logoForm.set("photo", logoFile);
          const logoResult = await uploadCompanyLogoAction(logoForm);
          if (!logoResult.success) { setMessage({ kind: "error", text: `Profile changes saved, but the photo upload failed: ${logoResult.error}` }); return; }
          setSavedLogoUrl(logoResult.logoUrl); setForm(current => ({ ...current, logoUrl: logoResult.logoUrl })); setLogoFile(null);
        }
        setMessage({ kind: "success", text: "Your profile has been updated." }); router.refresh();
      } catch {
        setMessage({ kind: "error", text: profileSaved ? "Profile changes saved, but the photo upload could not be completed. Please try again." : "We couldn't save your profile. Please try again." });
      }
    });
  }
  return <div className={styles.page}>
    <header className={styles.header}><div className={styles.headerInfo}><p>CLIENT WORKSPACE</p><h1>{individual ? "Individual profile settings" : typed ? "Company profile settings" : "Client profile settings"}</h1><span className={`${styles.status} ${status === "approved" ? styles.approved : status === "rejected" ? styles.rejected : styles.pending}`}>{status === "pending" ? "Under review" : status === "approved" ? "Approved" : status === "rejected" ? "Rejected" : status}</span><div>Update the information freelancers see on your profile.</div>{status === "rejected" && <p className={styles.guidance}>Please review your profile and contact the team for more information.</p>}</div><div className={styles.headerGoogle}><GoogleLinkSettingsCard result={googleLinkResult} /></div></header>
    <div className={styles.grid}><div className={styles.column}>
      <SettingsCard title={individual ? "Personal information" : typed ? "Company information" : "Profile information"} icon={Building2}>
        <label className={styles.field}><span>{individual ? "Full name" : "Company / Business name"} <span aria-hidden="true">*</span></span><Input placeholder={individual ? "Full name" : "Company name"} value={form.companyName} onChange={event => patch({ companyName: event.target.value, ...(individual ? { name: event.target.value } : {}) })} aria-invalid={Boolean(errors.name)} required/>{errors.name && <small role="alert">{errors.name}</small>}</label>
        <div className={styles.pair}><label className={styles.field}>Email<Input value={email} readOnly aria-label="Email"/></label>{typed && <label className={styles.field}>Phone number<Input type="tel" value={form.phone ?? ""} onChange={event => patch({ phone: event.target.value })} aria-label="Phone number" aria-invalid={Boolean(errors.phone)}/>{errors.phone && <small role="alert">{errors.phone}</small>}</label>}</div>
        {profile.clientType === "company" && <><label className={styles.field}>Contact person<Input value={form.contactPerson ?? ""} onChange={event => patch({ contactPerson: event.target.value })}/></label><label className={styles.field}>Website or social link<Input type="url" value={form.websiteUrl ?? ""} onChange={event => patch({ websiteUrl: event.target.value })} aria-invalid={Boolean(errors.website)}/>{errors.website && <small role="alert">{errors.website}</small>}</label></>}
        <label className={styles.field}>{individual ? "About your project" : "About your company"}<Textarea placeholder={individual ? "Tell freelancers about your project and who you hope to hire." : "What does your business do, and who are you hoping to hire?"} rows={5} maxLength={2000} value={form.about} onChange={event => patch({ about: event.target.value })} aria-invalid={Boolean(errors.about)}/><span className={styles.counter}>{form.about.length} / 2,000</span>{errors.about && <small role="alert">{errors.about}</small>}</label>
      </SettingsCard>
      <SettingsCard title="Address" icon={MapPin}><label className={styles.field}>City / Location<Input placeholder="Street, city" value={form.address} onChange={event => patch({ address: event.target.value })}/></label><div className={styles.pair}><ProfessionalSelector label="State" options={choices(stateOptions)} selected={form.state ? [{ id: form.state, name: form.state }] : []} onChange={items => { const value = items.at(-1)?.id ?? ""; patch({ state: value, ...(typed && value !== form.state ? { district: "" } : {}) }); }}/>{typed && (form.state === "Assam" ? <ProfessionalSelector label="District" options={choices(ASSAM_DISTRICTS)} selected={form.district ? [{ id: form.district, name: form.district }] : []} onChange={items => patch({ district: items.at(-1)?.id ?? "" })}/> : <label className={styles.field}>District<Input value={form.district ?? ""} onChange={event => patch({ district: event.target.value })}/></label>)}</div></SettingsCard>
    </div><div className={styles.column}>
      <SettingsCard title={individual ? "Hiring purpose" : "Business category"} icon={Tag}>{typed ? <ProfessionalSelector label={individual ? "Hiring purpose" : "Business category"} options={options.map(item => ({ id: item.id, name: item.name }))} selected={selectedCategory.map(item => ({ id: item.id, name: item.name }))} onChange={items => patch(individual ? { hiringPurpose: items.at(-1)?.id ?? "" } : { businessCategory: items.at(-1)?.id ?? "" })}/> : <MultiSelectTags options={categories.map(item => item.id)} selected={form.categoryIds} onChange={categoryIds => patch({ categoryIds })} optionLabels={Object.fromEntries(categories.map(item => [item.id, item.name]))} placeholder="Select categories"/>}</SettingsCard>
      <SettingsCard title={individual ? "Profile photo" : "Business photo"} icon={Image}><div className={styles.photo}><AvatarSelector placeholderIcon="image" label={individual ? "Profile photo" : "Logo or profile photo"} value={logoFile} previewUrl={savedLogoUrl} onPhotoChange={file => { setLogoFile(file); setMessage(null); }}/></div><label className={styles.field}>Photo URL<Input type="url" placeholder="https://example.com/logo.png" value={form.logoUrl} onChange={event => { patch({ logoUrl: event.target.value }); setSavedLogoUrl(event.target.value || null); }}/></label></SettingsCard>
    </div></div>
    <SettingsCard title="Submitted documents" icon={FileText}>{profile.documents.length ? <ul className={styles.documents}>{profile.documents.map(document => <li key={document.id}><strong>{document.type === "company_certificate" ? "Company certificate" : "Aadhaar"}</strong><span>{document.uploadStatus}</span></li>)}</ul> : <p className={styles.muted}>No documents submitted.</p>}<div className={styles.documentForm}><CompanyDocumentUploadForm individual={individual}/></div></SettingsCard>
    <div className={styles.footer}>{message && <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? styles.error : styles.success}>{message.text}</p>}<button type="button" onClick={save} disabled={pending} className={styles.save}>{pending ? "Saving..." : "Save changes"}<ArrowRight size={18}/></button></div>
  </div>;
}
function SettingsCard({ title, icon: Icon, children }: { title: string; icon: typeof Building2; children: React.ReactNode }) { return <section className={styles.card}><div className={styles.cardTitle}><span><Icon size={22}/></span><h2>{title}</h2></div><div className={styles.cardBody}>{children}</div></section>; }
