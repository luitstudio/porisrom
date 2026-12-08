import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { listConnectionsAction } from "@/app/connections/actions";
import { listConversationsAction } from "@/app/messages/actions";
import { PendingConnectionsPanel } from "@/components/connections/pending-connections-panel";
import { FreelancerConversations } from "@/components/messages/freelancer-conversations";
import { NotificationBell } from "@/components/notifications/notification-bell";
import Link from "next/link";
import styles from "./messages.module.css";

export default async function FreelancerMessagesPage() {
  const session = await auth();
  if (!session) redirect("/auth/login");

  const [conversations, connections] = await Promise.all([
    listConversationsAction(),
    listConnectionsAction().catch(() => null),
  ]);

  return (
    <main className={styles.page}>
      <header className={styles.header}><div><h1>Messages</h1><p>Connection requests and conversations with your clients.</p></div><div className={styles.controls}>{session.accessToken && <NotificationBell accessToken={session.accessToken} messagesHref="/dashboard/freelancer/messages" />}<Link href="/dashboard/freelancer/settings" aria-label="Profile settings" className={styles.account}>{session.user.name?.trim().charAt(0).toUpperCase() || "U"}</Link></div></header>
      <div className={styles.layout}>
        <FreelancerConversations conversations={conversations} viewerUserId={session.user.id} />
        <aside className={styles.requests}><PendingConnectionsPanel initialConnections={connections ?? []} viewerUserId={session.user.id} messagesBasePath="/dashboard/freelancer/messages" currentPath="/dashboard/freelancer/messages" loadFailed={connections === null} /></aside>
      </div>
    </main>
  );
}
