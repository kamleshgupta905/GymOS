import NextAuth from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";
import type { JWT } from "next-auth/jwt";
import { encode as encodeJwt } from "@auth/core/jwt";
import { compare } from "bcryptjs";
import { prisma } from "./prisma";
import type { Role } from "@prisma/client";
import { ensureUserLinkedToDemoAccount, isDemoModeEnabled } from "@/lib/gym-scope";
import {
  checkLoginAllowed,
  recordFailedLogin,
  clearLoginAttempts,
} from "@/lib/auth-security";
import { findUserByLoginIdentifier } from "@/lib/auth/provision-owner";
import { resolveOAuthSignInOutcome } from "@/lib/auth/oauth-users";
import {
  createOAuthOnboardingToken,
  isOAuthEmailVerified,
  OAUTH_ONBOARDING_HANDOFF_PURPOSE,
} from "@/lib/auth/oauth-onboarding";

const JWT_MAX_AGE_REMEMBER_S = 30 * 24 * 60 * 60;
const JWT_MAX_AGE_SESSION_S = 24 * 60 * 60;

function jwtMaxAgeSeconds(token: unknown): number {
  if (!token || typeof token !== "object") return JWT_MAX_AGE_REMEMBER_S;
  const rememberMe = (token as { rememberMe?: boolean }).rememberMe;
  if (rememberMe === false) return JWT_MAX_AGE_SESSION_S;
  return JWT_MAX_AGE_REMEMBER_S;
}

