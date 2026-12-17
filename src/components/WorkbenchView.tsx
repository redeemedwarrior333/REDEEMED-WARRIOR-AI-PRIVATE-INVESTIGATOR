import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Download,
  ExternalLink,
  FolderPlus,
  ImagePlus,
  Lock,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../firebase.ts';
import { INVESTIGATION_MODULES } from '../constants/plans.ts';
import {
  createInvestigationRun,
  createWorkspace,
  deleteWorkspace,
  finalizeInvestigationRun,
  incrementUsage,
  updateWorkspace,
} from '../services/firestoreService.ts';
import { downloadInvestigationReport } from '../utils/receipt.ts';
import { DossierRenderer } from './DossierRenderer.tsx';
import type {
  CitationItem,
  FeatureKey,
  InvestigationRecord,
  PendingLookup,
  PlanDefinition,
  TimelineEvent,
  UserProfile,
  WorkspaceRecord,
} from '../types.ts';

interface WorkbenchViewProps {
  profile: UserProfile | null;
  activePlan: PlanDefinition;
  workspaces: WorkspaceRecord[];
  investigations: InvestigationRecord[];
  pendingLookup?: PendingLookup | null;
  onClearPendingLookup?: () => void;
  onRefreshData: () => Promise<void>;
  onSignIn: () => void;
  onUpgradeRequest: () => void;
}

