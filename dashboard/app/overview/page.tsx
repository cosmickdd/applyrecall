'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import TopBar from '@/components/TopBar';
import FollowUpModal from '@/components/FollowUpModal';
import FernlyDashboard from '@/components/ui/fernly-project-dashboard';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function OverviewPage() {
  const router = useRouter();
  const { user, profile } = useAuth();
  const [summary, setSummary] = useState<any>(null);
  const [applications, setApplications] = useState<any[]>([]);
  const [steps, setSteps] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAppForFollowup, setSelectedAppForFollowup] = useState<{
    application: any;
    stepId?: string | null;
  } | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [summaryRes, appsRes, queueRes, activityRes] = await Promise.all([
        api.getSummary(),
        api.getApplications({ sort: 'newest' }),
        api.getOutreach(),
        api.getActivity(),
      ]);
      setSummary(summaryRes);
      setApplications(appsRes || []);
      setSteps(queueRes || []);
      setActivity(activityRes || []);
    } catch (e: any) {
      setError(e?.message || 'Could not reach ApplyRecall. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const snoozeStep = async (step: any) => {
    try {
      await api.snoozeOutreach(step.id, 3);
      setSteps((prev) => prev.filter((item) => item.id !== step.id));
    } catch (e: any) {
      setError(e?.message || 'Could not snooze that follow-up.');
    }
  };

  const handleCreateApplication = async (data: {
    company: string;
    position: string;
    status: string;
  }) => {
    await api.createApplication(data);
    await loadData();
  };

  const displayName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    (user?.email ? user.email.split('@')[0] : 'Alex Morgan');
  const displayEmail = profile?.email || user?.email || undefined;

  return (
    <>
      <TopBar title="Overview" />

      <FernlyDashboard
        embedded
        accent="#2142E7"
        workspaceName="ApplyRecall"
        userName={displayName}
        userEmail={displayEmail}
        liveSummary={summary}
        liveApplications={applications}
        liveOutreachSteps={steps}
        liveActivity={activity}
        loading={loading}
        error={error}
        onRetry={loadData}
        onOpenFollowUp={setSelectedAppForFollowup}
        onSnoozeStep={snoozeStep}
        onCreateApplication={handleCreateApplication}
        onNavigate={(path) => router.push(path)}
      />

      {selectedAppForFollowup && (
        <FollowUpModal
          application={selectedAppForFollowup.application}
          stepId={selectedAppForFollowup.stepId}
          onClose={() => setSelectedAppForFollowup(null)}
          onSent={() => {
            setSelectedAppForFollowup(null);
            loadData();
          }}
        />
      )}
    </>
  );
}
