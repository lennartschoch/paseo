import { compare, hash, hashSync } from "bcryptjs";
import type { RequestHandler } from "express";
import type { DaemonPasswordStore } from "./auth/daemon-password-store.js";
import { matchesLocalCredential } from "./local-credential.js";
import type { OidcVerifier } from "./oidc-auth.js";

export const DAEMON_PASSWORD_BCRYPT_COST = 12;
export const DAEMON_PASSWORD_MAX_UTF8_BYTES = 72;

export interface DaemonPasswordVerification {
  ok: boolean;
  throttled: boolean;
}

export interface DaemonAuthConfig {
  password?: string;
  managedByEnv?: boolean;
  passwordStore?: DaemonPasswordStore;
  getPasswordHash?: () => string | undefined;
  verifyPassword?: (token: string) => Promise<DaemonPasswordVerification>;
  localCredential?: () => string | null;
  // FORK(oidc): set when daemon.auth.oidc is configured. See .fork/README.md.
  oidcVerifier?: OidcVerifier;
}

/** A daemon with a password or OIDC configured rejects unauthenticated callers. */
export function isDaemonAuthRequired(auth: DaemonAuthConfig | undefined): boolean {
  return Boolean(auth?.password || auth?.oidcVerifier);
}

/**
 * Accepts the daemon password or, when OIDC is configured, a valid OIDC token.
 * Open when neither is configured.
 */
export async function isDaemonBearerTokenAuthorizedAsync(input: {
  auth: DaemonAuthConfig | undefined;
  token: string | null;
}): Promise<boolean> {
  return (await authorizeDaemonBearerToken(input)).authorized;
}

export type DaemonBearerAuthorization =
  | { authorized: false }
  /** `expiresAt` is set for OIDC tokens: the credential stops being valid then. */
  | { authorized: true; expiresAt: number | null };

export async function authorizeDaemonBearerToken(input: {
  auth: DaemonAuthConfig | undefined;
  token: string | null;
}): Promise<DaemonBearerAuthorization> {
  const { auth, token } = input;
  if (!isDaemonAuthRequired(auth)) return { authorized: true, expiresAt: null };
  if (token === null) return { authorized: false };
  // JWT-shaped tokens try OIDC first so an OIDC caller does not pay for a bcrypt compare.
  const verifier = auth?.oidcVerifier;
  if (verifier?.canVerify(token)) {
    const verification = await verifier.verify(token);
    if (verification.ok) return { authorized: true, expiresAt: verification.identity.expiresAt };
  }
  if (auth?.password && (await compare(token, auth.password))) {
    return { authorized: true, expiresAt: null };
  }
  return { authorized: false };
}

export interface BearerAuthRejectContext {
  path: string;
  method: string;
  hasToken: boolean;
}

interface BearerValidationInput {
  password: string | undefined;
  token: string | null;
}

export async function isBearerTokenValidAsync(input: BearerValidationInput): Promise<boolean> {
  if (!input.password) {
    return true;
  }
  if (input.token === null) {
    return false;
  }

  return compare(input.token, input.password);
}

export function hashDaemonPassword(password: string): string {
  return hashSync(password, DAEMON_PASSWORD_BCRYPT_COST);
}

export function hashDaemonPasswordAsync(password: string): Promise<string> {
  return hash(password, DAEMON_PASSWORD_BCRYPT_COST);
}

export function resolveDaemonPasswordHash(auth: DaemonAuthConfig | undefined): string | undefined {
  return auth?.getPasswordHash ? auth.getPasswordHash() : auth?.password;
}

export async function verifyDaemonPasswordToken(
  auth: DaemonAuthConfig | undefined,
  token: string | null,
): Promise<DaemonPasswordVerification> {
  const password = resolveDaemonPasswordHash(auth);
  if (!password) {
    return { ok: true, throttled: false };
  }
  if (token === null) {
    return { ok: false, throttled: false };
  }
  if (auth?.verifyPassword) {
    return auth.verifyPassword(token);
  }
  return { ok: await compare(token, password), throttled: false };
}

/**
 * FORK(oidc): verifies a bearer token against the OIDC verifier first, then the
 * daemon password (with throttling). See .fork/README.md.
 */
async function verifyBearerTokenAsync(
  auth: DaemonAuthConfig | undefined,
  token: string | null,
): Promise<{ ok: boolean; throttled: boolean }> {
  // A JWT-shaped token may be an OIDC token; check it before the password.
  const oidcVerifier = auth?.oidcVerifier;
  if (token !== null && oidcVerifier?.canVerify(token)) {
    const verification = await oidcVerifier.verify(token);
    return { ok: verification.ok, throttled: false };
  }
  // FORK(oidc): with OIDC configured, the verifier is the credential. Upstream
  // treats "no password set" as open, which would leave an OIDC-only daemon
  // exposed on every HTTP route; only a configured password still authenticates.
  if (oidcVerifier) {
    const result = await verifyDaemonPasswordToken(auth, token);
    if (!result.ok || !resolveDaemonPasswordHash(auth)) {
      return { ok: false, throttled: result.throttled };
    }
    return result;
  }
  return verifyDaemonPasswordToken(auth, token);
}

export function extractHttpBearerToken(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  const [scheme, ...tokenParts] = value.trim().split(/\s+/);
  if (scheme !== "Bearer" || tokenParts.length !== 1) {
    return null;
  }
  return tokenParts[0] ?? null;
}

