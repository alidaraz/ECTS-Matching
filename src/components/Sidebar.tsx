import React from 'react';
import {
  FilePenLine,
  FolderCheck,
  GraduationCap,
  Home,
  PanelLeftClose,
  PanelLeftOpen,
  SearchCheck,
  UserCog,
  X,
} from 'lucide-react';
import type { ActiveRoute, ProfileSettings } from '../types/evaluation';

interface SidebarProps {
  activeRoute: ActiveRoute;
  onNavigate: (route: ActiveRoute) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  savedCount: number;
  profile: ProfileSettings;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeRoute,
  onNavigate,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  savedCount,
  profile,
}) => {
  const initials = (profile.logoMonogram || 'ZS').slice(0, 3).toUpperCase();

  const handleNav = (route: ActiveRoute) => {
    onNavigate(route);
    onCloseMobile();
  };

  const navItemClass = (isActive: boolean) =>
    `w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
      isActive
        ? 'bg-slate-900 text-white'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
    }`;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 select-none">
      {/* Brand Row */}
      <div className="flex items-center justify-between h-16 px-4 border-b border-slate-200 shrink-0">
        {!collapsed ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <GraduationCap className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm tracking-tight text-slate-900 truncate leading-tight">
                Zynome Scholar
              </div>
              <div className="text-[10px] text-slate-500 truncate leading-tight">
                Credential Intelligence · By Zynome Core
              </div>
            </div>
          </div>
        ) : (
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center mx-auto">
            <GraduationCap className="w-4 h-4" aria-hidden="true" />
          </div>
        )}

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
        >
          {collapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex items-center justify-center p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Account Header */}
      <div className="px-3 py-4 border-b border-slate-200">
        <div
          className={`flex items-center gap-3 px-2 py-2 rounded-lg bg-slate-50 border border-slate-200 ${
            collapsed ? 'justify-center' : ''
          }`}
        >
          <div className="w-8 h-8 rounded-md bg-blue-700 text-white text-xs font-semibold flex items-center justify-center shrink-0 font-mono-tabular">
            {initials}
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 truncate">
                Personal Account
              </div>
              <div className="text-xs text-slate-500 truncate">
                {profile.counselorName}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Navigation Menus */}
      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 space-y-6 overflow-y-auto">
        <div>
          {!collapsed && (
            <div className="px-3 mb-2 text-xs font-semibold text-slate-400">
              Application Menu
            </div>
          )}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => handleNav('home')}
              aria-current={activeRoute === 'home' ? 'page' : undefined}
              className={navItemClass(activeRoute === 'home' || activeRoute === 'wizard')}
              title="Home"
            >
              <Home className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span>Home</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNav('letter-studio')}
              aria-current={activeRoute === 'letter-studio' ? 'page' : undefined}
              className={navItemClass(activeRoute === 'letter-studio')}
              title="SOP & Letter Studio"
            >
              <FilePenLine className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate">SOP &amp; Letter Studio</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNav('course-finder')}
              aria-current={activeRoute === 'course-finder' ? 'page' : undefined}
              className={navItemClass(activeRoute === 'course-finder')}
              title="Course & Country Finder"
            >
              <SearchCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate">Course &amp; Country Finder</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNav('my-evaluations')}
              aria-current={activeRoute === 'my-evaluations' ? 'page' : undefined}
              className={navItemClass(activeRoute === 'my-evaluations')}
              title="My Evaluations"
            >
              <FolderCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed && (
                <span className="flex-1 flex items-center justify-between">
                  <span>My Evaluations</span>
                  <span className="text-xs font-mono-tabular opacity-75">
                    {savedCount}
                  </span>
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200">
          {!collapsed && (
            <div className="px-3 mb-2 text-xs font-semibold text-slate-400">
              Settings Menu
            </div>
          )}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => handleNav('profile')}
              aria-current={activeRoute === 'profile' ? 'page' : undefined}
              className={navItemClass(activeRoute === 'profile')}
              title="Brand & Counselor Settings"
            >
              <UserCog className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span className="truncate">Brand &amp; Counselor Settings</span>}
            </button>
          </div>
        </div>
      </nav>

      {/* Bottom Summary Note */}
      {!collapsed && (
        <div className="px-4 py-3 border-t border-slate-200 text-xs text-slate-500">
          Credential Intelligence · By Zynome Core
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`no-print hidden lg:block shrink-0 transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-[260px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          className="no-print fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Mobile Sidebar Drawer */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 w-[260px] transform transition-transform duration-200 lg:hidden ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {sidebarContent}
      </aside>
    </>
  );
};
