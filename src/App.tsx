import { useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { HomeView } from './components/HomeView';
import { EvaluationWizard } from './components/EvaluationWizard';
import { ReportView } from './components/ReportView';
import { MyEvaluationsView } from './components/MyEvaluationsView';
import { ProfileView } from './components/ProfileView';
import { LetterStudioView } from './components/LetterStudioView';
import { CourseFinderView } from './components/CourseFinderView';
import { createSampleReport } from './data/sampleTranscripts';
import {
  attachQueuedUniversitiesToReport,
  buildEvaluationReportFromBatchFinderHandoff,
  normalizeCountryForShortlist,
} from './utils/courseFinderEngine';
import { recalculateEvaluation } from './utils/evaluationMath';
import {
  DEFAULT_PROFILE,
  deleteEvaluationFromStorage,
  loadProfileSettings,
  loadSavedEvaluations,
  saveEvaluationToStorage,
  saveProfileSettings,
} from './utils/storage';
import type {
  ActiveRoute,
  EvaluationReport,
  EvaluationWizardConfig,
  ProfileSettings,
  ServiceType,
} from './types/evaluation';
import type {
  BatchShortlistHandoffPayload,
  CourseFinderUploadedFile,
  QueuedShortlistUniversity,
} from './types/courseFinder';

export default function App() {
  const [activeRoute, setActiveRoute] = useState<ActiveRoute>('home');
  const [selectedService, setSelectedService] =
    useState<ServiceType>('course-by-course');
  const [currentReport, setCurrentReport] = useState<EvaluationReport | null>(null);
  const [savedEvaluations, setSavedEvaluations] = useState<EvaluationReport[]>(() =>
    loadSavedEvaluations(),
  );
  const [profile, setProfile] = useState<ProfileSettings>(() =>
    loadProfileSettings(),
  );

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [studioAutoDemo, setStudioAutoDemo] = useState(false);
  const [finderAutoDemo, setFinderAutoDemo] = useState<boolean | 'transcript' | 'cv-only'>(false);
  const [reportInitialJump, setReportInitialJump] = useState<'report' | 'shortlist'>('report');
  const [autoAuditTriggerId, setAutoAuditTriggerId] = useState<number>(0);

  // Course Finder -> Evaluation Pillar carry-over state (Case A raw file / Case B CV-only queue)
  const [pendingShortlistQueue, setPendingShortlistQueue] = useState<QueuedShortlistUniversity[]>(
    [],
  );
  const [pendingTranscriptFiles, setPendingTranscriptFiles] = useState<
    CourseFinderUploadedFile[]
  >([]);
  const [autoStartWizardEval, setAutoStartWizardEval] = useState<boolean>(false);

  // Keep browser title synced and support ?autostart=1 / ?studioDemo=1 / ?finderDemo=1 / ?finderCvDemo=1
  useEffect(() => {
    document.title = 'Zynome Scholar — Academic Credential & Admission Intelligence';
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const sample = createSampleReport('course-by-course');
      setCurrentReport(sample);
      setReportInitialJump('report');
      setActiveRoute('report');
    } else if (params.get('studioDemo') === '1') {
      setStudioAutoDemo(true);
      setActiveRoute('letter-studio');
    } else if (params.get('finderCvDemo') === '1') {
      setFinderAutoDemo('cv-only');
      setActiveRoute('course-finder');
    } else if (params.get('finderDemo') === '1') {
      setFinderAutoDemo('transcript');
      setActiveRoute('course-finder');
    }
  }, []);

  const handleSelectService = (service: ServiceType) => {
    setSelectedService(service);
    setPendingShortlistQueue([]);
    setPendingTranscriptFiles([]);
    setAutoStartWizardEval(false);
    setActiveRoute('wizard');
  };

  const finalizeWizardReportWithQueue = (report: EvaluationReport) => {
    if (pendingShortlistQueue.length > 0) {
      const enriched = attachQueuedUniversitiesToReport(report, pendingShortlistQueue);
      setCurrentReport(enriched);
      setPendingShortlistQueue([]);
      setPendingTranscriptFiles([]);
      setAutoStartWizardEval(false);
      setReportInitialJump('shortlist');
      setAutoAuditTriggerId((n) => n + 1);
      setActiveRoute('report');
      return;
    }
    setCurrentReport(report);
    setReportInitialJump('report');
    setActiveRoute('report');
  };

  const handleLoadSampleTranscript = (
    overrideConfig?: EvaluationWizardConfig,
    applyPendingQueue = false,
  ) => {
    const baseSample = createSampleReport(
      overrideConfig?.serviceType ?? 'course-by-course',
    );
    const customized = overrideConfig
      ? recalculateEvaluation(
          {
            ...baseSample,
            serviceType: overrideConfig.serviceType,
            targetCountry: overrideConfig.targetCountry,
            credentialLevel: overrideConfig.credentialLevel,
            durationYears: overrideConfig.durationYears,
            hasManualEdits: false,
          },
          { scaleToBenchmark: true },
        )
      : baseSample;

    if (applyPendingQueue && pendingShortlistQueue.length > 0) {
      finalizeWizardReportWithQueue(customized);
      return;
    }

    setCurrentReport(customized);
    setReportInitialJump('report');
    setActiveRoute('report');
  };

  const handleWizardComplete = (report: EvaluationReport) => {
    finalizeWizardReportWithQueue(report);
  };

  const handleSaveReport = (report: EvaluationReport) => {
    const updated = saveEvaluationToStorage(report);
    setSavedEvaluations(updated);
  };

  const handleUpdateCurrentReport = (updated: EvaluationReport) => {
    setCurrentReport(updated);
    setSavedEvaluations((prev) => {
      if (!prev.some((item) => item.id === updated.id)) return prev;
      return saveEvaluationToStorage(updated);
    });
  };

  const handleDeleteReport = (id: string) => {
    const updated = deleteEvaluationFromStorage(id);
    setSavedEvaluations(updated);
    if (currentReport?.id === id) {
      setCurrentReport(null);
      if (activeRoute === 'report') {
        setActiveRoute('my-evaluations');
      }
    }
  };

  const handleViewSavedReport = (report: EvaluationReport) => {
    setCurrentReport(
      recalculateEvaluation(report, {
        scaleToBenchmark: !report.hasManualEdits,
      }),
    );
    setActiveRoute('report');
  };

  const handleSaveProfile = (next: ProfileSettings) => {
    const saved = saveProfileSettings(next || DEFAULT_PROFILE);
    setProfile(saved);
  };

  const handleProceedToEctsVerification = (handoff: BatchShortlistHandoffPayload) => {
    if (handoff.mode === 'transcript-ready') {
      const nextReport = buildEvaluationReportFromBatchFinderHandoff(
        handoff,
        savedEvaluations,
      );
      setCurrentReport(nextReport);
      if (savedEvaluations.some((ev) => ev.id === nextReport.id)) {
        const updatedList = saveEvaluationToStorage(nextReport);
        setSavedEvaluations(updatedList);
      }
      setPendingShortlistQueue([]);
      setPendingTranscriptFiles([]);
      setAutoStartWizardEval(false);
      setReportInitialJump('shortlist');
      setAutoAuditTriggerId((n) => n + 1);
      setActiveRoute('report');
      return;
    }

    const carriedFiles =
      Array.isArray(handoff.uploadedTranscriptFiles) && handoff.uploadedTranscriptFiles.length > 0
        ? handoff.uploadedTranscriptFiles
        : handoff.uploadedTranscriptFile
          ? [handoff.uploadedTranscriptFile]
          : [];

    if (handoff.mode === 'raw-transcript-file' && carriedFiles.length > 0) {
      setPendingShortlistQueue(handoff.universities);
      setPendingTranscriptFiles(carriedFiles);
      setAutoStartWizardEval(true);
      setSelectedService('course-by-course');
      setActiveRoute('wizard');
      return;
    }

    // Case B: CV-Only uploaded — queue selected universities and open Evaluation workspace with banner
    setPendingShortlistQueue(handoff.universities);
    setPendingTranscriptFiles([]);
    setAutoStartWizardEval(false);
    setSelectedService('course-by-course');
    setActiveRoute('wizard');
  };

  const isCurrentReportSaved = currentReport
    ? savedEvaluations.some((item) => item.id === currentReport.id)
    : false;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeRoute={activeRoute}
        onNavigate={(route) => setActiveRoute(route)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        savedCount={savedEvaluations.length}
        profile={profile}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopHeader
          activeRoute={activeRoute}
          reportTitle={currentReport?.studentName}
          onToggleMobileMenu={() => setMobileMenuOpen((o) => !o)}
          onToggleDesktopCollapse={() => setSidebarCollapsed((c) => !c)}
          onLoadSampleTranscript={() => handleLoadSampleTranscript()}
          onNavigateHome={() => setActiveRoute('home')}
        />

        <main className="flex-1">
          {activeRoute === 'home' && (
            <HomeView
              onSelectService={handleSelectService}
              onOpenLetterStudio={() => {
                setStudioAutoDemo(false);
                setActiveRoute('letter-studio');
              }}
              onOpenCourseFinder={() => {
                setFinderAutoDemo(false);
                setActiveRoute('course-finder');
              }}
            />
          )}

          {activeRoute === 'letter-studio' && (
            <LetterStudioView
              savedEvaluations={savedEvaluations}
              autoLoadDemo={studioAutoDemo}
              onBackHome={() => setActiveRoute('home')}
            />
          )}

          {activeRoute === 'course-finder' && (
            <CourseFinderView
              savedEvaluations={savedEvaluations}
              profile={profile}
              autoLoadDemo={finderAutoDemo}
              onBackHome={() => setActiveRoute('home')}
              onProceedToEctsVerification={handleProceedToEctsVerification}
            />
          )}

          {activeRoute === 'wizard' && (
            <EvaluationWizard
              key={`wizard-${pendingShortlistQueue.length}-${pendingTranscriptFiles.map((f) => f.id).join(',') || 'none'}`}
              initialService={selectedService}
              queuedUniversities={pendingShortlistQueue}
              preloadedTranscriptFiles={pendingTranscriptFiles}
              autoStartEvaluation={autoStartWizardEval}
              defaultTargetCountry={
                pendingShortlistQueue[0]?.country
                  ? normalizeCountryForShortlist(pendingShortlistQueue[0].country)
                  : undefined
              }
              onCancel={() => {
                setPendingShortlistQueue([]);
                setPendingTranscriptFiles([]);
                setAutoStartWizardEval(false);
                setActiveRoute('home');
              }}
              onComplete={(rep) => handleWizardComplete(rep)}
              onUseSampleForService={(cfg) => handleLoadSampleTranscript(cfg, true)}
            />
          )}

          {activeRoute === 'report' && currentReport && (
            <ReportView
              report={currentReport}
              profile={profile}
              isSaved={isCurrentReportSaved}
              initialJumpSection={reportInitialJump}
              autoAuditTriggerId={autoAuditTriggerId}
              onUpdateReport={handleUpdateCurrentReport}
              onSaveReport={handleSaveReport}
              onBack={() =>
                setActiveRoute(isCurrentReportSaved ? 'my-evaluations' : 'home')
              }
            />
          )}

          {activeRoute === 'my-evaluations' && (
            <MyEvaluationsView
              evaluations={savedEvaluations}
              profile={profile}
              onViewReport={handleViewSavedReport}
              onDeleteReport={handleDeleteReport}
              onStartNew={() => setActiveRoute('home')}
              onLoadSample={() => handleLoadSampleTranscript()}
            />
          )}

          {activeRoute === 'profile' && (
            <ProfileView profile={profile} onSaveProfile={handleSaveProfile} />
          )}
        </main>
      </div>
    </div>
  );
}
