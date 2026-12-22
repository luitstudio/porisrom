import { request } from "node:https";
import { readFileSync } from "node:fs";
import { createSecureContext } from "node:tls";
import type { ArtifactVerificationBinding, ArtifactVerificationProof } from "../../backend/src/storage-maintenance/backup-artifact-verifier.engine";

export type AdmissionClientConfig = { endpoint: string; tlsKeyFile: string; tlsCertFile: string; tlsCaFile: string; tlsServerName?: string };

/** The verifier has no database client: a signed proof travels over mTLS to the independent admission authority. */
export class ArtifactVerifierAdmissionWorker {
  private constructor(private readonly config: AdmissionClientConfig) {}
  static fromEnvironment(env = process.env) {
    const endpoint = env.ADMISSION_ENDPOINT; const tlsKeyFile = env.VERIFIER_TLS_KEY_FILE; const tlsCertFile = env.VERIFIER_TLS_CERT_FILE; const tlsCaFile = env.VERIFIER_TLS_CA_FILE;
    if (!endpoint || !tlsKeyFile || !tlsCertFile || !tlsCaFile) throw new Error("ADMISSION_ENDPOINT and verifier mTLS files are required");
    if (env.VERIFIER_ARTIFACT_DATABASE_URL) throw new Error("Verifier must not be configured with an admission database credential");
    const url = new URL(endpoint); if (url.protocol !== "https:" || url.pathname !== "/v1/capture-verifications") throw new Error("ADMISSION_ENDPOINT must be the HTTPS capture-admission endpoint");
    return new ArtifactVerifierAdmissionWorker({ endpoint, tlsKeyFile, tlsCertFile, tlsCaFile, tlsServerName: env.ADMISSION_TLS_SERVER_NAME });
  }
  /** Startup proof of the mTLS path: TLS material parses as a matching pair, and admission (server CA + SAN checked here)
   * accepts this client certificate (client CA checked there) on its /health/mtls route. Retries briefly while admission starts. */
  async checkReadiness(attempts = 5, delayMs = 2000) {
    const key = readFileSync(this.config.tlsKeyFile), cert = readFileSync(this.config.tlsCertFile), ca = readFileSync(this.config.tlsCaFile);
    createSecureContext({ key, cert, ca, minVersion: "TLSv1.3" });
    const url = new URL("/health/mtls", new URL(this.config.endpoint).origin);
    let last: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const status = await new Promise<number>((resolve, reject) => {
          const req = request(url, { method: "GET", servername: this.config.tlsServerName, key, cert, ca, minVersion: "TLSv1.3", timeout: 5000 }, response => { response.resume(); resolve(response.statusCode ?? 0); });
          req.on("timeout", () => req.destroy(new Error("timed out"))); req.on("error", reject); req.end();
        });
        if (status === 200) return;
        last = new Error(`admission did not authorize the verifier client certificate (HTTP ${status})`);
        if (status === 403) break;
      } catch (error) { last = error; }
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    throw new Error(`mTLS readiness check against admission failed: ${last instanceof Error ? last.message : "unknown error"}`);
  }
  async admitVerified(proof: ArtifactVerificationProof) {
    const endpoint = new URL(this.config.endpoint); const body = JSON.stringify(proof);
    return new Promise<{ attemptId: string; idempotent: boolean }>((resolve, reject) => {
      const req = request(endpoint, { method: "POST", servername: this.config.tlsServerName, key: readFileSync(this.config.tlsKeyFile), cert: readFileSync(this.config.tlsCertFile), ca: readFileSync(this.config.tlsCaFile), minVersion: "TLSv1.3", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, response => {
        let text = ""; response.setEncoding("utf8"); response.on("data", part => text += part); response.on("end", () => {
          if (response.statusCode !== 201) return reject(new Error(`Admission refused (${response.statusCode})`));
          try { const value = JSON.parse(text); if (!value?.attemptId || typeof value.idempotent !== "boolean") throw new Error("invalid response"); resolve(value); } catch { reject(new Error("Admission returned an invalid response")); }
        });
      }); req.on("error", reject); req.end(body);
    });
  }
  async processTrustedTask(task: { binding: ArtifactVerificationBinding; candidateName: string }, verifyArtifact: (binding: ArtifactVerificationBinding, candidateName: string) => Promise<ArtifactVerificationProof>) {
    if (!task.binding.canonicalSetId || !task.candidateName) throw new Error("Trusted verifier task is incomplete");
    const proof = await verifyArtifact(task.binding, task.candidateName);
    if (proof.canonicalSetId !== task.binding.canonicalSetId || proof.manifestSha256 !== task.binding.manifestSha256) throw new Error("Verifier proof does not match trusted task binding");
    return this.admitVerified(proof);
  }
}
