export type ActiveSection = 'overview' | 'workbench' | 'memberships' | 'billing' | 'owner';

interface TopBarProps {
  activeSection: ActiveSection;
  onNavigate: (section: ActiveSection) => void;
  isSignedIn: boolean;
  isAdminOrOwner: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  authLoading: boolean;
}

export function TopBar({
  activeSection,
  onNavigate,
  isSignedIn,
  isAdminOrOwner,
  onSignIn,
  onSignOut,
  authLoading,
}: TopBarProps) {
  const navItems: { id: ActiveSection; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'workbench', label: 'Workbench' },
    { id: 'memberships', label: 'Memberships' },
    { id: 'billing', label: 'Billing' },
  ];
  if (isAdminOrOwner) {
    navItems.push({ id: 'owner', label: 'Owner Console' });
  }

  return (
    <header className="no-print sticky top-0 z-40 bg-[#0B0E14]/95 backdrop-blur border-b border-slate-800/80">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onNavigate('overview')}
          className="text-lg font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Redeemed Warrior
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {navItems.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                  active
                    ? 'text-[#D4A853] underline underline-offset-8 decoration-2'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          {isSignedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              disabled={authLoading}
              className="px-4 py-2 text-xs font-semibold text-slate-200 border border-slate-700 rounded-lg hover:border-slate-500 hover:bg-slate-800/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authLoading}
              className="px-4 py-2 text-xs font-semibold bg-[#D4A853] text-[#0B0E14] rounded-lg hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {authLoading ? 'Connecting...' : 'Sign In'}
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
