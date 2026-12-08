"use client";

import * as React from "react";
import { FileCheck2, FileText, LoaderCircle, ShieldCheck, UploadCloud, X } from "lucide-react";
import { uploadCompanyDocumentsAction } from "@/app/onboarding/actions";

type UploadState = "idle" | "uploading" | "uploaded" | "error";

export function ClientDocumentCard({ kind, individual, existing, onStateChange }: {
  kind: "aadhaar" | "certificate";
  individual: boolean;
  existing: boolean;
  onStateChange: (state: UploadState) => void;
}) {
  const input = React.useRef<HTMLInputElement>(null);
  const [files, setFiles] = React.useState<File[]>([]);
  const [state, setState] = React.useState<UploadState>(existing ? "uploaded" : "idle");
  const [confirmed, setConfirmed] = React.useState(existing);
  const [error, setError] = React.useState("");
  const identity = kind === "aadhaar";
  const label = identity ? "Aadhaar card" : "Company certificate";
  const heading = identity ? (individual ? "Identity verification" : "Contact person identity verification") : "Business document";
  const Icon = identity ? ShieldCheck : FileText;

  function updateState(next: UploadState) { setState(next); onStateChange(next); }
  async function upload(selected: File[]) {
    setFiles(selected);
    if (!selected.length) { setError(""); updateState("idle"); return; }
    if (selected.length > (identity ? 4 : 1)) { setError(identity ? "Select up to four Aadhaar PDFs." : "Select one company certificate PDF."); updateState("error"); return; }
    for (const file of selected) {
      if (file.size > 1024 * 1024) { setError("Each PDF must be 1 MB or smaller."); updateState("error"); return; }
      const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
      if (file.type !== "application/pdf" || String.fromCharCode(...header) !== "%PDF-") { setError("Choose a valid PDF file."); updateState("error"); return; }
    }
    setError(""); updateState("uploading");
    const form = new FormData();
    for (const file of selected) form.append(kind, file);
    try {
      const result = await uploadCompanyDocumentsAction(form);
      if ("error" in result) { setError(result.error); updateState("error"); return; }
      const documentType = identity ? "aadhaar" : "company_certificate";
      if (!result.documents.some(document => document.type === documentType && document.uploadStatus === "uploaded")) {
        setError("The upload could not be confirmed. Please try again."); updateState("error"); return;
      }
      setConfirmed(true); updateState("uploaded");
    } catch { setError("Upload failed. Please try again."); updateState("error"); }
  }

  return <section className="min-w-0 rounded-2xl border border-[#e5ddfa] bg-white p-5 sm:p-6" aria-label={heading}>
    <div className="flex items-start gap-3"><span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#f0eaff] text-[#6535ed]"><Icon className="size-5" aria-hidden="true" /></span><div><h2 className="text-base font-semibold text-foreground">{heading}</h2><p className="mt-1 text-sm text-muted-foreground">{identity ? (individual ? "Verify your identity to build trust on Porisrom." : "Upload the masked Aadhaar card of the authorized contact person.") : "Upload your company certificate for the existing business document review."}</p></div></div>
    <div className="mt-5"><p className="text-sm font-semibold">{label}</p>{identity && individual && <p className="mt-1 text-sm text-muted-foreground">Upload a clear copy of your masked Aadhaar card for identity verification.</p>}<p className="mt-1 text-xs text-muted-foreground">PDF only, up to 1 MB per file{identity ? "; up to four files" : ""}.</p></div>
    <input ref={input} type="file" accept=".pdf,application/pdf" multiple={identity} className="sr-only" aria-label={`Choose ${label}`} disabled={state === "uploading"} onChange={event => { const selected = Array.from(event.target.files ?? []); event.target.value = ""; if (selected.length) void upload(selected); }} />
    <button type="button" disabled={state === "uploading"} onClick={() => input.current?.click()} className="mt-4 inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-[#dcd1fb] bg-[#f7f4ff] px-4 py-2 text-left text-sm font-semibold text-[#5d2cde] hover:bg-[#eee8ff] disabled:opacity-60"><UploadCloud className="size-4 shrink-0" />{state === "uploaded" ? `Replace ${label}` : `Upload ${label}`}</button>
    {files.length > 0 && <ul className="mt-3 space-y-1">{files.map((file, index) => <li key={`${file.name}-${index}`} className="flex min-w-0 items-center gap-2 text-sm text-foreground"><FileText className="size-4 shrink-0 text-[#6535ed]" /><span className="min-w-0 break-all">{file.name}</span></li>)}</ul>}
    {state === "uploading" && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Uploading securely…</p>}
    {state === "uploaded" && <p role="status" className="mt-3 flex items-center gap-2 text-sm text-green-700"><FileCheck2 className="size-4" />{files.length ? "Upload confirmed." : "Document previously uploaded."}</p>}
    {state === "error" && <div className="mt-3 text-sm text-destructive"><p role="alert">{error}</p><div className="mt-2 flex flex-wrap gap-3"><button type="button" className="min-h-11 font-semibold underline" onClick={() => void upload(files)}>Retry upload</button><button type="button" className="inline-flex min-h-11 items-center gap-1 font-semibold underline" onClick={() => { setFiles([]); setError(""); updateState(confirmed ? "uploaded" : "idle"); }}><X className="size-4" />Remove selection</button></div></div>}
    <p className="mt-4 text-xs leading-5 text-muted-foreground">Documents are private and accessible only to you and authorized reviewers. Replacing a document replaces the previously uploaded files of the same type.</p>
  </section>;
}
