"use client";

import { useState, useEffect, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, User, CreditCard, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { createLogger } from "@/lib/logger";
import { triggerMemberUpdate } from "@/lib/sidebar-events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SelectNative } from "@/components/ui/select-native";
import { CheckboxInput } from "@/components/ui/checkbox-input";
import {
  WorkspaceUpgradeNotice,
  extractApiError,
  useWorkspaceAccess,
} from "@/components/saas/WorkspaceUpgradeNotice";

const logger = createLogger("dashboard-members");

interface Plan {
  id: string;
  name: string;
  durationDays: number;
  price: string | number;
  description: string | null;
}

export default function NewMemberPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-muted-foreground">Loading…</div>}>
      <NewMemberForm />
    </Suspense>
  );
}

function NewMemberForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const leadId = searchParams.get("leadId");
  const workspaceAccess = useWorkspaceAccess();
  const [loading, setLoading] = useState(false);
  const [blockedState, setBlockedState] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorCode, setSubmitErrorCode] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const untouchedDefaultsRef = useRef<{
    admissionFee: boolean;
    personalTrainingFee: boolean;
  }>({
    admissionFee: true,
    personalTrainingFee: true,
  });
  const [formData, setFormData] = useState({
    name: "",
    phone: "",
    gender: "",
    dateOfBirth: "",
    address: "",
    emergencyContact: "",
    planId: "",
    startDate: new Date().toISOString().split("T")[0],
    amount: "",
    paymentMethod: "UPI",
    paymentReference: "",
    // Payment details
    packageDuration: "",
    isPersonalTrainer: false,
    friendsFamilyDiscount: false,
    monthlyRate: "",
    studentOrGymfloPlan: false,
    specialOccasion: "",
    // Admission fees (default values from March 10, 2026)
    admissionFee: "800",
    personalTrainingFee: "0",
  });

  useEffect(() => {
    fetchPlans();
    const name = searchParams.get("name");
    const phone = searchParams.get("phone");
    if (name || phone) {
      setFormData((prev) => ({
        ...prev,
        ...(name ? { name } : {}),
        ...(phone ? { phone } : {}),
      }));
    }
  }, [searchParams]);

  const fetchPlans = async () => {
    try {
      const response = await fetch("/api/plans");
      const data = await response.json();
      setPlans(Array.isArray(data) ? data : []);
    } catch (error) {
      logger.error("Error fetching plans:", error as Error);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setSubmitError(null);
    setSubmitErrorCode(null);

    try {
      const response = await fetch("/api/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(formData),
      });

      if (response.ok) {
        const result = await response.json();
        const created = result?.data ?? result;
        if (leadId) {
          await fetch(`/api/leads/${leadId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "CONVERTED", convertedMemberId: created.id }),
          }).catch(() => {});
        }
        triggerMemberUpdate();
        toast.success(`${created.name ?? "Member"} added successfully!`);
        router.push(`/dashboard/members/${created.id}`);
      } else {
        const raw = await response.json().catch(() => ({}));
        const parsed = extractApiError(raw, "Failed to create member", response.status);
        if (parsed.blockedState) {
          setBlockedState(parsed.blockedState);
        }
        setSubmitError(parsed.message);
        setSubmitErrorCode(parsed.code);
        toast.error(parsed.message);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } catch (error) {
      logger.error("Error creating member:", error as Error);
      const msg = "Could not create member. Please check your connection and try again.";
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handlePlanChange = (planId: string) => {
    setFormData({ ...formData, planId });
    const plan = plans.find((p) => p.id === planId);
    if (plan) {
      setFormData((prev) => ({ ...prev, planId, amount: String(plan.price) }));
    }
  };

  const handlePersonalTrainerChange = (checked: boolean) => {
    untouchedDefaultsRef.current.personalTrainingFee = true;
    setFormData({
      ...formData,
      isPersonalTrainer: checked,
      personalTrainingFee: checked ? "2000" : "0",
    });
  };

  const handleDefaultNumericKeyDown = (
    field: "admissionFee" | "personalTrainingFee",
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (!untouchedDefaultsRef.current[field]) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      untouchedDefaultsRef.current[field] = false;
      setFormData((prev) => ({ ...prev, [field]: "" }));
      return;
    }

    if (/^[0-9.]$/.test(e.key)) {
      e.preventDefault();
      untouchedDefaultsRef.current[field] = false;
      setFormData((prev) => ({ ...prev, [field]: e.key === "." ? "0." : e.key }));
    }
  };

  const handleDefaultNumericChange = (
    field: "admissionFee" | "personalTrainingFee",
    defaultValue: string,
    rawValue: string
  ) => {
    if (untouchedDefaultsRef.current[field]) {
      untouchedDefaultsRef.current[field] = false;
      let cleaned = rawValue;
      if (rawValue.length > defaultValue.length) {
        if (rawValue.startsWith(defaultValue)) {
          cleaned = rawValue.slice(defaultValue.length);
        } else if (rawValue.endsWith(defaultValue)) {
          cleaned = rawValue.slice(0, rawValue.length - defaultValue.length);
        }
      }
      setFormData((prev) => ({ ...prev, [field]: cleaned }));
      return;
    }
    setFormData((prev) => ({ ...prev, [field]: rawValue }));
  };

  const calculateTotalAmount = () => {
    const planAmount = parseFloat(formData.amount) || 0;
    const admissionFee = parseFloat(formData.admissionFee) || 0;
    const ptFee = parseFloat(formData.personalTrainingFee) || 0;
    return planAmount + admissionFee + ptFee;
  };

  const upgradeState =
    blockedState ??
    (workspaceAccess.loaded && !workspaceAccess.canMutateWorkspace
      ? workspaceAccess.state
      : null);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link
          href="/dashboard/members"
          className="p-2 hover:bg-muted100 rounded-lg transition-colors"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Add New Member</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Fill in the member details and select a membership plan
          </p>
        </div>
      </div>

      <WorkspaceUpgradeNotice state={upgradeState} />

      {submitError && !upgradeState && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{submitError}</span>
          {submitErrorCode === "PLAN_LIMIT_EXCEEDED" && (
            <Link
              href="/dashboard/billing"
              className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 transition-colors"
            >
              Upgrade Plan →
            </Link>
          )}
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} autoComplete="off" className="space-y-6">
        {/* Personal Information */}
        <div className="bg-card rounded-xl shadow-sm p-6 border border-border">
          <div className="flex items-center gap-2.5 mb-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <User className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Personal Information
              </h2>
              <p className="text-xs text-muted-foreground">
                Basic contact and profile details for the new member
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Full Name *
              </label>
              <Input
                type="text"
                name="member_full_name"
                autoComplete="off"
                required
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                placeholder="John Doe"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Phone Number *
              </label>
              <Input
                type="tel"
                name="member_phone_number"
                autoComplete="off"
                required
                value={formData.phone}
                onChange={(e) =>
                  setFormData({ ...formData, phone: e.target.value })
                }
                placeholder="+91 98765 43210"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Gender
              </label>
              <SelectNative
                value={formData.gender}
                onChange={(e) =>
                  setFormData({ ...formData, gender: e.target.value })
                }
              >
                <option value="">Select Gender</option>
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
              </SelectNative>
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Date of Birth
              </label>
              <Input
                type="date"
                value={formData.dateOfBirth}
                onChange={(e) =>
                  setFormData({ ...formData, dateOfBirth: e.target.value })
                }
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Emergency Contact
              </label>
              <Input
                type="tel"
                name="member_emergency_contact"
                autoComplete="off"
                value={formData.emergencyContact}
                onChange={(e) =>
                  setFormData({ ...formData, emergencyContact: e.target.value })
                }
                placeholder="+91 98765 43210"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Address
              </label>
              <Textarea
                name="member_street_address"
                autoComplete="off"
                value={formData.address}
                onChange={(e) =>
                  setFormData({ ...formData, address: e.target.value })
                }
                rows={3}
                placeholder="Full address"
              />
            </div>
          </div>
        </div>

        {/* Membership Plan */}
        <div className="bg-card rounded-xl shadow-sm p-6 border border-border">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <CreditCard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Membership Plan
              </h2>
              <p className="text-xs text-muted-foreground">
                Plan is auto-assigned from the total paid amount at admission.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Reference Plan (optional)
              </label>
              <SelectNative
                value={formData.planId}
                onChange={(e) => handlePlanChange(e.target.value)}
              >
                <option value="">Choose a plan</option>
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id}>
                    {plan.name} - ₹{plan.price} ({plan.durationDays} days)
                  </option>
                ))}
              </SelectNative>
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Start Date *
              </label>
              <Input
                type="date"
                required
                value={formData.startDate}
                onChange={(e) =>
                  setFormData({ ...formData, startDate: e.target.value })
                }
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Plan Amount *
              </label>
              <Input
                type="number"
                required
                value={formData.amount}
                onChange={(e) =>
                  setFormData({ ...formData, amount: e.target.value })
                }
                placeholder="0"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Admission Fee *
              </label>
              <Input
                type="number"
                required
                value={formData.admissionFee}
                onKeyDown={(e) => handleDefaultNumericKeyDown("admissionFee", e)}
                onChange={(e) =>
                  handleDefaultNumericChange("admissionFee", "800", e.target.value)
                }
                placeholder="800"
              />
              <p className="text-xs text-muted-foreground mt-1">Default: ₹800 — clears automatically when you type</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Personal Training Fee
              </label>
              <Input
                type="number"
                value={formData.personalTrainingFee}
                onKeyDown={(e) => handleDefaultNumericKeyDown("personalTrainingFee", e)}
                onChange={(e) =>
                  handleDefaultNumericChange(
                    "personalTrainingFee",
                    formData.isPersonalTrainer ? "2000" : "0",
                    e.target.value
                  )
                }
                placeholder="0"
                disabled={!formData.isPersonalTrainer}
              />
              <p className="text-xs text-muted-foreground mt-1">Default: ₹2,000 when PT is selected</p>
            </div>

            <div className="md:col-span-2">
              <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-foreground">Total Amount:</span>
                  <span className="text-2xl font-bold font-mono text-emerald-500">
                    ₹{calculateTotalAmount().toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="mt-2 text-xs text-muted-foreground space-y-1">
                  <div className="flex justify-between">
                    <span>Plan Amount:</span>
                    <span className="font-mono">₹{(parseFloat(formData.amount) || 0).toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Admission Fee:</span>
                    <span className="font-mono">₹{(parseFloat(formData.admissionFee) || 0).toLocaleString('en-IN')}</span>
                  </div>
                  {formData.isPersonalTrainer && (
                    <div className="flex justify-between">
                      <span>Personal Training:</span>
                      <span className="font-mono">₹{(parseFloat(formData.personalTrainingFee) || 0).toLocaleString('en-IN')}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Payment Method *
              </label>
              <SelectNative
                required
                value={formData.paymentMethod}
                onChange={(e) =>
                  setFormData({ ...formData, paymentMethod: e.target.value })
                }
              >
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="OTHER">Other</option>
              </SelectNative>
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Payment Reference (UPI Transaction ID, etc.)
              </label>
              <Input
                type="text"
                autoComplete="off"
                value={formData.paymentReference}
                onChange={(e) =>
                  setFormData({ ...formData, paymentReference: e.target.value })
                }
                placeholder="Transaction ID or reference number"
              />
            </div>
          </div>
        </div>

        {/* Payment Details */}
        <div className="bg-card rounded-xl shadow-sm p-6 border border-border">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <SlidersHorizontal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Payment Details
              </h2>
              <p className="text-xs text-muted-foreground">
                Add special payment information for accurate tracking
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Package Duration
              </label>
              <SelectNative
                value={formData.packageDuration}
                onChange={(e) =>
                  setFormData({ ...formData, packageDuration: e.target.value })
                }
              >
                <option value="">Select Duration</option>
                <option value="monthly">Monthly</option>
                <option value="3 months">3 Months</option>
                <option value="6 months">6 Months</option>
                <option value="yearly">Yearly</option>
              </SelectNative>
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Monthly Rate (if different)
              </label>
              <Input
                type="number"
                value={formData.monthlyRate}
                onChange={(e) =>
                  setFormData({ ...formData, monthlyRate: e.target.value })
                }
                placeholder="e.g., 699, 799"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Special Occasion Offer
              </label>
              <SelectNative
                value={formData.specialOccasion}
                onChange={(e) =>
                  setFormData({ ...formData, specialOccasion: e.target.value })
                }
              >
                <option value="">None</option>
                <option value="Durga Puja">Durga Puja</option>
                <option value="Kartik Puja">Kartik Puja</option>
                <option value="Valentine's Day">Valentine&apos;s Day</option>
                <option value="Women's Day">Women&apos;s Day</option>
                <option value="Winter Offer">Winter Offer</option>
              </SelectNative>
            </div>

            <div className="space-y-3">
              <label className="block text-sm font-medium text-foreground mb-1.5">
                Additional Options
              </label>
              <div className="space-y-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <CheckboxInput
                    checked={formData.isPersonalTrainer}
                    onChange={(e) => handlePersonalTrainerChange(e.target.checked)}
                    className="w-4 h-4 rounded border-input text-emerald-500 accent-emerald-500 focus:ring-emerald-500"
                  />
                  <span className="text-sm text-foreground font-medium">
                    Personal Trainer (PT) - ₹2,000
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <CheckboxInput
                    checked={formData.friendsFamilyDiscount}
                    onChange={(e) =>
                      setFormData({ ...formData, friendsFamilyDiscount: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-input text-emerald-500 accent-emerald-500 focus:ring-emerald-500"
                  />
                  <span className="text-sm text-foreground font-medium">Friends & Family Discount</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <CheckboxInput
                    checked={formData.studentOrGymfloPlan}
                    onChange={(e) =>
                      setFormData({ ...formData, studentOrGymfloPlan: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-input text-emerald-500 accent-emerald-500 focus:ring-emerald-500"
                  />
                  <span className="text-sm text-foreground font-medium">Student / GymOS Plan (2 people)</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/dashboard/members"
            className="inline-flex items-center justify-center px-5 py-2.5 border border-border rounded-lg hover:bg-muted transition-colors text-sm font-medium"
          >
            Cancel
          </Link>
          {upgradeState === "TRIAL_EXPIRED" || upgradeState === "SUBSCRIPTION_EXPIRED" ? (
            <Link
              href="/dashboard/billing"
              className="inline-flex items-center justify-center px-6 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors text-sm font-semibold"
            >
              Take Subscription to Add Member
            </Link>
          ) : null}
          <Button
            type="submit"
            disabled={loading || (workspaceAccess.loaded && !workspaceAccess.canMutateWorkspace)}
            className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed font-semibold"
          >
            {loading ? "Creating..." : "Create Member"}
          </Button>
        </div>
      </form>
    </div>
  );
}
