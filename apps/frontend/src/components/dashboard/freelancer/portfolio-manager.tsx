"use client";

import * as React from "react";
import Link from "next/link";
import { ExternalLink, Image as ImageIcon, Layers, Link as LinkIcon, Trash2, Type } from "lucide-react";

import {
  createPortfolioItemAction,
  deletePortfolioItemAction,
  type PortfolioItem,
} from "@/app/dashboard/freelancer/portfolio/actions";
import styles from "@/app/dashboard/freelancer/portfolio/portfolio.module.css";
import { NotificationBell } from "@/components/notifications/notification-bell";

type Feedback = { kind: "success" | "error"; text: string };

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function PortfolioManager({ initialItems, accessToken, name }: { initialItems: PortfolioItem[]; accessToken: string; name: string }) {
  const [items, setItems] = React.useState(initialItems);
  const [title, setTitle] = React.useState("");
  const [url, setUrl] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<Feedback | null>(null);

  const trimmedTitle = title.trim();
  const trimmedUrl = url.trim();
  const urlIsValid = !trimmedUrl || isHttpUrl(trimmedUrl);

  async function addItem(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || deletingId || !trimmedTitle || !isHttpUrl(trimmedUrl)) return;

    setSaving(true);
    setFeedback(null);
    const result = await createPortfolioItemAction({ title: trimmedTitle, url: trimmedUrl });
    if (result.success) {
      setItems((current) => [result.data, ...current]);
      setTitle("");
      setUrl("");
      setFeedback({ kind: "success", text: "Portfolio item added." });
    } else {
      setFeedback({ kind: "error", text: result.error });
    }
    setSaving(false);
  }

  async function deleteItem(item: PortfolioItem) {
    if (saving || deletingId) return;

    setDeletingId(item.id);
    setFeedback(null);
    const result = await deletePortfolioItemAction(item.id);
    if (result.success) {
      setItems((current) => current.filter(({ id }) => id !== item.id));
      setFeedback({ kind: "success", text: `“${item.title}” deleted.` });
    } else {
      setFeedback({ kind: "error", text: result.error });
    }
    setDeletingId(null);
  }

  return (
    <main className={styles.page}>
      <div className={styles.header}><div><h1>Portfolio</h1><p>Share links to your strongest work and case studies.</p></div><div className={styles.controls}><NotificationBell accessToken={accessToken} messagesHref="/dashboard/freelancer/messages" /><Link href="/dashboard/freelancer/settings" aria-label="Profile settings" className={styles.account}>{name.trim().charAt(0).toUpperCase() || "U"}</Link></div></div>
      <form className={styles.addPanel} onSubmit={addItem}>
        <div className={styles.panelHeading}><span className={styles.purpleIcon}><ImageIcon size={26} /></span><div><h2>Add portfolio item</h2><p>Showcase your best work with a project title and link.</p></div></div>
        <svg className={styles.addArt} viewBox="0 0 180 115" fill="none" aria-hidden="true"><defs><linearGradient id="portfolioImages" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#e4dbff"/><stop offset="1" stopColor="#ad92fa"/></linearGradient></defs><rect x="28" y="28" width="95" height="70" rx="10" transform="rotate(-12 28 28)" fill="#e3d9ff"/><rect x="56" y="9" width="102" height="78" rx="11" transform="rotate(9 56 9)" fill="#f9f6ff"/><rect x="62" y="17" width="90" height="65" rx="8" transform="rotate(9 62 17)" fill="url(#portfolioImages)"/><path d="m72 70 24-24 15 19 11-8 15 20z" fill="#9474ee"/><circle cx="126" cy="37" r="8" fill="#fff"/><path d="m158 8 2-8m7 14 7-6m-2 16 8-3" stroke="#8c67ee" strokeWidth="4" strokeLinecap="round"/></svg>
        <div className={styles.formRow}><label className={styles.inputWrap}><span className="sr-only">Project title</span><Type size={20} aria-hidden="true"/><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Project title" required /></label><label className={styles.inputWrap}><span className="sr-only">Project URL</span><LinkIcon size={20} aria-hidden="true"/><input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/project" aria-invalid={!urlIsValid} aria-describedby={!urlIsValid ? "portfolio-url-error" : undefined} required /></label><button className={styles.addButton} type="submit" disabled={saving || deletingId !== null || !trimmedTitle || !isHttpUrl(trimmedUrl)}><LinkIcon size={18}/>{saving ? "Adding..." : "Add link"}</button></div>
        {!urlIsValid && <p id="portfolio-url-error" className={styles.error}>Enter a valid HTTP or HTTPS URL.</p>}
      </form>
      {feedback && <p role="status" className={feedback.kind === "success" ? styles.success : styles.error}>{feedback.text}</p>}
      <section className={styles.workPanel}><div className={styles.panelHeading}><span className={styles.blueIcon}><Layers size={26} /></span><div><h2>Your work</h2><p>Manage your portfolio items.</p></div></div>
        {items.length === 0 ? <div className={styles.empty}><svg className={styles.folder} viewBox="0 0 180 150" fill="none" aria-hidden="true"><defs><linearGradient id="portfolioFolder" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#d9ccff"/><stop offset="1" stopColor="#a78ff5"/></linearGradient></defs><rect x="31" y="48" width="105" height="70" rx="12" transform="rotate(-8 31 48)" fill="#a996f3"/><rect x="75" y="14" width="75" height="72" rx="10" transform="rotate(9 75 14)" fill="#eeeaff"/><path d="m78 74 22-25 15 17 10-7 18 20z" fill="#8dc8f5"/><circle cx="126" cy="38" r="8" fill="#ffcc2a"/><path d="M43 90a11 11 0 0 1 11-9h107l-12 42a11 11 0 0 1-11 8H37z" fill="url(#portfolioFolder)"/><path d="m151 13 4-10m5 18 8-7m-4 18 10-2" stroke="#a77df4" strokeWidth="4" strokeLinecap="round"/></svg><h3>No portfolio items yet</h3><p>Add your first project link above to get started.</p><svg className={styles.wave} viewBox="0 0 800 120" preserveAspectRatio="none" aria-hidden="true"><path d="M0 75C140-10 210 20 350 65S610 90 720 30 800 30 800 30V120H0Z" fill="#f1ebfc"/></svg></div> : <div className={styles.itemGrid}>{items.map((item) => <article key={item.id} className={styles.item}><div className={styles.itemHeading}><h3>{item.title}</h3><button type="button" className={styles.deleteButton} aria-label={`Delete ${item.title}`} disabled={saving || deletingId !== null} onClick={() => void deleteItem(item)}><Trash2 size={18}/></button></div><a href={item.url} target="_blank" rel="noreferrer"><span>{item.url}</span><ExternalLink size={15}/></a>{deletingId === item.id && <p>Deleting...</p>}</article>)}</div>}
      </section>
    </main>
  );
}
