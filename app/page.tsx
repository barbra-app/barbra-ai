import { Suspense } from "react";
import { IntelligenceDashboard } from "@/components/dashboard/intelligence-dashboard";
import { IntelligenceDashboardSkeleton } from "@/components/dashboard/intelligence-dashboard-skeleton";
import { AuthGate } from "@/components/auth/auth-gate";

export default function Home() {
  return (
    <Suspense fallback={<IntelligenceDashboardSkeleton />}>
      <AuthGate><IntelligenceDashboard /></AuthGate>
    </Suspense>
  );
}
