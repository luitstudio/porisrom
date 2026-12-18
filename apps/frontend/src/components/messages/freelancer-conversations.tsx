"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Search } from "lucide-react";
import type { ConversationSummary } from "@/app/messages/actions";
import { ConversationsList } from "@/components/messages/conversations-list";
import styles from "@/app/dashboard/freelancer/messages/messages.module.css";

export function FreelancerConversations({ conversations, viewerUserId }: { conversations: ConversationSummary[]; viewerUserId: string }) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const filtered = conversations.filter((conversation) => {
    const other = conversation.connection.requester.id === viewerUserId ? conversation.connection.receiver : conversation.connection.requester;
    return `${other.name} ${conversation.messages[0]?.body ?? ""}`.toLowerCase().includes(search);
  });
  return <section className={styles.conversations} aria-label="Conversations">
    <div className={styles.panelHeader}><div><h2>Conversations</h2><p>Your latest client discussions.</p></div><label className={styles.search}><Search size={19} aria-hidden="true"/><span className="sr-only">Search conversations</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations" /></label></div>
    {conversations.length === 0 ? <div className={styles.empty}><svg viewBox="0 0 220 170" className={styles.illustration} aria-hidden="true"><defs><linearGradient id="bubble" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#d5c4ff"/><stop offset="1" stopColor="#9777ef"/></linearGradient></defs><path d="M24 87a20 20 0 0 1 20-20h55a20 20 0 0 1 20 20v34a20 20 0 0 1-20 20H61l-18 13v-13a20 20 0 0 1-19-20z" fill="#eee8fc"/><path d="M65 40a23 23 0 0 1 23-23h73a23 23 0 0 1 23 23v39a23 23 0 0 1-23 23h-6v15l-20-15H88a23 23 0 0 1-23-23z" fill="url(#bubble)"/><circle cx="98" cy="59" r="7" fill="white"/><circle cx="124" cy="59" r="7" fill="white"/><circle cx="150" cy="59" r="7" fill="white"/><path d="M47 116h21" stroke="#b49cf6" strokeWidth="5" strokeLinecap="round"/><path d="m191 10 3-13m9 24 10-9m-7 23 13-2" stroke="#b79af7" strokeWidth="6" strokeLinecap="round"/></svg><h3>No conversations yet</h3><p>Connect with a client or company to start chatting.</p><Link className={styles.primaryAction} href="/companies">Find clients <ArrowRight size={18}/></Link><svg className={styles.wave} viewBox="0 0 800 120" preserveAspectRatio="none" aria-hidden="true"><path d="M0 42C180-32 245 31 384 75S630 106 800 35V120H0Z" fill="#f4effc"/></svg></div> : filtered.length ? <div className={styles.list}><ConversationsList conversations={filtered} viewerUserId={viewerUserId} basePath="/dashboard/freelancer/messages" freelancerPresentation /></div> : <p className={styles.noResults}>No conversations match your search.</p>}
  </section>;
}
