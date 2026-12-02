import { createHmac } from "crypto";
import { signMemberSession, verifyMemberSession } from "../member-session";

describe("member session expiry", () => {
  beforeEach(() => { process.env.MEMBER_SESSION_SECRET = "test-secret"; delete process.env.NEXTAUTH_SECRET; });
  test("accepts a valid session and rejects tampering", () => {
    const token = signMemberSession("member-a", "gym-a");
    expect(verifyMemberSession(token)).toEqual({ memberId: "member-a", gymId: "gym-a" });
    expect(verifyMemberSession(token.replace("gym-a", "gym-b"))).toBeNull();
  });
  test.each(["NaN", "Infinity", "0", "-1", "999999999999999999999"])('rejects signed invalid expiry %s', (expiry) => {
    const payload = `member-a:gym-a:${expiry}`;
    const sig = createHmac("sha256", "test-secret").update(payload).digest("hex");
    expect(verifyMemberSession(`${payload}:${sig}`)).toBeNull();
  });
});
