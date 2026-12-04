import { execFileSync } from "node:child_process";
import path from "node:path";
import { NextRequest } from "next/server";
import { GYM_COOKIE_NAME } from "@/lib/gym-constants";
import { ACCOUNT_COOKIE_NAME } from "@/lib/account-constants";
import {
  INTERNAL_TRIAL_PLAN,
  TRIAL_PRO_48H_SLUG,
} from "../../../../prisma/seed-gymos";
import { buildContentSecurityPolicy } from "@/lib/security/headers";
import {
  resolveAuthSessionCookieName,
  shouldUseSecureAuthCookie,
} from "@/lib/security/auth-cookie";
import {
  createOAuthOnboardingToken,
  isOAuthEmailVerified,
  OAUTH_ONBOARDING_COOKIE_NAME,
  OAUTH_ONBOARDING_COOKIE_PURPOSE,
  OAUTH_ONBOARDING_HANDOFF_PURPOSE,
  verifyOAuthOnboardingToken,
} from "@/lib/auth/oauth-onboarding";

type StoredUser = {
  id: string;
  email: string;
  contactNumber: string;
  name: string;
  passwordHash: string;
  role: "ADMIN" | "SUB_ADMIN" | "STAFF" | "MEMBER";
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  isActive: boolean;
  accountId: string | null;
};

type StoredAuthProvider = {
  id: string;
  userId: string;
  provider: string;
  providerUserId: string;
};

const state = {
  accounts: [] as Array<Record<string, unknown> & { id: string; name: string }>,
  gyms: [] as Array<{
    id: string;
    accountId: string;
    name: string;
    slug: string;
    publicBookSlug: string;
  }>,
  subs: [] as Array<Record<string, unknown> & { id: string; accountId: string }>,
  users: [] as StoredUser[],
  memberships: [] as Array<Record<string, unknown>>,
  authProviders: [] as StoredAuthProvider[],
  plans: new Map<string, { id: string; slug: string }>(),
  pgClockNow: new Date("2026-11-26T12:00:00.000Z"),
  failOnAuthProviderCreate: false,
  mockEncodeReturn: "mock-encoded-authjs-jwt" as string | Error,
  mockTurnstileResult: { ok: true, code: "OK" as const } as {
    ok: boolean;
    code:
      | "OK"
      | "MISSING_TOKEN"
      | "MISSING_SECRET"
      | "REPLAYED_TOKEN"
      | "REPLAY_STORE_UNAVAILABLE"
      | "VERIFICATION_FAILED"
      | "HOSTNAME_MISMATCH"
      | "ACTION_MISMATCH"
      | "TIMEOUT"
      | "UPSTREAM_ERROR";
  },
};