export function extractWsBearerProtocol(value: string | undefined): string | null {
  if (!value) {
    return null;
  }

  for (const protocol of value.split(",")) {
    const trimmed = protocol.trim();
    const segments = trimmed.split(".");
    if (segments[0] === "paseo" && segments[1] === "bearer" && segments.length >= 3) {
      return trimmed;
    }
  }

  return null;
}

export function extractWsBearerToken(protocol: string | null): string | null {
  if (!protocol) {
    return null;
  }
  const segments = protocol.split(".");
  if (segments[0] !== "paseo" || segments[1] !== "bearer" || segments.length < 3) {
    return null;
  }
  return segments.slice(2).join(".");
}

export function createRequireBearerMiddleware(
  auth: DaemonAuthConfig | undefined,
  onReject?: (context: BearerAuthRejectContext) => void,
): RequestHandler {
  return (req, res, next) => {
    if (
      (!isDaemonAuthRequired(auth) && !resolveDaemonPasswordHash(auth)) ||
      shouldBypassBearerAuth(req.method, req.path)
    ) {
      next();
      return;
    }

    void (async () => {
      try {
        const token = extractHttpBearerToken(req.header("authorization"));
        const localCredential = req.path === "/api/status" ? auth?.localCredential?.() : null;
        const isLocal =
          localCredential !== null &&
          localCredential !== undefined &&
          token !== null &&
          matchesLocalCredential(localCredential, token);
        if (!isLocal) {
          const verification = await verifyBearerTokenAsync(auth, token);
          if (!verification.ok) {
            onReject?.({
              path: req.path,
              method: req.method,
              hasToken: token !== null,
            });
            if (verification.throttled) {
              res.status(429).json({ error: "Too many authentication attempts" });
            } else {
              res.status(401).json({ error: "Unauthorized" });
            }
            return;
          }
        }

        next();
      } catch (error) {
        next(error);
      }
    })();
  };
}

const SELF_AUTHENTICATING_ROUTES = new Set(["/api/files/download", "/mcp/agents"]);

function isBearerFreeRoute(path: string): boolean {
  return path === "/api/health" || SELF_AUTHENTICATING_ROUTES.has(path);
}

export function shouldBypassBearerAuth(method: string, path: string): boolean {
  if (method === "OPTIONS") {
    return true;
  }
  return isBearerFreeRoute(path);
}

export type AgentMcpCaller =
  | { kind: "agent"; agentId: string }
  | { kind: "owner"; callerAgentId: string | undefined }
  | { kind: "forbidden"; reason: string }
  | { kind: "throttled" }
  | { kind: "unauthorized" };

export interface ResolveAgentMcpCallerInput {
  authorizationHeader: string | undefined;
  queryCallerAgentId: string | undefined;
  resolveAgentToken: (token: string) => string | null;
  localCredential: string | null;
  passwordHash: string | undefined;
  verifyPassword?: (token: string) => Promise<DaemonPasswordVerification>;
  // FORK(oidc): a valid OIDC token is accepted like the daemon password. See .fork/README.md.
  oidcVerifier?: OidcVerifier;
}

/**
 * Resolves the authenticated caller for `/mcp/agents`, which is exempt from the
 * global daemon-password middleware and enforces its own auth boundary. Fails
 * closed even when no daemon password is configured so callers cannot drop
 * credentials to become an unrestricted owner.
 *
 * Resolution order:
 * 1. Per-agent capability token -> agent caller strictly bound to its agentId
 *    (rejects mismatched `?callerAgentId=` with `forbidden`).
 * 2. Daemon `localCredential` (`$PASEO_HOME/local-credential`) -> owner caller.
 * 3. Configured daemon password -> owner caller (or `throttled` under rate limit).
 * 4. Anything else -> `unauthorized`.
 */
export async function resolveAgentMcpCaller(
  input: ResolveAgentMcpCallerInput,
): Promise<AgentMcpCaller> {
  const token = extractHttpBearerToken(input.authorizationHeader);
  if (token === null) {
    return { kind: "unauthorized" };
  }

  const boundAgentId = input.resolveAgentToken(token);
  if (boundAgentId !== null) {
    if (input.queryCallerAgentId !== undefined && input.queryCallerAgentId !== boundAgentId) {
      return {
        kind: "forbidden",
        reason: "callerAgentId does not match token",
      };
    }
    return { kind: "agent", agentId: boundAgentId };
  }

  if (input.localCredential !== null && matchesLocalCredential(input.localCredential, token)) {
    return { kind: "owner", callerAgentId: input.queryCallerAgentId || undefined };
  }

  if (input.passwordHash) {
    const verification = input.verifyPassword
      ? await input.verifyPassword(token)
      : { ok: await compare(token, input.passwordHash), throttled: false };
    if (verification.ok) {
      return { kind: "owner", callerAgentId: input.queryCallerAgentId || undefined };
    }
    if (verification.throttled) {
      return { kind: "throttled" };
    }
  }

  // FORK(oidc): a JWT-shaped token may be an OIDC token, not the daemon password.
  const verifier = input.oidcVerifier;
  if (verifier?.canVerify(token)) {
    const verification = await verifier.verify(token);
    if (verification.ok) {
      return { kind: "owner", callerAgentId: input.queryCallerAgentId || undefined };
    }
  }

  return { kind: "unauthorized" };
}
