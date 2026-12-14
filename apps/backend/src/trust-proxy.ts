import { isIP } from "node:net";

// Explicit, fail-closed Express `trust proxy` configuration (docs/SECURITY-HEADERS-AND-TRUSTED-PROXY.md).
//
//   TRUSTED_PROXY unset / empty / "disabled"  -> false: request.ip is the TCP peer (the secure default)
//   TRUSTED_PROXY="hops:N"  (N = 1..3)        -> trust N proxy hops. Express then believes X-Forwarded-For from ANY
//                                                direct peer, so this is only safe while the backend port is
//                                                unreachable except through the proxy.
//   TRUSTED_PROXY="10.0.0.1,172.18.0.0/16"    -> trust forwarded headers only from these exact peers/subnets
//                                                (preferred: a direct request from anywhere else is ignored).
//
// Everything else (true, *, keywords such as loopback/uniquelocal, broad or malformed ranges) is rejected at start-up
// instead of being silently widened.
const MAX_HOPS = 3;
const MIN_PREFIX_V4 = 16;
const MIN_PREFIX_V6 = 48;

export type TrustProxySetting = false | number | string[];

function validEntry(raw: string): boolean {
  const [address, prefix, extra] = raw.split("/");
  if (extra !== undefined || !address) return false;
  const family = isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  const bits = Number(prefix);
  return family === 4 ? bits >= MIN_PREFIX_V4 && bits <= 32 : bits >= MIN_PREFIX_V6 && bits <= 128;
}

export function resolveTrustProxy(value: string | undefined): TrustProxySetting {
  const text = (value ?? "").trim();
  if (text === "" || text.toLowerCase() === "disabled") return false;
  const hops = /^hops:(\d+)$/.exec(text);
  if (hops) {
    const count = Number(hops[1]);
    if (count < 1 || count > MAX_HOPS) throw new Error(`TRUSTED_PROXY hops must be between 1 and ${MAX_HOPS}`);
    return count;
  }
  const entries = text.split(",").map(item => item.trim());
  if (entries.length === 0 || entries.some(entry => !validEntry(entry))) {
    throw new Error("TRUSTED_PROXY must be 'disabled', 'hops:N' or a comma-separated list of exact IPs/narrow CIDR ranges");
  }
  return entries;
}
