import "reflect-metadata";
import { PrismaService } from "../prisma/prisma.service";
import { StorageMutationCoordinator } from "../storage-maintenance/storage-mutation-coordinator.service";
import { authorizeDailyBackup, parseDailyArguments } from "../storage-maintenance/authorize-daily-backup";

async function main() {
  // Validate before opening any connection. This entry point never boots Nest or the scheduler.
  const args = process.argv.slice(2);
  parseDailyArguments(args);
  const prisma = new PrismaService();
  try {
    await prisma.db.$connect();
    const result = await authorizeDailyBackup(new StorageMutationCoordinator(prisma), args);
    console.log(JSON.stringify(result));
    if (result.status !== "authorized") process.exitCode = result.status === "draining" ? 2 : 3;
  } finally {
    await prisma.db.$disconnect();
  }
}

main().catch(() => { console.error("Daily backup authorization failed; preserve existing state and inspect audited records."); process.exitCode = 1; });
