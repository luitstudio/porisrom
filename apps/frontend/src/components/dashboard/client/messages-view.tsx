"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageSquare, Search, UsersRound, ArrowUpRight, Check, X } from "lucide-react";
import { acceptConnectionAction, declineConnectionAction, type ConnectionRecord } from "@/app/connections/actions";
import type { ConversationSummary } from "@/app/messages/actions";
import styles from "@/app/dashboard/client/messages/messages.module.css";

export function ClientMessagesView({ conversations, connections: initialConnections, viewerUserId }: { conversations: ConversationSummary[] | null; connections: ConnectionRecord[] | null; viewerUserId: string }) {
  const [query, setQuery] = React.useState("");
  const [connections, setConnections] = React.useState(initialConnections);
  const [pendingId, setPendingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [accepted, setAccepted] = React.useState<ConnectionRecord | null>(null);
  const router = useRouter();
  const matches = conversations?.filter(conversation => {
    const other = conversation.connection.requester.id === viewerUserId ? conversation.connection.receiver : conversation.connection.requester;
    return `${other.name} ${conversation.messages[0]?.body ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  }) ?? [];
  const incoming = connections?.filter(item => item.status === "pending" && item.receiverId === viewerUserId) ?? [];
  const outgoing = connections?.filter(item => item.status === "pending" && item.requesterId === viewerUserId) ?? [];
  async function respond(connection: ConnectionRecord, action: "accept" | "decline") {
    if (pendingId) return;
    setPendingId(connection.id); setError(null);
    try {
      const result = action === "accept" ? await acceptConnectionAction(connection.id, "/dashboard/client/messages") : await declineConnectionAction(connection.id, "/dashboard/client/messages");
      if (result.error || (action === "accept" && !result.connection) || (action === "decline" && !result.success)) { setError(result.error ?? "We couldn't update this request."); return; }
      setConnections(current => current?.filter(item => item.id !== connection.id) ?? null);
      setAccepted(result.connection ?? null);
      router.refresh();
    } catch { setError("We couldn't update this request. Please try again."); }
    finally { setPendingId(null); }
  }
  return <main className={styles.page}>
    <header className={styles.pageHeader}><div><p>CLIENT WORKSPACE</p><h1>Messages</h1><span>Connection requests and conversations with your freelancers.</span></div><div className={styles.headerWave} aria-hidden="true" /></header>
    <div className={styles.grid}>
      <section className={`${styles.card} ${styles.conversationPanel}`} aria-label="Conversations"><h2>Conversations</h2><p className={styles.subtitle}>Your latest freelancer discussions.</p><label className={styles.search}><Search size={20} aria-hidden="true" /><span className="sr-only">Search conversations</span><input placeholder="Search conversations..." value={query} onChange={event => setQuery(event.target.value)} /></label>
        {conversations === null ? <div className={styles.listEmpty}><p>Conversations could not be loaded. Please refresh and try again.</p></div> : conversations.length === 0 ? <div className={styles.listEmpty}><span className={styles.largeIcon}><MessageSquare /></span><h3>No conversations yet</h3><p>Connect with a freelancer to start chatting.</p><Link className={styles.primaryButton} href="/freelancers"><Search size={18}/> Find freelancers</Link></div> : matches.length === 0 ? <div className={styles.listEmpty}><h3>No matching conversations</h3><p>Try another search.</p></div> : <ul className={styles.conversationList}>{matches.map(conversation => { const other = conversation.connection.requester.id === viewerUserId ? conversation.connection.receiver : conversation.connection.requester; const last = conversation.messages[0]; const timestamp = last?.createdAt ?? conversation.createdAt; return <li key={conversation.id}><Link href={`/dashboard/client/messages/${conversation.id}`}><span className={styles.personAvatar}>{other.name.trim().charAt(0).toUpperCase()}</span><span className={styles.conversationText}><strong>{other.name}</strong><small>{last?.body ?? "No messages yet"}</small></span><time dateTime={timestamp}>{new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(timestamp))}</time></Link></li>; })}</ul>}
      </section>
      <section className={`${styles.card} ${styles.centerPanel}`} aria-label="Conversation workspace"><div className={styles.illustration} aria-hidden="true"><span className={styles.bubbleBack}/><span className={styles.bubbleFront}><i/><i/><i/></span><span className={styles.spark}>✦</span></div><h2>Select a conversation</h2><p>Choose a conversation from the list to view<br className={styles.desktopBreak}/> messages and continue your discussion.</p></section>
      <aside className={`${styles.card} ${styles.requests}`} aria-label="Connection requests"><div className={styles.requestHeading}><span className={styles.iconBox}><UsersRound /></span><h2>Connection requests</h2></div>{connections === null ? <p className={styles.error}>We couldn&apos;t load connection requests. Please refresh and try again.</p> : <>{accepted?.conversation && <div className={styles.accepted}>Connection accepted. <Link href={`/dashboard/client/messages/${accepted.conversation.id}`}>Open conversation <ArrowUpRight size={15}/></Link></div>}<div className={styles.requestSection}><div className={styles.groupTitle}><h3>Incoming</h3><span>{incoming.length}</span></div>{incoming.length ? <ul className={styles.requestList}>{incoming.map(item => <li key={item.id}><div><strong>{item.requester.name}</strong><small>Freelancer</small></div><div className={styles.buttons}><button disabled={pendingId !== null} onClick={() => void respond(item, "accept")}><Check size={15}/>{pendingId === item.id ? "Saving..." : "Accept"}</button><button disabled={pendingId !== null} onClick={() => void respond(item, "decline")}><X size={15}/>Decline</button></div></li>)}</ul> : <p>No incoming requests.</p>}</div><div className={styles.requestSection}><div className={styles.groupTitle}><h3>Outgoing</h3><span>{outgoing.length}</span></div>{outgoing.length ? <ul className={styles.requestList}>{outgoing.map(item => <li key={item.id}><div><strong>{item.receiver.name}</strong><small>Freelancer</small></div><span className={styles.pending}>Pending</span></li>)}</ul> : <p>No outgoing requests.</p>}</div></>}{error && <p role="alert" className={styles.error}>{error}</p>}</aside>
    </div>
  </main>;
}
