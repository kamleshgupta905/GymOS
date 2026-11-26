/**
 * Explicit runtime gates for public signup and demo mode.
 * Production deployments must fail closed unless explicitly opted in.
 */

export function isPublicSignupEnabled(): boolean {
  if (process.env.ENABLE_PUBLIC_SIGNUP === "false") {
    return false;
  }
  if (process.env.NODE_ENV === "production") {
    return process.env.ENABLE_PUBLIC_SIGNUP === "true";
  }
  return process.env.ENABLE_PUBLIC_SIGNUP === "true";
}

export function isPublicDemoEnabled(): boolean {
  if (process.env.NODE_ENV === "production") {
    return false;
  }
  if (process.env.ENABLE_PUBLIC_DEMO === "false") {
    return false;
  }
  return (
    process.env.ENABLE_PUBLIC_DEMO === "true" ||
    process.env.ALLOW_DEMO_ACCOUNT_AUTO_LINK === "true"
  );
}
