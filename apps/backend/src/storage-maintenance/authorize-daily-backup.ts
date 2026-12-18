import type { StorageMutationCoordinator } from "./storage-mutation-coordinator.service";

const PRINCIPAL = "backup-scheduler";
const REASON = "operator commissioned daily backup occurrence";

export function parseDailyArguments(args: string[]) {
  if (args.length !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(args[0]) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(args[1])) {
    throw new Error("Usage: authorize-daily-backup YYYY-MM-DD COORDINATOR_PRINCIPAL_ID");
  }
  const scheduledFor = new Date(`${args[0]}T02:15:00.000Z`);
  if (!Number.isFinite(scheduledFor.getTime()) || scheduledFor.toISOString().slice(0, 10) !== args[0]) throw new Error("Invalid UTC date");
  return { scheduledFor, coordinatorPrincipalId: args[1] };
}

export async function authorizeDailyBackup(maintenance: Pick<StorageMutationCoordinator, "createSystemBackupCaptureRequest" | "assignSystemBackupCaptureCoordinator" | "advanceSystemBackupCaptureRequest">, args: string[]) {
  const { scheduledFor, coordinatorPrincipalId } = parseDailyArguments(args);
  const created = await maintenance.createSystemBackupCaptureRequest(PRINCIPAL, { scheduleKey: "daily", scheduledFor, backupClass: "daily" }, REASON);
  await maintenance.assignSystemBackupCaptureCoordinator(PRINCIPAL, created.request.id, coordinatorPrincipalId, REASON);
  const result = await maintenance.advanceSystemBackupCaptureRequest(PRINCIPAL, created.request.id, REASON);
  if (result.maintenanceMode === "draining") return { status: "draining", requestId: created.request.id } as const;
  if (result.maintenanceMode === "recovery_required") return { status: "recovery_required", requestId: created.request.id } as const;
  if (result.request?.status !== "ready" || !result.job?.id || result.job.backupClass !== "daily" || !Number.isInteger(result.generation)) throw new Error("Unexpected authorization result");
  return { status: "authorized", requestId: created.request.id, jobId: result.job.id, generation: result.generation, idempotent: result.idempotent === true } as const;
}
