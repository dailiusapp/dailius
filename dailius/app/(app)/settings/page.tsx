import type { Metadata } from "next";
import { requireUser } from "@/features/auth/services/requireUser";
import { DashboardCard } from "@/features/dashboard/components/DashboardCard";
import { ChangePasswordForm } from "@/features/settings/components/ChangePasswordForm";
import { AvailabilityForm } from "@/features/settings/components/AvailabilityForm";
import { DeleteAccountRequest } from "@/features/settings/components/DeleteAccountRequest";
import { PlanningRulesForm } from "@/features/settings/components/PlanningRulesForm";
import { getPlanningRules } from "@/features/settings/services/planningRules";
import { getAvailability } from "@/features/settings/services/getAvailability";

export const metadata: Metadata = { title: "Settings — Dailius" };

export default async function SettingsPage() {
  const user = await requireUser();
  const [availability, rules] = await Promise.all([getAvailability(user.id), getPlanningRules()]);

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-10 sm:px-8 lg:px-12">
      <h1 className="text-2xl font-semibold text-navy">Settings</h1>
      <p className="mt-1 text-sm text-gray-500">Manage your account security and data.</p>

      <div className="mt-8 space-y-6">
        <DashboardCard title="Availability">
          <p className="mb-4 text-sm text-gray-500">
            When you&apos;re usually free for flexible activities. The planner can only schedule during the
            windows you enable here.
          </p>
          <AvailabilityForm initialAvailability={availability} />
        </DashboardCard>

        <DashboardCard title="Scheduling rules"><PlanningRulesForm initial={rules}/></DashboardCard>

        <DashboardCard title="Change Password">
          <ChangePasswordForm />
        </DashboardCard>

        <DashboardCard title="Danger Zone">
          <DeleteAccountRequest />
        </DashboardCard>
      </div>
    </div>
  );
}
