import { describe, expect, it, vi } from "vitest";
import { authorizeDailyBackup, parseDailyArguments } from "../src/storage-maintenance/authorize-daily-backup";

function harness() {
  const request = { id: "request-1" };
  const maintenance = {
    createSystemBackupCaptureRequest: vi.fn().mockResolvedValue({ request }),
    assignSystemBackupCaptureCoordinator: vi.fn().mockResolvedValue(request),
    advanceSystemBackupCaptureRequest: vi.fn().mockResolvedValue({ request: { status: "ready" }, job: { id: "job-1", backupClass: "daily" }, generation: 4, idempotent: false }),
  };
  return maintenance;
}

describe("one-shot daily authorization", () => {
  it("uses one fixed UTC daily occurrence and the existing audited methods", async () => {
    const m = harness();
    expect(await authorizeDailyBackup(m as never, ["2026-12-02", "backup-vps"])).toMatchObject({ status: "authorized", jobId: "job-1" });
    expect(m.createSystemBackupCaptureRequest).toHaveBeenCalledWith("backup-scheduler", { scheduleKey: "daily", scheduledFor: new Date("2026-12-02T02:15:00Z"), backupClass: "daily" }, expect.any(String));
    expect(m.assignSystemBackupCaptureCoordinator).toHaveBeenCalledWith("backup-scheduler", "request-1", "backup-vps", expect.any(String));
    expect(m.advanceSystemBackupCaptureRequest).toHaveBeenCalledOnce();
  });
  it.each([["2026-02-30", "x"], ["2026-01-01", "x", "weekly"], ["2026-01-01", "bad principal"], ["2026-1-01", "x"]])("rejects invalid input before mutation: %j", async (...args) => {
    const m = harness();
    await expect(authorizeDailyBackup(m as never, args)).rejects.toThrow();
    expect(m.createSystemBackupCaptureRequest).not.toHaveBeenCalled();
  });
  it.each(["draining", "recovery_required"])("reports %s without authorizing a job", async mode => {
    const m = harness(); m.advanceSystemBackupCaptureRequest.mockResolvedValue({ maintenanceMode: mode, job: null });
    expect(await authorizeDailyBackup(m as never, ["2026-12-02", "backup-vps"])).toEqual({ status: mode, requestId: "request-1" });
  });
  it("stops on failed principal assignment and does not advance maintenance", async () => {
    const m = harness(); m.assignSystemBackupCaptureCoordinator.mockRejectedValue(new Error("inactive principal"));
    await expect(authorizeDailyBackup(m as never, ["2026-12-02", "backup-vps"])).rejects.toThrow();
    expect(m.advanceSystemBackupCaptureRequest).not.toHaveBeenCalled();
  });
  it("rejects unexpected or incomplete authorization responses", async () => {
    const m = harness(); m.advanceSystemBackupCaptureRequest.mockResolvedValue({ request: { status: "ready" }, job: null });
    await expect(authorizeDailyBackup(m as never, ["2026-12-02", "backup-vps"])).rejects.toThrow();
  });
  it("keeps a retry on the same occurrence after a process restart", async () => {
    const m = harness(); m.advanceSystemBackupCaptureRequest.mockResolvedValue({ request: { status: "ready" }, job: { id: "job-1", backupClass: "daily" }, generation: 4, idempotent: true });
    expect(await authorizeDailyBackup(m as never, ["2026-12-02", "backup-vps"])).toMatchObject({ idempotent: true });
    expect(parseDailyArguments(["2026-12-02", "backup-vps"]).scheduledFor.toISOString()).toBe("2026-12-02T02:15:00.000Z");
  });
});
