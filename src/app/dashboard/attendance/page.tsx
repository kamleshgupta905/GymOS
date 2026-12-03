"use client";

import { useCallback, useEffect, useState } from "react";
import { todayIST } from "@/lib/date-only";
import { GymAttendanceQr } from "@/components/attendance/gym-attendance-qr";
import { QRAttendance } from "@/components/attendance/qr-attendance";
import { WalkInVisitsPanel } from "@/components/attendance/walk-in-visits-panel";
import { AttendanceHeatmap } from "@/components/analytics/AttendanceHeatmap";
import { ActiveTrialsPanel } from "@/components/trials/ActiveTrialsPanel";
import { OffersPanel } from "@/components/offers/OffersPanel";
import { createLogger } from "@/lib/logger";
import type { FreeTrialVisitDto } from "@/lib/free-trial-visit-api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DashboardPageHeader } from "@/components/dashboard/dashboard-page-header";
import { StatCard } from "@/components/dashboard/stat-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SelectNative } from "@/components/ui/select-native";
import { LogIn, UserCheck, QrCode } from "lucide-react";

const logger = createLogger("dashboard-attendance");

interface Member {
  id: string;
  name: string;
  phone: string;
  status: string;
}

interface Attendance {
  id: string;
  checkIn: string;
  checkOut: string | null;
  method: string;
  member: {
    id: string;
    name: string;
    phone: string;
  };
}

