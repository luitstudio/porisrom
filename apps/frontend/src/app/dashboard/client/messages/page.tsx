import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { listConnectionsAction } from "@/app/connections/actions";
import { listConversationsAction } from "@/app/messages/actions";
import { ClientMessagesView } from "@/components/dashboard/client/messages-view";

export default async function ClientMessagesPage() {
  const session = await auth();
  if (!session) redirect("/auth/login");
  const [conversations, connections] = await Promise.all([
    listConversationsAction().catch(() => null),
    listConnectionsAction().catch(() => null),
  ]);
  return <ClientMessagesView conversations={conversations} connections={connections} viewerUserId={session.user.id} />;
}