function buildTx(snap: typeof state) {
  let seq = snap.accounts.length + snap.users.length + snap.gyms.length + 1;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  return {
    saasPlan: {
      findUnique: jest.fn(async ({ where }: { where: { slug?: string } }) =>
        where.slug ? snap.plans.get(where.slug) ?? null : null,
      ),
    },
    $queryRaw: jest.fn(async () => [
      {
        trialStartedAt: new Date(snap.pgClockNow),
        trialExpiresAt: new Date(snap.pgClockNow.getTime() + 48 * 60 * 60 * 1000),
      },
    ]),
    gym: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { OR?: Array<{ slug?: string; publicBookSlug?: string }> };
        }) => {
          for (const g of snap.gyms) {
            if (
              where.OR?.some(
                (c) =>
                  (c.slug && g.slug === c.slug) ||
                  (c.publicBookSlug && g.publicBookSlug === c.publicBookSlug),
              )
            ) {
              return g;
            }
          }
          return null;
        },
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: {
            accountId: string;
            name: string;
            slug: string;
            publicBookSlug: string;
          };
        }) => {
          const gym = { id: nextId("gym"), ...data };
          snap.gyms.push(gym);
          return gym;
        },
      ),
    },
    account: {
      create: jest.fn(
        async ({ data }: { data: Record<string, unknown> & { name: string } }) => {
          const account = { id: nextId("acc"), ...data };
          snap.accounts.push(account);
          return account;
        },
      ),
    },
    saasSubscription: {
      create: jest.fn(
        async ({ data }: { data: Record<string, unknown> & { accountId: string } }) => {
          const sub = { id: nextId("sub"), ...data };
          snap.subs.push(sub);
          return sub;
        },
      ),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { email?: string; id?: string } }) =>
        snap.users.find(
          (u) =>
            (where.email !== undefined && u.email === where.email) ||
            (where.id !== undefined && u.id === where.id),
        ) ?? null,
      ),
      create: jest.fn(
        async ({
          data,
        }: {
          data: Omit<StoredUser, "id"> & {
            AccountMembership?: { create: Record<string, unknown> };
          };
        }) => {
          const { AccountMembership, ...rest } = data;
          const user: StoredUser = { id: nextId("usr"), ...rest };
          snap.users.push(user);
          if (AccountMembership?.create) {
            snap.memberships.push({
              id: nextId("mem"),
              userId: user.id,
              ...AccountMembership.create,
            });
          }
          return user;
        },
      ),
    },
    userAuthProvider: {
      findFirst: jest.fn(
        async ({
          where,
        }: {
          where: { userId?: string; provider?: string };
        }) =>
          snap.authProviders.find(
            (p) =>
              (where.userId === undefined || p.userId === where.userId) &&
              (where.provider === undefined || p.provider === where.provider),
          ) ?? null,
      ),
      findUnique: jest.fn(
        async ({
          where,
        }: {
          where: { provider_providerUserId: { provider: string; providerUserId: string } };
        }) => {
          const match = snap.authProviders.find(
            (p) =>
              p.provider === where.provider_providerUserId.provider &&
              p.providerUserId === where.provider_providerUserId.providerUserId,
          );
          if (!match) return null;
          return {
            ...match,
            User: snap.users.find((u) => u.id === match.userId),
          };
        },
      ),
      upsert: jest.fn(
        async ({
          where,
          create,
        }: {
          where: { provider_providerUserId: { provider: string; providerUserId: string } };
          create: Omit<StoredAuthProvider, "id">;
        }) => {
          const existing = snap.authProviders.find(
            (p) =>
              p.provider === where.provider_providerUserId.provider &&
              p.providerUserId === where.provider_providerUserId.providerUserId,
          );
          if (existing) return existing;
          const row = { id: nextId("ap"), ...create };
          snap.authProviders.push(row);
          return row;
        },
      ),
      create: jest.fn(async ({ data }: { data: Omit<StoredAuthProvider, "id"> }) => {
        if (snap.failOnAuthProviderCreate) {
          throw new Error("Simulated auth provider link failure");
        }
        const row = { id: nextId("ap"), ...data };
        snap.authProviders.push(row);
        return row;
      }),
    },
    $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
      const snapshot = {
        ...snap,
        accounts: snap.accounts.map((a) => ({ ...a })),
        gyms: snap.gyms.map((g) => ({ ...g })),
        subs: snap.subs.map((s) => ({ ...s })),
        users: snap.users.map((u) => ({ ...u })),
        memberships: snap.memberships.map((m) => ({ ...m })),
        authProviders: snap.authProviders.map((p) => ({ ...p })),
      };
      const result = await cb(buildTx(snapshot));
      snap.accounts = snapshot.accounts;
      snap.gyms = snapshot.gyms;
      snap.subs = snapshot.subs;
      snap.users = snapshot.users;
      snap.memberships = snapshot.memberships;
      snap.authProviders = snapshot.authProviders;
      return result;
    }),
  };
}

jest.mock("@/lib/auth", () => ({
  auth: jest.fn(async () => null),
}));

jest.mock("@auth/core/jwt", () => ({
  encode: jest.fn(async () => {
    if (state.mockEncodeReturn instanceof Error) {
      throw state.mockEncodeReturn;
    }
    return state.mockEncodeReturn;
  }),
}));

jest.mock("@/lib/security/turnstile", () => {
  const actual = jest.requireActual("@/lib/security/turnstile");
  return {
    ...actual,
    verifyTurnstileToken: jest.fn(async (opts: { token?: string | null }) => {
      if (!opts.token) {
        return { ok: false, code: "MISSING_TOKEN" };
      }
      return state.mockTurnstileResult;
    }),
  };
});

jest.mock("@/lib/prisma", () => ({
  get prisma() {
    return buildTx(state);
  },
}));

import { resolveOAuthSignInOutcome } from "@/lib/auth/oauth-users";
import { provisionOwnerAccountWithWorkspace } from "@/lib/auth/provision-owner";
import {
  getOAuthOnboardingHandoffHandler,
  getOAuthOnboardingPreviewHandler,
  postOAuthOnboardingHandler,
} from "@/domains/identity/handlers/oauth-onboarding";