export default function AttendancePage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [memberTotal, setMemberTotal] = useState(0);
  const [attendanceStatus, setAttendanceStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [showTools, setShowTools] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [memberError, setMemberError] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState<string>("");
  const selectedMember = members.find(
    (member) => member.id === selectedMemberId,
  );
  const [todayAttendance, setTodayAttendance] = useState<Attendance[]>([]);
  const [walkInVisits, setWalkInVisits] = useState<FreeTrialVisitDto[]>([]);
  const [loadingWalkIns, setLoadingWalkIns] = useState(true);
  const [loading, setLoading] = useState(true);

  const todayYmd = todayIST().toISOString().split("T")[0];

  const fetchWalkInVisits = useCallback(async () => {
    setLoadingWalkIns(true);
    try {
      const response = await fetch(`/api/free-trial-visits?date=${todayYmd}`);
      if (response.ok) {
        const raw = await response.json();
        const payload = raw?.data ?? raw;
        setWalkInVisits(payload.visits ?? []);
      }
    } catch (error) {
      logger.error("Error fetching walk-in visits:", error as Error);
    } finally {
      setLoadingWalkIns(false);
    }
  }, [todayYmd]);

  useEffect(() => {
    fetchTodayAttendance();
    if (showTools) void fetchWalkInVisits();
  }, [fetchWalkInVisits, showTools]);

  useEffect(() => {
    if (!showTools) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setMemberError(false);
      try {
        const params = new URLSearchParams({ status: "ACTIVE", limit: "100" });
        if (memberSearch.trim()) params.set("search", memberSearch.trim());
        const response = await fetch(`/api/members?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Could not load members");
        const data = await response.json();
        if (controller.signal.aborted) return;
        setMembers(data.members ?? []);
        setMemberTotal(data.pagination?.total ?? data.members?.length ?? 0);
      } catch {
        if (!controller.signal.aborted) setMemberError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [memberSearch, showTools]);

  const fetchTodayAttendance = async () => {
    try {
      const today = todayIST().toISOString().split("T")[0];
      const response = await fetch(`/api/attendance?date=${today}`);
      if (!response.ok) throw new Error("Could not load attendance");
      const data = await response.json();
      const payload = data.data ?? data;
      setTodayAttendance(
        (payload.attendance || [])
          .map((row: Attendance & { Member?: Attendance["member"] }) => ({
            ...row,
            member: row.member ?? row.Member,
          }))
          .filter((row: Attendance) => row.member),
      );
      setAttendanceStatus("ready");
    } catch (error) {
      setAttendanceStatus("error");
      logger.error("Error fetching attendance:", error as Error);
    }
  };

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void fetchTodayAttendance();
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const formatAttendanceDate = (dateString: string) =>
    new Intl.DateTimeFormat("en-IN", {
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }).format(new Date(dateString));

  const qrScans = todayAttendance.filter((a) => a.method === "QR_CODE").length;
  const currentlyIn = todayAttendance.filter((a) => !a.checkOut).length;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <DashboardPageHeader title="Attendance" />

      <div className="grid grid-cols-3 gap-2">
        <StatCard
          compact
          title="Check-ins"
          value={
            attendanceStatus === "ready" ? String(todayAttendance.length) : "—"
          }
          icon={LogIn}
        />
        <StatCard
          compact
          title="Inside"
          value={attendanceStatus === "ready" ? String(currentlyIn) : "—"}
          icon={UserCheck}
          variant="success"
        />
        <StatCard
          compact
          title="QR scans"
          value={attendanceStatus === "ready" ? String(qrScans) : "—"}
          icon={QrCode}
        />
      </div>

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <GymAttendanceQr />
        <div>
          <Card className="gap-3 py-4">
            <CardHeader>
              <CardTitle className="text-lg">Today&apos;s attendance</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {attendanceStatus === "error" && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/30 p-3 text-sm"
                >
                  Could not load check-ins.
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void fetchTodayAttendance()}
                  >
                    Try again
                  </Button>
                </div>
              )}
              <div className="max-h-[600px] space-y-2 overflow-y-auto">
                {attendanceStatus === "loading" ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Loading check-ins…
                  </p>
                ) : attendanceStatus === "ready" &&
                  todayAttendance.length === 0 ? (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    No attendance records yet
                  </p>
                ) : (
                  todayAttendance.map((attendance) => (
                    <div
                      key={attendance.id}
                      className="rounded-lg border border-border bg-card p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-foreground">
                            {attendance.member.name}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {attendance.member.phone}
                          </div>
                        </div>
                        <div className="text-right text-xs">
                          <div className="font-semibold text-green-600 dark:text-green-400">
                            ✓ {formatAttendanceDate(attendance.checkIn)}
                          </div>
                          {attendance.checkOut && (
                            <div className="text-muted-foreground">
                              ← {formatAttendanceDate(attendance.checkOut)}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="mt-2">
                        <span className="rounded bg-muted px-2 py-1 text-xs text-foreground">
                          {attendance.method.replace("_", " ")}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
      <details
        className="rounded-xl border bg-card"
        onToggle={(event) => setShowTools(event.currentTarget.open)}
      >
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
          Walk-ins & attendance tools
        </summary>
        {showTools && (
          <div className="grid gap-3 border-t p-3 lg:grid-cols-2">
            <Card>
              <CardContent className="pt-6">
                <label
                  htmlFor="attendance-member-search"
                  className="mb-2 block text-sm font-medium text-foreground"
                >
                  Find a member for a personal QR
                </label>
                <Input
                  id="attendance-member-search"
                  value={memberSearch}
                  onChange={(event) => {
                    setSelectedMemberId("");
                    setMemberSearch(event.target.value);
                  }}
                  placeholder="Search name or phone"
                  className="mb-2"
                />
                {memberError && (
                  <p role="alert" className="mb-2 text-sm text-destructive">
                    Could not load members. Try searching again.
                  </p>
                )}
                <SelectNative
                  aria-label="Choose member"
                  value={selectedMemberId}
                  onChange={(e) => setSelectedMemberId(e.target.value)}
                  disabled={loading || memberError}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">
                    {loading
                      ? "Loading…"
                      : members.length
                        ? "Choose a member…"
                        : "No members found"}
                  </option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name} — {member.phone}
                    </option>
                  ))}
                </SelectNative>
                {memberTotal > members.length && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Search to find more members.
                  </p>
                )}
              </CardContent>
            </Card>

            <QRAttendance
              key={selectedMemberId}
              memberId={selectedMember?.id}
              memberName={selectedMember?.name}
              onRecorded={() => void fetchTodayAttendance()}
            />

            <WalkInVisitsPanel
              visitDate={todayYmd}
              visits={walkInVisits}
              loadingVisits={loadingWalkIns}
              onRecordsChanged={() => void fetchWalkInVisits()}
            />
            <ActiveTrialsPanel />
            <OffersPanel />
            <AttendanceHeatmap />
          </div>
        )}
      </details>
    </div>
  );
}
