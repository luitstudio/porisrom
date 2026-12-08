export type OnboardingRole = "freelancer" | "client";

export type Step = {
  id: string;
  label: string;
};

export type TaxonomyItem = {
  id: string;
  name: string;
  categoryId?: string | null;
  professionGroup?: string | null;
};

export type FreelancerProfileData = {
  name: string;
  phone: string;
  profilePhotoUrl: string | null;
  profilePhotoFile: File | null;
  address: string;
  state: string;
  district: string;
  language: string;
  aadhaarFiles: File[];
  professions: TaxonomyItem[];
  experience: string;
  about: string;
};

export type CustomerProfileData = {
  companyName: string;
  phone: string;
  logoFile: File | null;
  address: string;
  state: string;
  certificateFiles: File[];
  aadhaarFiles: File[];
  categories: TaxonomyItem[];
  about: string;
};

export type PortfolioData = {
  links: string[];
  skills: TaxonomyItem[];
};

export const EMPTY_FREELANCER_PROFILE: FreelancerProfileData = {
  name: "",
  phone: "",
  profilePhotoUrl: null,
  profilePhotoFile: null,
  address: "",
  state: "Assam",
  district: "",
  language: "",
  aadhaarFiles: [],
  professions: [],
  experience: "",
  about: "",
};

export const EMPTY_CUSTOMER_PROFILE: CustomerProfileData = {
  companyName: "",
  phone: "",
  logoFile: null,
  address: "",
  state: "Assam",
  certificateFiles: [],
  aadhaarFiles: [],
  categories: [],
  about: "",
};

export const EMPTY_PORTFOLIO: PortfolioData = {
  links: [""],
  skills: [],
};

// Saved fields only: browser File objects and private document URLs are never persisted here.
export type IdentityReviewStatus = "not_submitted" | "pending" | "approved" | "rejected";
export type OnboardingDraft = {
  documents?: { type: string; uploadStatus: string }[];
  clientType?: "company" | "individual" | null;
  businessCategory?: string | null;
  hiringPurpose?: string | null;
  contactPerson?: string | null;
  websiteUrl?: string | null;
  user?: { name: string; phone?: string | null };
  profilePhotoUrl?: string | null;
  bio?: string | null; about?: string | null; companyName?: string;
  address?: string | null; state?: string | null; district?: string | null;
  languages?: string[]; experienceLevel?: string | null;
  categories?: { category: TaxonomyItem }[]; skills?: { skill: TaxonomyItem }[];
  customSkills?: { id: string; name: string }[];
  customProfessions?: { id: string; name: string }[];
  portfolioItems?: { id: string; type: string; url: string }[];
  identityDocumentReview?: { status: IdentityReviewStatus };
};
