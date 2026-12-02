import { NextRequest } from "next/server";
import { createHmac } from "crypto";
import { issueMemberToken, readMemberToken, sameOrigin } from "../session";
import {
  classifyRoute,
  ApiAuthClass,
  bypassesSessionMiddleware,
} from "@/lib/security/api-auth-classes";
jest.mock("@/lib/prisma", () => ({ prisma: {} }));
describe("dedicated member authentication", () => {
  beforeEach(() => {
    process.env.MEMBER_SESSION_SECRET =
      "test-member-secret-at-least-32-characters";
  });
  test("member claims bind gym, identity and revocation version", () => {
    const token = issueMemberToken("member-a", "gym-a", 3);
    expect(readMemberToken(token)).toMatchObject({
      memberId: "member-a",
      gymId: "gym-a",
      version: 3,
    });
    expect(readMemberToken(token + "tamper")).toBeNull();
  });
  test("rejects signed malformed or expired claims", () => {
    for (const exp of ["NaN", null, 0, -1]) {
      const payload = Buffer.from(
        JSON.stringify({ memberId: "m", gymId: "g", version: 1, exp }),
      ).toString("base64url");
      const sig = createHmac("sha256", process.env.MEMBER_SESSION_SECRET!)
        .update(payload)
        .digest("base64url");
      expect(readMemberToken(`${payload}.${sig}`)).toBeNull();
    }
  });
  test("routes member APIs to separate auth without opening owner APIs", () => {
    expect(classifyRoute("/api/member/profile")).toBe(ApiAuthClass.MEMBER);
    expect(bypassesSessionMiddleware(ApiAuthClass.MEMBER)).toBe(true);
    expect(classifyRoute("/api/members")).toBe(ApiAuthClass.SESSION);
    expect(classifyRoute("/member-evil")).toBe(ApiAuthClass.SESSION);
  });
  test("accepts only direct or configured origins behind a proxy", () => {
    process.env.NEXTAUTH_URL = "https://gymos.example";
    expect(
      sameOrigin(
        new NextRequest("http://127.0.0.1/api/member/session", {
          headers: { origin: "https://gymos.example" },
        }),
      ),
    ).toBe(true);
    expect(
      sameOrigin(
        new NextRequest("http://127.0.0.1/api/member/session", {
          headers: {
            origin: "https://attacker.example",
            "x-forwarded-host": "attacker.example",
          },
        }),
      ),
    ).toBe(false);
  });
});