export function WorkbenchView({
  profile,
  activePlan,
  workspaces,
  investigations,
  pendingLookup,
  onClearPendingLookup,
  onRefreshData,
  onSignIn,
  onUpgradeRequest,
}: WorkbenchViewProps) {
  const [selectedWsId, setSelectedWsId] = useState<string>(workspaces[0]?.id || '');
  const [selectedModuleId, setSelectedModuleId] = useState<string>(INVESTIGATION_MODULES[0].id);
  const [queryText, setQueryText] = useState('');
  const [researchMode, setResearchMode] = useState<'assistant' | 'deep_research'>('assistant');
  const [attachedPhoto, setAttachedPhoto] = useState<PendingLookup['photo']>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsTitle, setNewWsTitle] = useState('');
  const [newWsSubject, setNewWsSubject] = useState('');
  const [newWsAlias, setNewWsAlias] = useState('');
  const [newWsCategory, setNewWsCategory] = useState<WorkspaceRecord['category']>('identity');
  const [wsError, setWsError] = useState('');

  const [running, setRunning] = useState(false);
  const [liveThoughts, setLiveThoughts] = useState<string[]>([]);
  const [liveText, setLiveText] = useState('');
  const [researchError, setResearchError] = useState('');

  const [timelineDate, setTimelineDate] = useState('');
  const [timelineTitle, setTimelineTitle] = useState('');
  const [timelineSource, setTimelineSource] = useState('');
  const [timelineDetail, setTimelineDetail] = useState('');

  useEffect(() => {
    if (!pendingLookup) return;
    if (pendingLookup.moduleId) {
      setSelectedModuleId(pendingLookup.moduleId);
    }
    if (pendingLookup.query) {
      setQueryText(pendingLookup.query);
    }
    if (pendingLookup.photo) {
      setAttachedPhoto(pendingLookup.photo);
      setResearchMode('assistant');
    }
    onClearPendingLookup?.();
  }, [pendingLookup, onClearPendingLookup]);

  const isOwner = profile?.role === 'owner';
  const hasFeature = (fk: FeatureKey): boolean => {
    if (!profile) return false;
    if (isOwner) return true;
    if (profile.subscriptionStatus === 'expired') return false;
    return activePlan.features.includes(fk);
  };

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWsId) || workspaces[0] || null,
    [workspaces, selectedWsId],
  );

  const wsInvestigations = useMemo(
    () =>
      activeWorkspace
        ? investigations.filter((inv) => inv.workspaceId === activeWorkspace.id)
        : [],
    [investigations, activeWorkspace],
  );

  const activeModule = useMemo(
    () => INVESTIGATION_MODULES.find((m) => m.id === selectedModuleId) || INVESTIGATION_MODULES[0],
    [selectedModuleId],
  );

  const creditsRemaining = profile
    ? Math.max(0, profile.creditsAllowance - profile.creditsUsed)
    : 0;
  const reportsRemaining = profile
    ? Math.max(0, profile.reportsLimit - profile.reportsUsed)
    : 0;

  if (!profile) {
    return (
      <section className="max-w-4xl mx-auto px-6 py-20 text-center space-y-5">
        <h1 className="text-3xl font-bold text-[#F8FAFC]">Investigation Workbench</h1>
        <p className="text-sm text-slate-400 max-w-lg mx-auto">
          Sign in to access your case workspaces, run authorized public-source searches, and track timelines.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-6 py-3 text-sm font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors cursor-pointer"
        >
          Sign In with Google
        </button>
      </section>
    );
  }

  const maxWs = isOwner ? -1 : activePlan.maxWorkspaces;
  const canCreateWorkspace = maxWs === -1 || workspaces.length < maxWs;

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setWsError('');
    if (!canCreateWorkspace) {
      setWsError(`Your ${activePlan.name} plan allows up to ${maxWs} workspace${maxWs === 1 ? '' : 's'}. Upgrade to add more.`);
      return;
    }
    if (!newWsTitle.trim() || !newWsSubject.trim()) {
      setWsError('Enter both a case title and a subject name.');
      return;
    }
    try {
      const created = await createWorkspace(profile.uid, {
        title: newWsTitle,
        subjectName: newWsSubject,
        subjectAlias: newWsAlias,
        category: newWsCategory,
        notes: '',
      });
      setSelectedWsId(created.id);
      setNewWsTitle('');
      setNewWsSubject('');
      setNewWsAlias('');
      setCreatingWs(false);
      await onRefreshData();
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'Could not create workspace.');
    }
  };

  const handleDeleteWorkspace = async (wsId: string) => {
    try {
      await deleteWorkspace(wsId);
      if (selectedWsId === wsId) setSelectedWsId('');
      await onRefreshData();
    } catch (err) {
      setWsError(err instanceof Error ? err.message : 'Unable to delete workspace.');
    }
  };

  const handleAddTimelineEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !timelineDate || !timelineTitle.trim()) return;
    const evt: TimelineEvent = {
      id: `evt_${Date.now().toString(36)}`,
      date: timelineDate,
      title: timelineTitle.trim().slice(0, 100),
      source: timelineSource.trim().slice(0, 120) || 'Public record',
      detail: timelineDetail.trim().slice(0, 280),
    };
    await updateWorkspace(activeWorkspace.id, {
      title: activeWorkspace.title,
      subjectName: activeWorkspace.subjectName,
      subjectAlias: activeWorkspace.subjectAlias,
      category: activeWorkspace.category,
      status: activeWorkspace.status,
      notes: activeWorkspace.notes,
      timelineEvents: [...(activeWorkspace.timelineEvents || []), evt].slice(0, 50),
    });
    setTimelineDate('');
    setTimelineTitle('');
    setTimelineSource('');
    setTimelineDetail('');
    await onRefreshData();
  };

  const handleWorkbenchPhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setResearchError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setResearchError('Attached photo must be JPG, PNG, or WEBP.');
      return;
    }
    if (file.size > 3.8 * 1024 * 1024) {
      setResearchError('Attached photo must be under 3.8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setAttachedPhoto({
        name: file.name,
        mimeType: file.type,
        base64,
        previewUrl: result,
      });
      setResearchMode('assistant');
    };
    reader.readAsDataURL(file);
  };

  const handleRunInvestigation = async (e: React.FormEvent) => {
    e.preventDefault();
    setResearchError('');
    setLiveThoughts([]);
    setLiveText('');

    if (!queryText.trim()) {
      setResearchError('Enter an investigation query using authorized public sources.');
      return;
    }
    if (!hasFeature(activeModule.requiredFeature)) {
      setResearchError(`${activeModule.label} is locked on your ${activePlan.name} plan. Upgrade to unlock this capability.`);
      return;
    }
    if (researchMode === 'deep_research' && !hasFeature('deep_research_agent')) {
      setResearchError('Autonomous Deep Research requires a Pro, Elite, or VIP membership.');
      return;
    }
    if (researchMode === 'deep_research' && attachedPhoto) {
      setResearchError('Photo forensic analysis runs in Standard AI Research mode. Switch to Standard AI Research or clear the photo.');
      return;
    }

    const creditCost =
      researchMode === 'deep_research' ? activeModule.creditCostDeep : activeModule.creditCostAssistant;
    if (!isOwner && creditsRemaining < creditCost) {
      setResearchError(`Insufficient credits (${creditsRemaining} available, ${creditCost} required).`);
      return;
    }

    setRunning(true);
    let runId = '';
    try {
      let targetWorkspace = activeWorkspace;
      if (!targetWorkspace) {
        if (!canCreateWorkspace) {
          throw new Error('Create or select a case workspace first.');
        }
        const autoTitle = queryText.trim().slice(0, 48) || 'Identity Verification Case';
        targetWorkspace = await createWorkspace(profile.uid, {
          title: autoTitle,
          subjectName: autoTitle,
          subjectAlias: '',
          category: activeModule.id.includes('catfish') ? 'catfish' : 'identity',
          notes: '',
        });
        setSelectedWsId(targetWorkspace.id);
      }

      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Session expired. Please sign in again.');

      runId = await createInvestigationRun({
        ownerId: profile.uid,
        workspaceId: targetWorkspace.id,
        module: activeModule.id,
        query: queryText.trim(),
        mode: researchMode,
        creditsCharged: isOwner ? 0 : creditCost,
      });

      if (researchMode === 'assistant') {
        const resp = await fetch('/api/research/assistant', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            moduleId: activeModule.id,
            query: queryText.trim(),
            subjectName: targetWorkspace.subjectName,
            tierId: profile.tierId,
            creditsRemaining,
            imageData: attachedPhoto
              ? { mimeType: attachedPhoto.mimeType, data: attachedPhoto.base64 }
              : undefined,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || 'Assistant research failed.');
        }

        await finalizeInvestigationRun(runId, {
          interactionId: data.interactionId || '',
          status: 'completed',
          findingsMarkdown: data.findingsMarkdown || '',
          citations: data.citations || [],
          stepsLog: data.stepsLog || [],
        });
        if (!isOwner && data.creditsCharged > 0) {
          await incrementUsage(profile.uid, data.creditsCharged, 0);
        }
        setQueryText('');
        setAttachedPhoto(null);
        await onRefreshData();
      } else {
        // Streaming SSE for Autonomous Deep Research Agent
        const resp = await fetch('/api/research/deep', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            moduleId: activeModule.id,
            query: queryText.trim(),
            subjectName: targetWorkspace.subjectName,
            tierId: profile.tierId,
            creditsRemaining,
          }),
        });

        if (!resp.ok || !resp.body) {
          const errJson = await resp.json().catch(() => ({}));
          throw new Error(errJson?.error || 'Deep Research stream could not start.');
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let completedPayload: {
          interactionId: string;
          findingsMarkdown: string;
          citations: CitationItem[];
          stepsLog: string[];
          creditsCharged: number;
        } | null = null;
        let streamError = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const lines = frame.split('\n');
            const eventLine = lines.find((l) => l.startsWith('event: '));
            const dataLine = lines.find((l) => l.startsWith('data: '));
            if (!eventLine || !dataLine) continue;
            const eventName = eventLine.slice(7).trim();
            const parsed = JSON.parse(dataLine.slice(6));

            if (eventName === 'thought' && parsed.text) {
              setLiveThoughts((prev) => [...prev.slice(-14), parsed.text]);
            } else if (eventName === 'tool') {
              setLiveThoughts((prev) => [
                ...prev.slice(-14),
                `Tool: ${parsed.type || 'public_search'}`,
              ]);
            } else if (eventName === 'text' && parsed.text) {
              setLiveText((prev) => prev + parsed.text);
            } else if (eventName === 'research_error') {
              streamError = parsed.error || 'Deep Research failed.';
            } else if (eventName === 'completed') {
              completedPayload = parsed;
            }
          }
        }

        if (streamError) {
          throw new Error(streamError);
        }

        if (completedPayload) {
          await finalizeInvestigationRun(runId, {
            interactionId: completedPayload.interactionId || '',
            status: 'completed',
            findingsMarkdown: completedPayload.findingsMarkdown || liveText,
            citations: completedPayload.citations || [],
            stepsLog: completedPayload.stepsLog || liveThoughts,
          });
          if (!isOwner && completedPayload.creditsCharged > 0) {
            await incrementUsage(profile.uid, completedPayload.creditsCharged, 0);
          }
          setQueryText('');
          await onRefreshData();
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Investigation failed.';
      setResearchError(msg);
      if (runId) {
        await finalizeInvestigationRun(runId, {
          interactionId: '',
          status: 'failed',
          findingsMarkdown: msg,
          citations: [],
          stepsLog: liveThoughts,
        }).catch(() => undefined);
        await onRefreshData();
      }
    } finally {
      setRunning(false);
    }
  };

  const handleDownloadReport = async (inv: InvestigationRecord) => {
    if (!isOwner && activePlan.monthlyReports === 0) {
      setResearchError('Downloading full investigation dossiers requires an active Pro, Elite, or VIP membership.');
      return;
    }
    if (!isOwner && reportsRemaining <= 0) {
      setResearchError(`Monthly report download limit reached (${activePlan.monthlyReports}/month). Upgrade for more downloads.`);
      return;
    }
    downloadInvestigationReport(
      activeWorkspace?.subjectName || 'Subject Dossier',
      inv.query,
      inv.findingsMarkdown,
      inv.citations || [],
    );
    if (!isOwner) {
      await incrementUsage(profile.uid, 0, 1);
      await onRefreshData();
    }
  };

  const moduleLocked = !hasFeature(activeModule.requiredFeature);
  const deepLocked = !hasFeature('deep_research_agent');

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-8">
      {/* Top Investigator Quota & Compliance Strip */}
      <div className="bg-[#121722] border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-semibold text-[#D4A853]">
              {!isOwner && (profile.tierId === 'free' || profile.subscriptionStatus === 'expired')
                ? 'Standard Account (No Active Membership)'
                : activePlan.name}
            </span>
            <span aria-hidden="true">·</span>
            <span>{isOwner ? 'Owner Unlimited Access' : `Status: ${profile.subscriptionStatus.replace(/_/g, ' ')}`}</span>
            <span aria-hidden="true">·</span>
            <span>Authorized public sources only</span>
          </div>
          <h1 className="text-xl font-bold text-[#F8FAFC]">Investigation Workbench</h1>
          {!isOwner && (profile.tierId === 'free' || profile.subscriptionStatus === 'expired') && (
            <p className="text-xs text-amber-300 pt-1">
              Select Digital Investigator ($19.99/mo), Private Investigator ($39.99/mo), or Intelligence Commander ($69.99/mo) to unlock AI research credits and investigation tools.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs">
          <div>
            <p className="text-slate-400">Monthly AI Credits</p>
            <p className="font-mono font-semibold text-sm text-[#F8FAFC] tabular-nums mt-0.5">
              {isOwner ? 'Unlimited (Owner)' : `${creditsRemaining.toLocaleString()} / ${profile.creditsAllowance.toLocaleString()} left`}
            </p>
          </div>
          <div>
            <p className="text-slate-400">Report Downloads</p>
            <p className="font-mono font-semibold text-sm text-[#F8FAFC] tabular-nums mt-0.5">
              {isOwner
                ? 'Unlimited (Owner)'
                : activePlan.monthlyReports === 0
                  ? 'Preview Only'
                  : `${reportsRemaining} / ${profile.reportsLimit} left`}
            </p>
          </div>
          {!isOwner && (
            <button
              type="button"
              onClick={onUpgradeRequest}
              className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Upgrade Tier
            </button>
          )}
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar: Case Workspaces */}
        <aside className="lg:col-span-4 bg-[#121722] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#F8FAFC]">Case Workspaces</h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {workspaces.length} / {maxWs === -1 ? 'Unlimited saved' : maxWs} used
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setWsError('');
                setCreatingWs((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-100 rounded-lg hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New Case
            </button>
          </div>

          {creatingWs && (
            <form onSubmit={handleCreateWorkspace} className="p-3.5 rounded-lg bg-[#0B0E14] border border-slate-800 space-y-3">
              <input
                type="text"
                value={newWsTitle}
                onChange={(e) => setNewWsTitle(e.target.value)}
                placeholder="Case Title (e.g. Vendor Background)"
                className="w-full px-3 py-2 text-xs bg-[#121722] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500"
                required
              />
              <input
                type="text"
                value={newWsSubject}
                onChange={(e) => setNewWsSubject(e.target.value)}
                placeholder="Subject Name"
                className="w-full px-3 py-2 text-xs bg-[#121722] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500"
                required
              />
              <input
                type="text"
                value={newWsAlias}
                onChange={(e) => setNewWsAlias(e.target.value)}
                placeholder="Known Handle / Alias (optional)"
                className="w-full px-3 py-2 text-xs bg-[#121722] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500"
              />
              <select
                value={newWsCategory}
                onChange={(e) => setNewWsCategory(e.target.value as WorkspaceRecord['category'])}
                className="w-full px-3 py-2 text-xs bg-[#121722] border border-slate-800 rounded-lg text-slate-100"
              >
                <option value="identity">Identity Verification</option>
                <option value="catfish">Catfish / Alias Check</option>
                <option value="background">Public Background</option>
                <option value="relationship">Relationship Inconsistency</option>
                <option value="court">Public Court Records</option>
              </select>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] cursor-pointer"
                >
                  Save Workspace
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingWs(false)}
                  className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {wsError && (
            <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
              {wsError}
            </div>
          )}

          {workspaces.length === 0 ? (
            <div className="py-8 text-center space-y-2 border border-dashed border-slate-800 rounded-lg p-4">
              <p className="text-xs font-medium text-slate-300">No case workspaces yet</p>
              <p className="text-xs text-slate-500">Create your first case file to organize research findings and timelines.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {workspaces.map((ws) => {
                const selected = activeWorkspace?.id === ws.id;
                return (
                  <div
                    key={ws.id}
                    className={`p-3 rounded-lg border transition-colors ${
                      selected
                        ? 'bg-[#0B0E14] border-[#D4A853]/70'
                        : 'bg-[#0B0E14]/40 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedWsId(ws.id)}
                        className="text-left flex-1 cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-[#F8FAFC]">{ws.title}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {ws.subjectName} · {ws.category}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteWorkspace(ws.id)}
                        aria-label={`Delete ${ws.title}`}
                        className="p-1 text-slate-500 hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Main Investigation Workspace */}
        <div className="lg:col-span-8 space-y-6">
          {/* Module Selector */}
          <div className="bg-[#121722] border border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Investigation Modules</h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {INVESTIGATION_MODULES.map((mod) => {
                const locked = !hasFeature(mod.requiredFeature);
                const selected = activeModule.id === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => {
                      setSelectedModuleId(mod.id);
                      setResearchError('');
                    }}
                    className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#0B0E14] border-[#D4A853] text-[#F8FAFC]'
                        : 'bg-[#0B0E14]/50 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold truncate">{mod.label}</span>
                      {locked && <Lock className="w-3 h-3 text-slate-500 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-400 tabular-nums mt-1">
                      {mod.creditCostAssistant} cr · Deep {mod.creditCostDeep} cr
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-300">{activeModule.description}</p>
              {moduleLocked && (
                <button
                  type="button"
                  onClick={onUpgradeRequest}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Unlock Module
                </button>
              )}
            </div>

            {/* Query Form */}
            <form onSubmit={handleRunInvestigation} className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setResearchMode('assistant')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    researchMode === 'assistant'
                      ? 'bg-[#D4A853]/15 border-[#D4A853] text-[#D4A853]'
                      : 'bg-[#0B0E14] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  Standard AI Research ({activeModule.creditCostAssistant} cr)
                </button>

                <button
                  type="button"
                  onClick={() => setResearchMode('deep_research')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    researchMode === 'deep_research'
                      ? 'bg-[#D4A853]/15 border-[#D4A853] text-[#D4A853]'
                      : 'bg-[#0B0E14] border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Autonomous Deep Research ({activeModule.creditCostDeep} cr)
                  {deepLocked && <Lock className="w-3 h-3 ml-0.5" />}
                </button>
              </div>

              <textarea
                rows={3}
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder={activeModule.placeholder}
                maxLength={2000}
                className="w-full px-3.5 py-2.5 text-sm bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4A853]"
              />

              {/* Profile Photo / Screenshot Attachment for Catfish Visual Forensics */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-lg bg-[#0B0E14] border border-slate-800">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleWorkbenchPhotoSelect}
                  className="hidden"
                />
                {attachedPhoto ? (
                  <div className="flex items-center gap-3">
                    <img
                      src={attachedPhoto.previewUrl}
                      alt={attachedPhoto.name}
                      className="w-10 h-10 rounded object-cover border border-slate-700"
                    />
                    <div className="text-xs">
                      <p className="text-slate-200 font-medium truncate max-w-[220px]">
                        {attachedPhoto.name}
                      </p>
                      <p className="text-[#D4A853]">Photo attached for visual clue & authenticity audit</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Optional: attach a profile photo or chat screenshot for visual catfish clue analysis.
                  </p>
                )}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-100 rounded-lg hover:bg-slate-700 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#D4A853]" />
                    {attachedPhoto ? 'Replace Photo' : 'Attach Photo'}
                  </button>
                  {attachedPhoto && (
                    <button
                      type="button"
                      onClick={() => setAttachedPhoto(null)}
                      aria-label="Remove attached photo"
                      className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-[11px] text-slate-400">
                  {activeWorkspace
                    ? 'Authorized public sources only. Findings save automatically to the selected case.'
                    : 'A new case workspace will be created automatically when you run your first inquiry.'}
                </p>
                <button
                  type="submit"
                  disabled={running || moduleLocked || (researchMode === 'deep_research' && deepLocked)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Play className="w-3.5 h-3.5" />
                  {running
                    ? researchMode === 'deep_research'
                      ? 'Running Deep Research...'
                      : 'Researching Public Sources...'
                    : researchMode === 'deep_research'
                      ? 'Run Deep Research'
                      : 'Run AI Research'}
                </button>
              </div>
            </form>

            {researchError && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-950/40 border border-red-800/60 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <p>{researchError}</p>
              </div>
            )}

            {/* Live Deep Research Proof-of-Work Progress */}
            {running && researchMode === 'deep_research' && (
              <div className="p-4 rounded-lg bg-[#0B0E14] border border-[#D4A853]/40 space-y-3">
                <p className="text-xs font-semibold text-[#D4A853]">
                  Live Deep Research Agent Activity
                </p>
                {liveThoughts.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-300 font-mono">
                    {liveThoughts.map((t, i) => (
                      <li key={i} className="truncate">
                        {t}
                      </li>
                    ))}
                  </ul>
                )}
                {liveText && (
                  <div className="pt-2 border-t border-slate-800 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                    {liveText}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Evidence Timeline (Pro / Elite / VIP / Owner) */}
          {activeWorkspace && (
            <div className="bg-[#121722] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-[#F8FAFC]">
                    Evidence Timeline — {activeWorkspace.subjectName}
                  </h2>
                  <p className="text-xs text-slate-400">
                    Chronological public-source milestones for this case
                  </p>
                </div>
                {!hasFeature('investigation_timelines') && (
                  <span className="text-xs text-slate-400 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" /> Pro+ feature
                  </span>
                )}
              </div>

              {hasFeature('investigation_timelines') ? (
                <>
                  <form onSubmit={handleAddTimelineEvent} className="grid sm:grid-cols-4 gap-2">
                    <input
                      type="date"
                      value={timelineDate}
                      onChange={(e) => setTimelineDate(e.target.value)}
                      className="px-2.5 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                      required
                    />
                    <input
                      type="text"
                      value={timelineTitle}
                      onChange={(e) => setTimelineTitle(e.target.value)}
                      placeholder="Milestone event"
                      className="px-2.5 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                      required
                    />
                    <input
                      type="text"
                      value={timelineSource}
                      onChange={(e) => setTimelineSource(e.target.value)}
                      placeholder="Public source URL / ref"
                      className="px-2.5 py-2 text-xs bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold bg-slate-800 text-slate-100 rounded-lg hover:bg-slate-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Event
                    </button>
                  </form>

                  {(activeWorkspace.timelineEvents || []).length === 0 ? (
                    <p className="text-xs text-slate-500">No timeline entries logged for this case yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {(activeWorkspace.timelineEvents || []).map((ev) => (
                        <div
                          key={ev.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-[#0B0E14] border border-slate-800/80 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            <Calendar className="w-3.5 h-3.5 text-[#D4A853] shrink-0" />
                            <span className="font-mono text-slate-400 tabular-nums">{ev.date}</span>
                            <span className="font-medium text-slate-100">{ev.title}</span>
                          </div>
                          <span className="text-slate-400 truncate max-w-xs">{ev.source}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-400">
                  Upgrade to Digital Investigator (Pro) or higher to build chronological evidence timelines.
                </p>
              )}
            </div>
          )}

          {/* Investigation Findings & Dossier History */}
          <div className="bg-[#121722] border border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-[#F8FAFC]">Case Dossiers & Findings</h2>
            {wsInvestigations.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                Run an AI or Deep Research inquiry above to generate a cited dossier in this workspace.
              </p>
            ) : (
              <div className="space-y-5">
                {wsInvestigations.map((inv) => (
                  <article
                    key={inv.id}
                    className="p-4 rounded-lg bg-[#0B0E14] border border-slate-800 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                      <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#D4A853]">{inv.module.replace(/_/g, ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{inv.mode === 'deep_research' ? 'Deep Research' : 'AI Assistant'}</span>
                        <span aria-hidden="true">·</span>
                        <span>Status: {inv.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{inv.creditsCharged} credits</span>
                      </div>
                      {inv.status === 'completed' && (
                        <button
                          type="button"
                          onClick={() => handleDownloadReport(inv)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-700 text-slate-200 rounded-lg hover:border-[#D4A853] hover:text-[#D4A853] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {isOwner || activePlan.monthlyReports > 0 ? 'Download Report' : 'Preview Only'}
                        </button>
                      )}
                    </div>

                    <p className="text-xs font-medium text-slate-200">Query: {inv.query}</p>

                    <div className="max-h-[420px] overflow-y-auto pr-1">
                      <DossierRenderer markdown={inv.findingsMarkdown} />
                    </div>

                    {inv.citations && inv.citations.length > 0 && (
                      <div className="pt-3 border-t border-slate-800/80 space-y-1.5">
                        <p className="text-[11px] font-semibold text-slate-400">Cited Public Sources</p>
                        <div className="flex flex-wrap gap-2">
                          {inv.citations.map((c, idx) => (
                            <a
                              key={idx}
                              href={c.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-[#D4A853] hover:underline"
                            >
                              <span>{c.title.slice(0, 48)}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
