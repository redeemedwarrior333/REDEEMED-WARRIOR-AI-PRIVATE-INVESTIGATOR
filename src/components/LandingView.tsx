import { useRef, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  Camera,
  Check,
  FileText,
  ImagePlus,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { FEATURE_CATALOG, formatMoney } from '../constants/plans.ts';
import type {
  BillingCycle,
  LookupChannel,
  PendingLookup,
  PlanDefinition,
  UserProfile,
} from '../types.ts';

interface LandingViewProps {
  plans: PlanDefinition[];
  profile: UserProfile | null;
  billingCycle: BillingCycle;
  onChangeBillingCycle: (cycle: BillingCycle) => void;
  onSelectPlan: (plan: PlanDefinition, cycle: BillingCycle) => void;
  onStartLookup: (lookup: PendingLookup) => void;
  onOpenWorkbench: () => void;
  onSignIn: () => void;
  showPricingOnly?: boolean;
}

const LOOKUP_CHANNELS: {
  id: LookupChannel;
  label: string;
  moduleId: string;
  placeholder: string;
  example: string;
  hint: string;
  icon: typeof User;
}[] = [
  {
    id: 'name',
    label: 'Name',
    moduleId: 'identity_search',
    placeholder: 'Full name & city (e.g., Jordan Vance, Austin TX)',
    example: 'Verify public footprint and business ties for Jordan Vance in Austin, TX',
    hint: 'Cross-check public directories, corporate filings, and web archives.',
    icon: User,
  },
  {
    id: 'username',
    label: 'Username',
    moduleId: 'social_media_research',
    placeholder: 'Social or dating handle (e.g., @vancetech_consulting)',
    example: 'Trace public handle history and bio consistency for @vancetech_consulting',
    hint: 'Audit recycled handles, domain clues, and public social mentions.',
    icon: AtSign,
  },
  {
    id: 'email',
    label: 'Email',
    moduleId: 'catfish_detection',
    placeholder: 'Email address or sender domain (e.g., contact@vancemaritime.org)',
    example: 'Inspect domain registration clues and public footprint for contact@vancemaritime.org',
    hint: 'Check business domains, public listings, and impersonation red flags.',
    icon: Mail,
  },
  {
    id: 'phone',
    label: 'Phone',
    moduleId: 'identity_search',
    placeholder: 'Public business or listed number + region',
    example: 'Cross-reference public business listings associated with +1 (512) 555-0194',
    hint: 'Search publicly indexed business directories and web listings.',
    icon: Phone,
  },
  {
    id: 'photo',
    label: 'Photo',
    moduleId: 'catfish_detection',
    placeholder: 'Describe where the profile photo appeared + attach image below',
    example: 'Analyze attached dating profile portrait for AI artifacts, uniform/landmark clues, and verification queries',
    hint: 'Upload a suspicious profile portrait or screenshot (JPG, PNG, WEBP under 4 MB).',
    icon: Camera,
  },
  {
    id: 'address',
    label: 'Address',
    moduleId: 'court_record_public',
    placeholder: 'Public business address, LLC name, or state registry',
    example: 'Verify registered agent and public filings for Horizon Meridian LLC in Delaware',
    hint: 'Inspect corporate registries, registered agents, and public docket notices.',
    icon: MapPin,
  },
];

const SAMPLE_DOSSIERS = [
  {
    id: 'romance',
    tabLabel: '01. Romance & Offshore Claim',
    caseTitle: 'Offshore Contractor Persona Audit',
    moduleName: 'Catfish & Alias Detection',
    subjectClaim: '"Capt. Henrik Lindqvist" · Claimed North Sea subsea engineer on dating app',
    assessment:
      'High-probability fabricated persona. Claimed corporate email domain was registered 19 days prior via privacy proxy, and employer has zero indexed personnel or safety filings matching the subject.',
    verifiedFacts: [
      'Claimed company domain registered 19 days ago in Reykjavik privacy shield.',
      'Legitimate offshore operator confirmed no active vessel under the stated hull name.',
      'Biography prose matches 4 known romance-scam script templates indexed in fraud advisories.',
    ],
    redFlags: [
      'Unverifiable medical/customs wire request tied to urgent contract release.',
      'Stated UK engineering license number fails public registry checksum.',
      'Profile location timezone consistently mismatches claimed North Sea shift hours.',
    ],
    sources: [
      'ICANN WHOIS Registration Archive',
      'UK Engineering Council Public Register',
      'Federal Trade Commission Romance Advisory Index',
    ],
  },
  {
    id: 'social',
    tabLabel: '02. Recycled Social Alias',
    caseTitle: 'Cross-Platform Handle & Bio Verification',
    moduleName: 'Public Social Media',
    subjectClaim: '@alex_mercer_fx · Claimed licensed wealth advisor & Austin gallery owner',
    assessment:
      'Inconsistent identity footprint across three public networks. Handle previously promoted unrelated crypto giveaways under a different legal name before pivoting to private wealth mentoring.',
    verifiedFacts: [
      'Austin art gallery directory lists an unrelated legal owner since 2018.',
      'FINRA BrokerCheck public database shows zero active or historical registrations.',
      'Archived handle metadata links the same contact Telegram to an earlier alias.',
    ],
    redFlags: [
      'Claims institutional licensing without an active CRD number.',
      'Testimonial screenshots reuse identical stock avatars across multiple posts.',
      'Domain WHOIS privacy updated concurrently with recent rebrand.',
    ],
    sources: [
      'FINRA BrokerCheck Public Registry',
      'Texas Comptroller Business Lookup',
      'Wayback Web Archive Snapshot (2024)',
    ],
  },
  {
    id: 'corporate',
    tabLabel: '03. LLC & Docket Verification',
    caseTitle: 'Vendor & Business Principal Check',
    moduleName: 'Public Court & Filings',
    subjectClaim: 'Apex Horizon Holdings LLC · Claimed 12-year government defense supplier',
    assessment:
      'Corporate filings contradict longevity claims. Entity was incorporated 14 months ago at a virtual mail drop with prior administrative dissolution notes under an associated officer.',
    verifiedFacts: [
      'Delaware Division of Corporations shows initial filing date 14 months ago.',
      'Registered street address maps to a shared virtual mailbox suite.',
      'Public federal SAM.gov vendor search returns no past defense prime awards.',
    ],
    redFlags: [
      'Twelve-year operating claim unsupported by state formation history.',
      'Managing member linked to an administratively dissolved 2021 entity.',
      'Press release logos link to non-existent partner URLs.',
    ],
    sources: [
      'Delaware Division of Corporations Entity Search',
      'SAM.gov Public Contract Award Index',
      'Federal PACER Public Docket Index',
    ],
  },
];

export function LandingView({
  plans,
  profile,
  billingCycle,
  onChangeBillingCycle,
  onSelectPlan,
  onStartLookup,
  onOpenWorkbench,
  onSignIn,
  showPricingOnly = false,
}: LandingViewProps) {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [auditImgFailed, setAuditImgFailed] = useState(false);
  const [forensicsImgFailed, setForensicsImgFailed] = useState(false);
  const [archiveImgFailed, setArchiveImgFailed] = useState(false);

  const [lookupChannel, setLookupChannel] = useState<LookupChannel>('name');
  const [lookupInput, setLookupInput] = useState('');
  const [lookupPhoto, setLookupPhoto] = useState<PendingLookup['photo']>(null);
  const [photoError, setPhotoError] = useState('');
  const [activeSampleId, setActiveSampleId] = useState<string>('romance');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeChannel =
    LOOKUP_CHANNELS.find((c) => c.id === lookupChannel) || LOOKUP_CHANNELS[0];
  const activeSample =
    SAMPLE_DOSSIERS.find((s) => s.id === activeSampleId) || SAMPLE_DOSSIERS[0];

  const activePlans = plans
    .filter((p) => p.isActive && p.id !== 'free')
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('Please choose a JPG, PNG, or WEBP image.');
      return;
    }
    if (file.size > 3.8 * 1024 * 1024) {
      setPhotoError('Image must be under 3.8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setLookupPhoto({
        name: file.name,
        mimeType: file.type,
        base64,
        previewUrl: result,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleHeroSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalQuery = lookupInput.trim() || activeChannel.example;
    onStartLookup({
      channel: activeChannel.id,
      moduleId: activeChannel.moduleId,
      query: finalQuery,
      photo: lookupChannel === 'photo' ? lookupPhoto : null,
    });
  };

  return (
    <div className="space-y-24 pb-20">
      {!showPricingOnly && (
        <>
          {/* Hero Split with Interactive 6-Mode Catfish Lookup Console */}
          <section className="max-w-7xl mx-auto px-6 pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-7 flex flex-col justify-between space-y-8 py-1">
                <div className="space-y-4">
                  <p className="text-xs font-medium tracking-wide text-[#D4A853]">
                    Online Identity Verification · Catfish & Public-Record Intelligence
                  </p>
                  <h1 className="text-4xl lg:text-5xl font-bold tracking-tight text-[#F8FAFC] leading-[1.1] [text-wrap:balance]">
                    Verify who you are really talking to before you trust.
                  </h1>
                  <p className="text-base text-slate-300 leading-relaxed max-w-2xl">
                    Screen dating profiles, suspicious photos, recycled aliases, phone listings, and business claims across authorized public records with cited Gemini AI dossiers.
                  </p>
                </div>

                {/* Interactive Catfish Lookup Box */}
                <form
                  onSubmit={handleHeroSubmit}
                  className="bg-[#121722] border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg">
                    {LOOKUP_CHANNELS.map((ch) => {
                      const Icon = ch.icon;
                      const active = lookupChannel === ch.id;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            setLookupChannel(ch.id);
                            setPhotoError('');
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? 'bg-[#D4A853] text-[#0B0E14]'
                              : 'text-slate-400 hover:text-slate-100'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {ch.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={lookupInput}
                        onChange={(e) => setLookupInput(e.target.value)}
                        placeholder={activeChannel.placeholder}
                        maxLength={400}
                        className="w-full pl-10 pr-4 py-3 text-sm bg-[#0B0E14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#D4A853]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {lookupChannel === 'photo' ? 'Analyze Photo' : 'Investigate'}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>

                  {lookupChannel === 'photo' && (
                    <div className="p-3 rounded-lg bg-[#0B0E14] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handlePhotoSelect}
                        className="hidden"
                      />
                      {lookupPhoto ? (
                        <div className="flex items-center gap-3">
                          <img
                            src={lookupPhoto.previewUrl}
                            alt={lookupPhoto.name}
                            className="w-11 h-11 rounded object-cover border border-slate-700"
                          />
                          <div className="text-xs">
                            <p className="text-slate-200 font-medium truncate max-w-[200px]">
                              {lookupPhoto.name}
                            </p>
                            <p className="text-slate-400">Ready for visual forensic inspection</p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Attach a profile photo or chat screenshot for AI visual clue & landmark audit.
                        </p>
                      )}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-800 text-slate-100 rounded-lg hover:bg-slate-700 cursor-pointer"
                        >
                          <ImagePlus className="w-3.5 h-3.5 text-[#D4A853]" />
                          {lookupPhoto ? 'Replace Photo' : 'Attach Photo'}
                        </button>
                        {lookupPhoto && (
                          <button
                            type="button"
                            onClick={() => setLookupPhoto(null)}
                            aria-label="Remove attached photo"
                            className="p-1.5 text-slate-400 hover:text-red-400 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {photoError && <p className="text-xs text-red-400">{photoError}</p>}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400">
                    <span>{activeChannel.hint}</span>
                    <button
                      type="button"
                      onClick={() => setLookupInput(activeChannel.example)}
                      className="text-[#D4A853] hover:underline text-left sm:text-right whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Try sample query
                    </button>
                  </div>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-4 pt-1 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <span>Confidential case files</span>
                    <span aria-hidden="true">·</span>
                    <span>PayPal protected billing</span>
                    <span aria-hidden="true">·</span>
                    <span>Legal public sources only</span>
                  </div>
                  <div className="flex items-center gap-4">
                    {profile ? (
                      <button
                        type="button"
                        onClick={onOpenWorkbench}
                        className="text-slate-200 hover:text-[#D4A853] font-medium cursor-pointer"
                      >
                        Open Case Workbench
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onSignIn}
                        className="text-slate-200 hover:text-[#D4A853] font-medium cursor-pointer"
                      >
                        Member Sign In
                      </button>
                    )}
                    <a
                      href="#membership-tiers"
                      className="text-[#D4A853] hover:underline font-medium"
                    >
                      View Plans
                    </a>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="relative h-full min-h-[340px] lg:min-h-[460px] rounded-xl overflow-hidden border border-slate-800 bg-[#121722]">
                  {!heroImgFailed ? (
                    <img
                      src="/src/assets/images/catfish_hero_studio_1797456785210.jpg"
                      alt="Private investigator verifying online profile timelines and public record citations"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full lg:h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#121722] to-[#0B0E14]">
                      <ShieldCheck className="w-10 h-10 text-[#D4A853] mb-3" />
                      <p className="text-sm font-medium text-slate-200">
                        Redeemed Warrior Investigation Desk
                      </p>
                      <p className="text-xs text-slate-400 mt-1">
                        Authorized public-source identity & catfish screening
                      </p>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-6">
                    <p className="text-xs text-[#D4A853] font-medium">
                      Evidence-First Verification Standard
                    </p>
                    <p className="text-sm text-slate-200 mt-1 leading-relaxed">
                      Every investigation separates verified public records from unconfirmed claims and logs clickable source citations.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* 4-column summary strip directly below hero split */}
            <div className="mt-10 grid grid-cols-2 lg:grid-cols-4 gap-6 border-y border-slate-800/80 py-6">
              <div>
                <p className="text-xs text-slate-400">Lookup Channels</p>
                <p className="text-2xl font-semibold text-[#F8FAFC] tabular-nums mt-1">
                  6 Search Modes
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Monthly Research Credits</p>
                <p className="text-2xl font-semibold text-[#F8FAFC] tabular-nums mt-1">
                  300 – 2,000
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Visual & Deep Research</p>
                <p className="text-2xl font-semibold text-[#D4A853] mt-1">
                  Photo + Live OSINT
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Checkout Gateway</p>
                <p className="text-2xl font-semibold text-[#F8FAFC] mt-1">
                  PayPal Verified
                </p>
              </div>
            </div>
          </section>

          {/* Interactive Sample Verification Dossier Preview */}
          <section className="max-w-7xl mx-auto px-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
              <div>
                <p className="text-xs font-medium text-[#D4A853]">Illustrative Dossier Format</p>
                <h2 className="text-2xl lg:text-3xl font-bold text-[#F8FAFC] tracking-tight mt-1">
                  See how a catfish & background dossier reads
                </h2>
                <p className="text-sm text-slate-400 mt-2 max-w-2xl">
                  Inspect how Redeemed Warrior structures live Gemini research into verified facts, inconsistency alerts, and public source links.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5 p-1 bg-[#121722] border border-slate-800 rounded-lg self-start">
                {SAMPLE_DOSSIERS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => setActiveSampleId(sample.id)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      activeSampleId === sample.id
                        ? 'bg-[#D4A853] text-[#0B0E14]'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {sample.tabLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-[#121722] border border-slate-800 rounded-xl p-6 lg:p-8 space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="text-[#D4A853] font-medium">{activeSample.moduleName}</span>
                    <span aria-hidden="true">·</span>
                    <span>Sample Format Preview</span>
                  </div>
                  <h3 className="text-xl font-bold text-[#F8FAFC] mt-1">{activeSample.caseTitle}</h3>
                  <p className="text-xs text-slate-400 mt-1">Subject claim: {activeSample.subjectClaim}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onStartLookup({
                      channel: 'username',
                      moduleId: 'catfish_detection',
                      query: activeSample.subjectClaim,
                      photo: null,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start md:self-auto"
                >
                  Run Similar Check
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300">Executive Assessment</p>
                <p className="text-sm text-slate-200 leading-relaxed">{activeSample.assessment}</p>
              </div>

              <div className="grid md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Corroborated Public Findings</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
                    {activeSample.verifiedFacts.map((fact) => (
                      <li key={fact} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{fact}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    <span>Catfish & Risk Indicators</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-300 leading-relaxed">
                    {activeSample.redFlags.map((flag) => (
                      <li key={flag} className="flex items-start gap-2">
                        <span className="text-amber-400 font-bold shrink-0">!</span>
                        <span>{flag}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-slate-300">Cited Public Registries:</span>
                  {activeSample.sources.map((src, idx) => (
                    <span key={src}>
                      {src}
                      {idx < activeSample.sources.length - 1 ? ' ·' : ''}
                    </span>
                  ))}
                </div>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <FileText className="w-3.5 h-3.5 text-[#D4A853]" />
                  Exportable Markdown Dossier
                </span>
              </div>
            </div>
          </section>

          {/* Asymmetric Investigative Capabilities Bento Grid */}
          <section className="max-w-7xl mx-auto px-6 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl lg:text-3xl font-bold text-[#F8FAFC] tracking-tight">
                  Built to spot romance scams, fake profiles, and alias fraud
                </h2>
                <p className="text-sm text-slate-400 mt-2 max-w-2xl">
                  Every membership tier grants structured access to public-source checks, visual photo forensics, and persistent case timelines.
                </p>
              </div>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
              {/* Primary Wide Bento Card */}
              <div className="lg:col-span-2 bg-[#121722] border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
                <div className="relative h-64 bg-[#0B0E14]">
                  {!auditImgFailed ? (
                    <img
                      src="/src/assets/images/catfish_profile_audit_1797456785882.jpg"
                      alt="Laptop and smartphone identity verification timeline audit"
                      referrerPolicy="no-referrer"
                      onError={() => setAuditImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#0B0E14]">
                      <ShieldCheck className="w-8 h-8 text-[#D4A853]" />
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#121722] via-[#121722]/60 to-transparent h-24" />
                </div>
                <div className="p-6 space-y-2">
                  <p className="text-xs text-[#D4A853] font-medium">01 · Identity & Dating Profile Audit</p>
                  <h3 className="text-xl font-bold text-[#F8FAFC]">
                    Cross-check names, handles, emails, and dating stories side by side
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Compare two conflicting personas, verify claimed degrees, medical/military credentials, and domain age, and trace recycled usernames across publicly indexed networks.
                  </p>
                </div>
              </div>

              {/* Photo Forensics Card */}
              <div className="bg-[#121722] border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
                <div className="relative h-64 bg-[#0B0E14]">
                  {!forensicsImgFailed ? (
                    <img
                      src="/src/assets/images/catfish_photo_forensics_1797456785887.jpg"
                      alt="Dual monitors examining portrait authenticity and public metadata clues"
                      referrerPolicy="no-referrer"
                      onError={() => setForensicsImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#0B0E14]">
                      <Camera className="w-8 h-8 text-[#D4A853]" />
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#121722] via-[#121722]/60 to-transparent h-24" />
                </div>
                <div className="p-6 space-y-2">
                  <p className="text-xs text-[#D4A853] font-medium">02 · Reverse Photo Forensics</p>
                  <h3 className="text-xl font-bold text-[#F8FAFC]">
                    Inspect suspicious profile photos
                  </h3>
                  <p className="text-sm text-slate-400 leading-relaxed">
                    Attach profile images or screenshots in the Workbench to inspect AI-generation tells, background signage, lighting clues, and targeted verification queries.
                  </p>
                </div>
              </div>

              {/* Dossier Archive + 3-Step Workflow Row */}
              <div className="bg-[#121722] border border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between">
                <div className="relative h-52 bg-[#0B0E14]">
                  {!archiveImgFailed ? (
                    <img
                      src="/src/assets/images/catfish_dossier_archive_1797456786359.jpg"
                      alt="Bound confidential investigation dossiers and court docket exhibit tabs"
                      referrerPolicy="no-referrer"
                      onError={() => setArchiveImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#0B0E14]">
                      <FileText className="w-8 h-8 text-[#D4A853]" />
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#121722] via-[#121722]/60 to-transparent h-20" />
                </div>
                <div className="p-6 space-y-2">
                  <p className="text-xs text-[#D4A853] font-medium">03 · Court & Corporate Filings</p>
                  <h3 className="text-lg font-bold text-[#F8FAFC]">
                    Exportable Case Dossiers
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Organize evidence timelines, public court dockets, and autonomous Gemini Deep Research into downloadable Markdown briefs.
                  </p>
                </div>
              </div>

              <div className="lg:col-span-2 bg-[#121722] border border-slate-800 rounded-xl p-6 lg:p-8 flex flex-col justify-between space-y-6">
                <div>
                  <p className="text-xs text-[#D4A853] font-medium">How It Works</p>
                  <h3 className="text-xl font-bold text-[#F8FAFC] mt-1">
                    Three steps from suspicion to verified evidence
                  </h3>
                </div>
                <div className="grid sm:grid-cols-3 gap-6 pt-2 border-t border-slate-800/80">
                  <div className="space-y-1.5">
                    <p className="font-mono text-xs text-[#D4A853]">01.</p>
                    <p className="text-sm font-semibold text-[#F8FAFC]">Enter Any Clue</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Start with a name, handle, domain, phone listing, or suspicious portrait photo.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-mono text-xs text-[#D4A853]">02.</p>
                    <p className="text-sm font-semibold text-[#F8FAFC]">Run Live OSINT</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Dispatch grounded public search or autonomous Deep Research across open records.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-mono text-xs text-[#D4A853]">03.</p>
                    <p className="text-sm font-semibold text-[#F8FAFC]">Review & Export</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Save timelines inside your case workspace and download cited investigation reports.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {/* Membership Plans & Limits Matrix */}
      <section id="membership-tiers" className="max-w-7xl mx-auto px-6 pt-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <h2 className="text-2xl lg:text-3xl font-bold text-[#F8FAFC] tracking-tight">
              Membership Plans & Clear Usage Limits
            </h2>
            <p className="text-sm text-slate-400 mt-2 max-w-2xl">
              Choose a membership tier to unlock authorized public-source intelligence, photo forensics, downloadable dossiers, and monthly AI research credits.
            </p>
          </div>

          {/* Interactive Billing Cycle Segmented Control */}
          <div className="inline-flex items-center p-1 bg-[#121722] border border-slate-800 rounded-lg self-start">
            <button
              type="button"
              onClick={() => onChangeBillingCycle('monthly')}
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                billingCycle === 'monthly'
                  ? 'bg-[#D4A853] text-[#0B0E14]'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Monthly Billing
            </button>
            <button
              type="button"
              onClick={() => onChangeBillingCycle('annual')}
              className={`px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                billingCycle === 'annual'
                  ? 'bg-[#D4A853] text-[#0B0E14]'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              Annual Billing (Save 20%)
            </button>
          </div>
        </div>

        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {activePlans.map((plan) => {
            const isCurrent = profile?.tierId === plan.id && profile?.subscriptionStatus !== 'expired';
            const isOwnerFree = profile?.role === 'owner';
            const displayCents =
              billingCycle === 'annual' ? Math.round(plan.annualPriceCents / 12) : plan.monthlyPriceCents;
            const annualTotal = plan.annualPriceCents;
            const featureLabels = plan.features
              .map((fk) => FEATURE_CATALOG.find((f) => f.key === fk)?.label || fk)
              .slice(0, 9);

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-xl p-6 border transition-colors ${
                  plan.id === 'elite'
                    ? 'bg-[#151B28] border-[#D4A853]/60'
                    : 'bg-[#121722] border-slate-800'
                }`}
              >
                <div className="space-y-5">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="font-mono uppercase tracking-wider text-[#D4A853]">{plan.id}</span>
                      <span>
                        {plan.maxWorkspaces === -1
                          ? 'Unlimited saved workspaces'
                          : `${plan.maxWorkspaces} workspace${plan.maxWorkspaces === 1 ? '' : 's'}`}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-[#F8FAFC] mt-1">{plan.name}</h3>
                    <p className="text-xs text-slate-400 mt-1">{plan.subtitle}</p>
                  </div>

                  <div className="pb-5 border-b border-slate-800">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-bold text-[#F8FAFC] tabular-nums">
                        {formatMoney(displayCents)}
                      </span>
                      <span className="text-xs text-slate-400">/month</span>
                    </div>
                    {billingCycle === 'annual' && plan.annualPriceCents > 0 ? (
                      <p className="text-xs text-[#D4A853] tabular-nums mt-1">
                        Billed annually at {formatMoney(annualTotal)}/yr
                      </p>
                    ) : (
                      <p className="text-xs text-slate-500 mt-1">
                        Billed monthly · Cancel anytime
                      </p>
                    )}
                  </div>

                  {/* Quantitative Limits Row */}
                  <div className="grid grid-cols-2 gap-3 text-xs bg-[#0B0E14]/70 border border-slate-800/80 rounded-lg p-3">
                    <div>
                      <p className="text-slate-400">AI Credits / mo</p>
                      <p className="font-mono font-semibold text-[#F8FAFC] tabular-nums mt-0.5">
                        {plan.monthlyCredits.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-400">Report Downloads</p>
                      <p className="font-mono font-semibold text-[#F8FAFC] tabular-nums mt-0.5">
                        {plan.monthlyReports === 0 ? 'Preview Only' : `${plan.monthlyReports} / mo`}
                      </p>
                    </div>
                  </div>

                  <ul className="space-y-2.5 text-xs text-slate-300">
                    {featureLabels.map((label) => (
                      <li key={label} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#D4A853] shrink-0 mt-0.5" />
                        <span>{label}</span>
                      </li>
                    ))}
                    {plan.features.length > 9 && (
                      <li className="text-slate-400 pl-5">
                        + {plan.features.length - 9} additional tools included
                      </li>
                    )}
                  </ul>
                </div>

                <div className="pt-6 mt-6 border-t border-slate-800/80 space-y-3">
                  <p className="text-[11px] text-slate-400 leading-relaxed">{plan.limitsNotice}</p>

                  {isOwnerFree ? (
                    <button
                      type="button"
                      onClick={onOpenWorkbench}
                      className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg border border-[#D4A853]/50 text-[#D4A853] hover:bg-[#D4A853]/10 transition-colors cursor-pointer"
                    >
                      Owner Full Access Active
                    </button>
                  ) : isCurrent ? (
                    <button
                      type="button"
                      disabled
                      className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-slate-800 text-slate-400 cursor-default"
                    >
                      Current Active Plan
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectPlan(plan, billingCycle)}
                      className={`w-full py-2.5 px-4 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        plan.id === 'elite' || plan.id === 'vip'
                          ? 'bg-[#D4A853] text-[#0B0E14] hover:bg-[#E0B96B]'
                          : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                      }`}
                    >
                      {!profile ? 'Sign In & Subscribe' : `Select ${plan.name}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