function oauthConfigured(): boolean {
  return Boolean(
    (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) ||
      (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
  );
}

const googleProvider =
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? Google({
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        // Keep disabled; email_verified linking runs exclusively through resolveOAuthSignInOutcome
        allowDangerousEmailAccountLinking: false,
      })
    : null;

const githubProvider =
  process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET
    ? GitHub({
        clientId: process.env.GITHUB_CLIENT_ID,
        clientSecret: process.env.GITHUB_CLIENT_SECRET,
        // Do not auto-link by email without explicit email_verified enforcement
        allowDangerousEmailAccountLinking: false,
      })
    : null;

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.NEXTAUTH_SECRET,
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: JWT_MAX_AGE_REMEMBER_S,
  },
  jwt: {
    encode: async (params) =>
      encodeJwt({
        ...params,
        maxAge: jwtMaxAgeSeconds(params.token),
      }),
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    ...(googleProvider ? [googleProvider] : []),
    ...(githubProvider ? [githubProvider] : []),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        contactNumber: { label: "Email or phone", type: "text" },
        password: { label: "Password", type: "password" },
        remember: { label: "Remember me", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.contactNumber || !credentials?.password) {
          throw new Error("Invalid credentials");
        }

        const identifier = credentials.contactNumber as string;

        const gate = await checkLoginAllowed(identifier);
        if (!gate.allowed) {
          throw new Error(gate.message);
        }

        const rememberMe =
          credentials.remember === "true" || credentials.remember === true;

        const user = await findUserByLoginIdentifier(identifier);

        if (!user || !user.isActive) {
          await recordFailedLogin(identifier);
          throw new Error("Invalid credentials");
        }

        if (!user.passwordHash) {
          await recordFailedLogin(identifier);
          throw new Error("Sign in with Google or GitHub for this account");
        }

        const isPasswordValid = await compare(
          credentials.password as string,
          user.passwordHash,
        );

        if (!isPasswordValid) {
          await recordFailedLogin(identifier);
          throw new Error("Invalid credentials");
        }

        if (process.env.NODE_ENV === "production" && !user.accountId && !user.isSuperAdmin) {
          throw new Error("Invalid credentials");
        }

        await clearLoginAttempts(identifier);

        if (isDemoModeEnabled()) {
          await ensureUserLinkedToDemoAccount(user.id);
        }

        return {
          id: user.id,
          email: user.email ?? undefined,
          contactNumber: user.contactNumber,
          name: user.name,
          role: user.role,
          isActive: user.isActive,
          isSuperAdmin: user.isSuperAdmin,
          mustChangePassword: user.mustChangePassword,
          rememberMe,
        };
      },
    }),
  ],
  callbacks: {
    async signIn({ account, profile, user }) {
      if (!account || account.provider === "credentials") {
        return true;
      }

      const rawProfile = profile as Record<string, unknown> | undefined;
      const email =
        (typeof rawProfile?.email === "string" ? rawProfile.email : null) ??
        user.email ??
        null;
      if (!email) {
        return "/login?error=OAuthEmailRequired";
      }

      const emailVerified = isOAuthEmailVerified(account.provider, rawProfile);
      if (!emailVerified) {
        return "/login?error=OAuthEmailUnverified";
      }

      const name =
        user.name ??
        (typeof rawProfile?.name === "string" ? rawProfile.name : null) ??
        email.split("@")[0] ??
        "Owner";

      try {
        const outcome = await resolveOAuthSignInOutcome({
          provider: account.provider,
          providerUserId: account.providerAccountId,
          email,
          emailVerified,
          name,
        });

        if (outcome.status === "REJECTED") {
          return `/login?error=${encodeURIComponent(outcome.reason)}`;
        }

        if (outcome.status === "NEEDS_ONBOARDING") {
          const handoffToken = createOAuthOnboardingToken({
            provider: outcome.profile.provider,
            providerUserId: outcome.profile.providerUserId,
            email: outcome.profile.email,
            name: outcome.profile.name,
            purpose: OAUTH_ONBOARDING_HANDOFF_PURPOSE,
          });
          return `/api/auth/oauth-onboarding/handoff?code=${encodeURIComponent(handoffToken)}`;
        }

        const dbUser = outcome.user;
        if (isDemoModeEnabled()) {
          await ensureUserLinkedToDemoAccount(dbUser.id);
        }

        user.id = dbUser.id;
        user.name = dbUser.name;
        user.role = dbUser.role;
        user.isActive = dbUser.isActive;
        user.isSuperAdmin = dbUser.isSuperAdmin;
        user.mustChangePassword = dbUser.mustChangePassword;
        return true;
      } catch {
        return false;
      }
    },
    async jwt({ token, user, trigger }) {
      const REFRESH_MS = 5 * 60 * 1000;
      const now = Date.now();

      if (user) {
        return {
          ...token,
          id: user.id as string,
          role: user.role as Role,
          isActive: user.isActive !== false,
          isSuperAdmin: user.isSuperAdmin === true,
          mustChangePassword: user.mustChangePassword === true,
          isActiveCheckedAt: now,
          rememberMe: user.rememberMe,
        } as JWT;
      }

      if (token.id && typeof token.id === "string") {
        const checkedAt = token.isActiveCheckedAt ?? 0;
        const stale =
          trigger === "update" ||
          token.mustChangePassword === true ||
          now - checkedAt >= REFRESH_MS ||
          token.isActive === undefined;
        if (!stale) {
          return token as JWT;
        }

        const dbUser = await prisma.user.findUnique({
          where: { id: token.id },
          select: {
            isActive: true,
            isSuperAdmin: true,
            mustChangePassword: true,
            role: true,
          },
        });

        return {
          ...token,
          role: (dbUser?.role ?? token.role) as Role,
          isActive: dbUser?.isActive ?? false,
          isSuperAdmin: dbUser?.isSuperAdmin === true,
          mustChangePassword: dbUser?.mustChangePassword === true,
          isActiveCheckedAt: now,
        } as JWT;
      }

      return token as JWT;
    },
    session({ session, token }) {
      session.user.id = token.id as string;
      session.user.role = token.role as Role;
      session.user.isSuperAdmin = token.isSuperAdmin === true;
      session.user.mustChangePassword = token.mustChangePassword === true;
      return session;
    },
  },
});

export { oauthConfigured };
