CREATE UNIQUE INDEX "Attendance_id_gymId_memberId_key" ON "Attendance"("id", "gymId", "memberId");
CREATE TABLE "MemberAttendanceRequest" (
  "gymId" UUID NOT NULL,
  "memberId" TEXT NOT NULL,
  "requestId" UUID NOT NULL,
  "attendanceId" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "response" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MemberAttendanceRequest_pkey" PRIMARY KEY ("gymId", "memberId", "requestId"),
  CONSTRAINT "MemberAttendanceRequest_attendanceId_gymId_memberId_fkey" FOREIGN KEY ("attendanceId", "gymId", "memberId") REFERENCES "Attendance"("id", "gymId", "memberId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MemberAttendanceRequest_createdAt_idx" ON "MemberAttendanceRequest"("createdAt");
REVOKE ALL PRIVILEGES ON TABLE "MemberAttendanceRequest" FROM PUBLIC;
DO $$ DECLARE r TEXT; BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE "MemberAttendanceRequest" FROM %I', r);
  END LOOP;
END $$;