describe("Phase D3: Google OAuth onboarding, cookie security, Turnstile, and CSP", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...prevEnv,
      NODE_ENV: "test",
      NEXTAUTH_SECRET: "test-secret-for-d3-oauth-onboarding-32bytes",
      ENABLE_PUBLIC_SIGNUP: "true",
    };
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.CLOUDFLARE_TURNSTILE_SECRET_KEY;
    delete process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY;

    state.accounts = [];
    state.gyms = [];
    state.subs = [];
    state.users = [];
    state.memberships = [];
    state.authProviders = [];
    state.failOnAuthProviderCreate = false;
    state.mockEncodeReturn = "mock-encoded-authjs-jwt";
    state.mockTurnstileResult = { ok: true, code: "OK" };
    state.plans = new Map([
      [TRIAL_PRO_48H_SLUG, { id: "plan-trial-48h", slug: INTERNAL_TRIAL_PLAN.slug }],
    ]);
  });

  afterAll(() => {
    process.env = prevEnv;
  });

  it("enforces fail-closed email verification for Google and non-Google providers and validates strict token claims", () => {
    expect(isOAuthEmailVerified("google", { email: "a@b.com", email_verified: false })).toBe(false);
    expect(isOAuthEmailVerified("google", { email: "a@b.com" })).toBe(false);
    expect(isOAuthEmailVerified("github", { email: "a@b.com" })).toBe(false);
    expect(isOAuthEmailVerified("google", { email: "a@b.com", email_verified: true })).toBe(true);

    const handoff = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-sub-123",
      email: "Owner@Example.com",
      name: "New Owner",
      purpose: OAUTH_ONBOARDING_HANDOFF_PURPOSE,
    });

    expect(
      verifyOAuthOnboardingToken(handoff, OAUTH_ONBOARDING_COOKIE_PURPOSE),
    ).toEqual({ ok: false, code: "WRONG_PURPOSE" });

    const validHandoff = verifyOAuthOnboardingToken(
      handoff,
      OAUTH_ONBOARDING_HANDOFF_PURPOSE,
    );
    expect(validHandoff.ok).toBe(true);
    if (validHandoff.ok) {
      expect(validHandoff.payload.iss).toBe("gymos.auth");
      expect(validHandoff.payload.aud).toBe("gymos.onboarding");
      expect(validHandoff.payload.email).toBe("owner@example.com");
    }

    const expired = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-sub-123",
      email: "owner@example.com",
      name: "New Owner",
      purpose: OAUTH_ONBOARDING_COOKIE_PURPOSE,
      ttlSeconds: -10,
    });
    expect(
      verifyOAuthOnboardingToken(expired, OAUTH_ONBOARDING_COOKIE_PURPOSE),
    ).toEqual({ ok: false, code: "INVALID_TOKEN" });

    expect(
      verifyOAuthOnboardingToken(`${handoff}tampered`, OAUTH_ONBOARDING_HANDOFF_PURPOSE).ok,
    ).toBe(false);
  });

  it("verifies real @auth/core/jwt cookie encoding & getToken decoding parity for HTTP and HTTPS", () => {
    const httpReq = new NextRequest("http://localhost:3000/g/iron-oak");
    expect(shouldUseSecureAuthCookie(httpReq)).toBe(false);
    expect(resolveAuthSessionCookieName(false)).toBe("authjs.session-token");

    const httpsProxyReq = new NextRequest("http://internal-host/g/iron-oak", {
      headers: { "x-forwarded-proto": "https" },
    });
    expect(shouldUseSecureAuthCookie(httpsProxyReq)).toBe(true);
    expect(resolveAuthSessionCookieName(true)).toBe("__Secure-authjs.session-token");

    // Run real uninstalled-mocked @auth/core/jwt encode + getToken in Node ESM subprocess
    const realJwtScript = `
      import assert from "node:assert/strict";
      import { encode, getToken } from "@auth/core/jwt";
      const secret = "real-authjs-cookie-parity-test-secret-32bytes";
      for (const [secureCookie, cookieName] of [
        [false, "authjs.session-token"],
        [true, "__Secure-authjs.session-token"],
      ]) {
        const jwt = await encode({
          secret,
          salt: cookieName,
          token: { sub: "user-123", id: "user-123", role: "ADMIN", isActive: true },
        });
        const decoded = await getToken({
          req: { headers: new Headers({ cookie: cookieName + "=" + jwt }) },
          secret,
          secureCookie,
        });
        assert.equal(decoded?.id, "user-123");
      }
      console.log("AUTHJS_COOKIE_PARITY_OK");
    `;

    const out = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", realJwtScript],
      { cwd: path.resolve(process.cwd()), encoding: "utf8" },
    );
    expect(out).toContain("AUTHJS_COOKIE_PARITY_OK");
  });

  it("allows Cloudflare Turnstile script-src and frame-src without wildcards in CSP", () => {
    const csp = buildContentSecurityPolicy();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
    expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("*");
  });

  it("Case A: logs in existing users cleanly without duplicates and rejects missing email_verified", async () => {
    const existing = await provisionOwnerAccountWithWorkspace({
      email: "existing.owner@gymos.in",
      name: "Existing Owner",
      password: "Password123!",
      gymName: "Existing Gym",
      slug: "existing-gym",
    });

    process.env.ENABLE_PUBLIC_SIGNUP = "false";

    const missingVerified = await resolveOAuthSignInOutcome({
      provider: "github",
      providerUserId: "gh-sub-1",
      email: "existing.owner@gymos.in",
      name: "Existing Owner",
    });
    expect(missingVerified).toMatchObject({ status: "REJECTED", reason: "UNVERIFIED_EMAIL" });

    const linkedOutcome = await resolveOAuthSignInOutcome({
      provider: "google",
      providerUserId: "google-existing-1",
      email: "EXISTING.OWNER@GYMOS.IN",
      emailVerified: true,
      name: "Existing Owner",
    });
    expect(linkedOutcome).toMatchObject({
      status: "SIGNED_IN",
      user: { id: existing.user.id },
    });
    expect(state.accounts).toHaveLength(1);
    expect(state.gyms).toHaveLength(1);
    expect(state.users).toHaveLength(1);
  });

  it("Case B: exchanges handoff code for HttpOnly cookie, provisions 48h trial atomically, and blocks replay", async () => {
    const handoffToken = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-brand-new",
      email: "brand.new@example.com",
      name: "Brand New",
      purpose: OAUTH_ONBOARDING_HANDOFF_PURPOSE,
    });

    const handoffRes = await getOAuthOnboardingHandoffHandler(
      new NextRequest(
        `https://app.gymos.in/api/auth/oauth-onboarding/handoff?code=${encodeURIComponent(handoffToken)}`,
      ),
    );
    expect(handoffRes.status).toBe(307);
    expect(handoffRes.headers.get("location")).toBe("https://app.gymos.in/onboarding");

    const onboardingCookie = handoffRes.cookies.get(OAUTH_ONBOARDING_COOKIE_NAME);
    expect(onboardingCookie?.value).toBeTruthy();
    expect(onboardingCookie?.httpOnly).toBe(true);
    expect(onboardingCookie?.secure).toBe(true);
    expect(onboardingCookie?.sameSite).toBe("lax");

    // Replaying the short-lived handoff code is rejected
    const replayHandoffRes = await getOAuthOnboardingHandoffHandler(
      new NextRequest(
        `https://app.gymos.in/api/auth/oauth-onboarding/handoff?code=${encodeURIComponent(handoffToken)}`,
      ),
    );
    expect(replayHandoffRes.headers.get("location")).toContain("error=already_used");

    const previewRes = await getOAuthOnboardingPreviewHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        headers: {
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${onboardingCookie!.value}`,
        },
      }),
    );
    expect(previewRes.status).toBe(200);
    expect(await previewRes.json()).toEqual({
      ok: true,
      provider: "google",
      email: "brand.new@example.com",
      name: "Brand New",
      turnstileRequired: false,
    });

    // Reject missing or false acceptedTerms on OAuth onboarding
    const missingTermsRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.gymos.in",
          host: "app.gymos.in",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${onboardingCookie!.value}`,
        },
        body: JSON.stringify({ gymName: "No Terms Gym", acceptedTerms: false }),
      }),
    );
    expect(missingTermsRes.status).toBe(400);

    // Reject cross-origin POST attempts
    const crossOriginRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          host: "app.gymos.in",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${onboardingCookie!.value}`,
        },
        body: JSON.stringify({ gymName: "Evil Origin", acceptedTerms: true }),
      }),
    );
    expect(crossOriginRes.status).toBe(403);

    // Valid completion provisions atomically and clears onboarding cookie
    const okRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.gymos.in",
          host: "app.gymos.in",
          "x-forwarded-proto": "https",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${onboardingCookie!.value}`,
        },
        body: JSON.stringify({
          gymName: "Titan Iron Club",
          slug: "titan-iron-club",
          acceptedTerms: true,
        }),
      }),
    );
    expect(okRes.status).toBe(201);
    const okJson = await okRes.json();
    expect(okJson.redirectTo).toBe("/g/titan-iron-club");
    expect(okJson.trial.planSlug).toBe("trial-pro-48h");
    expect(
      new Date(okJson.trial.expiresAt).getTime() -
        new Date(okJson.trial.startedAt).getTime(),
    ).toBe(48 * 60 * 60 * 1000);
    expect(okRes.cookies.get("__Secure-authjs.session-token")?.value).toBeTruthy();
    expect(okRes.cookies.get(OAUTH_ONBOARDING_COOKIE_NAME)?.maxAge).toBe(0);
    expect(okRes.cookies.get(GYM_COOKIE_NAME)?.value).toBe(okJson.gym.id);
    expect(okRes.cookies.get(ACCOUNT_COOKIE_NAME)?.value).toBeTruthy();

    // Replaying onboarding cookie is denied with 409
    const replayRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${onboardingCookie!.value}`,
        },
        body: JSON.stringify({ gymName: "Duplicate Attempt", acceptedTerms: true }),
      }),
    );
    expect(replayRes.status).toBe(409);
    expect(state.accounts).toHaveLength(1);
  });

  it("fails closed on missing/mismatched Turnstile config in production and rejects invalid Turnstile tokens", async () => {
    const cookieToken = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-turnstile-user",
      email: "turnstile@example.com",
      name: "Turnstile Owner",
      purpose: OAUTH_ONBOARDING_COOKIE_PURPOSE,
    });

    // Production without TURNSTILE_SECRET_KEY returns 503
    Object.assign(process.env, { NODE_ENV: "production" });
    const prodMissingRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
        },
        body: JSON.stringify({ gymName: "Prod Missing Secret" }),
      }),
    );
    expect(prodMissingRes.status).toBe(503);

    // Mismatched secret vs public sitekey returns 503
    process.env.TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA";
    const mismatchRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
        },
        body: JSON.stringify({ gymName: "Mismatch", turnstileToken: "tok" }),
      }),
    );
    expect(mismatchRes.status).toBe(503);

    // Both keys present: invalid Turnstile token denied, valid token succeeds
    process.env.NEXT_PUBLIC_CLOUDFLARE_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    state.mockTurnstileResult = { ok: false, code: "VERIFICATION_FAILED" };
    const invalidTokenRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
        },
        body: JSON.stringify({ gymName: "Turnstile Gym", turnstileToken: "bad-token", acceptedTerms: true }),
      }),
    );
    expect(invalidTokenRes.status).toBe(403);
    expect(state.accounts).toHaveLength(0);

    state.mockTurnstileResult = { ok: true, code: "OK" };
    const validRes = await postOAuthOnboardingHandler(
      new NextRequest("https://app.gymos.in/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
        },
        body: JSON.stringify({ gymName: "Turnstile Gym", turnstileToken: "good-token", acceptedTerms: true }),
      }),
    );
    expect(validRes.status).toBe(201);
    expect(state.accounts).toHaveLength(1);
  });

  it("handles session-cookie signing failure explicitly without losing provisioned workspace or returning 201", async () => {
    const cookieToken = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-cookie-fail",
      email: "cookie.fail@example.com",
      name: "Cookie Fail Owner",
      purpose: OAUTH_ONBOARDING_COOKIE_PURPOSE,
    });

    state.mockEncodeReturn = new Error("JWT encryption failure");

    const res = await postOAuthOnboardingHandler(
      new NextRequest("http://localhost:3000/api/auth/oauth-onboarding", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
        },
        body: JSON.stringify({ gymName: "Safe Preserve Gym", slug: "safe-preserve-gym", acceptedTerms: true }),
      }),
    );

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.code).toBe("SESSION_ISSUE_FAILED");
    expect(body.provisioned).toBe(true);
    expect(body.redirectTo).toBe("/login?notice=workspace-created");
    expect(res.cookies.get("authjs.session-token")).toBeUndefined();
    expect(res.cookies.get(OAUTH_ONBOARDING_COOKIE_NAME)?.maxAge).toBe(0);
    // Workspace preserved safely for subsequent Case A Google sign-in
    expect(state.accounts).toHaveLength(1);
    expect(state.gyms).toHaveLength(1);
    expect(state.authProviders).toHaveLength(1);
  });

  it("rolls back completely if UserAuthProvider creation fails inside onboarding transaction", async () => {
    state.failOnAuthProviderCreate = true;
    const cookieToken = createOAuthOnboardingToken({
      provider: "google",
      providerUserId: "google-rollback-1",
      email: "rollback.oauth@example.com",
      name: "Rollback User",
      purpose: OAUTH_ONBOARDING_COOKIE_PURPOSE,
    });

    await expect(
      postOAuthOnboardingHandler(
        new NextRequest("http://localhost:3000/api/auth/oauth-onboarding", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: `${OAUTH_ONBOARDING_COOKIE_NAME}=${cookieToken}`,
          },
          body: JSON.stringify({
            gymName: "Rollback Studio",
            slug: "rollback-studio",
            acceptedTerms: true,
          }),
        }),
      ),
    ).rejects.toThrow("Simulated auth provider link failure");

    expect(state.accounts).toHaveLength(0);
    expect(state.gyms).toHaveLength(0);
    expect(state.subs).toHaveLength(0);
    expect(state.users).toHaveLength(0);
    expect(state.memberships).toHaveLength(0);
    expect(state.authProviders).toHaveLength(0);
  });

  it("blocks automatic email-based OAuth linking onto Super Admin accounts and conflicting provider subjects", async () => {
    state.users.push(
      {
        id: "usr-sa-1",
        email: "superadmin@gymos.in",
        contactNumber: "e:superadmin@gymos.in",
        name: "Platform Super Admin",
        passwordHash: "hash",
        role: "ADMIN",
        isSuperAdmin: true,
        mustChangePassword: false,
        isActive: true,
        accountId: null,
      },
      {
        id: "usr-owner-2",
        email: "owner2@gymos.in",
        contactNumber: "e:owner2@gymos.in",
        name: "Owner Two",
        passwordHash: "hash",
        role: "ADMIN",
        isSuperAdmin: false,
        mustChangePassword: false,
        isActive: true,
        accountId: "acc-2",
      },
    );
    state.authProviders.push({
      id: "ap-owner2-google",
      userId: "usr-owner-2",
      provider: "google",
      providerUserId: "google-sub-original",
    });

    // Unlinked Super Admin email must NEVER auto-link via OAuth email claim
    const superAdminAttempt = await resolveOAuthSignInOutcome({
      provider: "google",
      providerUserId: "google-attacker-sub",
      email: "superadmin@gymos.in",
      emailVerified: true,
      name: "Platform Super Admin",
    });
    expect(superAdminAttempt).toMatchObject({
      status: "REJECTED",
      reason: "SUPER_ADMIN_LINK_BLOCKED",
    });

    // Existing user already linked to one Google sub rejects a second Google sub with the same email
    const conflictAttempt = await resolveOAuthSignInOutcome({
      provider: "google",
      providerUserId: "google-sub-second",
      email: "owner2@gymos.in",
      emailVerified: true,
      name: "Owner Two",
    });
    expect(conflictAttempt).toMatchObject({
      status: "REJECTED",
      reason: "PROVIDER_IDENTITY_CONFLICT",
    });

    // GitHub signup / sign-in is rejected even if emailVerified is true
    const githubAttempt = await resolveOAuthSignInOutcome({
      provider: "github",
      providerUserId: "gh-sub-blocked",
      email: "new.github.owner@gymos.in",
      emailVerified: true,
      name: "GitHub User",
    });
    expect(githubAttempt).toMatchObject({
      status: "REJECTED",
      reason: "PROVIDER_DISABLED",
    });
    expect(state.users.some((u) => u.email === "new.github.owner@gymos.in")).toBe(false);

    // Non-Google onboarding handoff token is rejected before reaching onboarding form
    const githubHandoff = createOAuthOnboardingToken({
      provider: "github",
      providerUserId: "gh-sub-handoff",
      email: "gh.handoff@gymos.in",
      name: "GitHub Handoff",
      purpose: OAUTH_ONBOARDING_HANDOFF_PURPOSE,
    });
    const ghHandoffRes = await getOAuthOnboardingHandoffHandler(
      new NextRequest(
        `https://app.gymos.in/api/auth/oauth-onboarding/handoff?code=${encodeURIComponent(githubHandoff)}`,
      ),
    );
    expect(ghHandoffRes.status).toBe(307);
    expect(ghHandoffRes.headers.get("location")).toContain("error=OAuthProviderDisabled");
  });
});
