import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Sliders,
  Droplets,
  FlaskConical,
  Wrench,
  Minimize2,
  Warehouse,
  ShieldCheck,
  Truck,
  Scale,
  FileSpreadsheet,
  BookOpen,
  Settings,
  Menu,
  X,
  ClipboardList,
  Beaker,
  TrendingUp,
  Lightbulb,
} from 'lucide-react';
import { usePlant } from '../context/PlantContext';
import { useAutomation } from '../context/AutomationContext';
import { OperatorIntakeDrawer } from '../components/OperatorIntakeDrawer';

export const NAV_ITEMS = [
  { to: '/', label: 'Command Centre', icon: LayoutDashboard },
  { to: '/configuration', label: 'ETP Process Configuration', icon: Sliders },
  { to: '/generation', label: 'Sludge Generation', icon: Droplets },
  { to: '/chemicals', label: 'Daily Chemical Consumption', icon: Beaker },
  { to: '/characterisation', label: 'Sludge Characterisation', icon: FlaskConical },
  { to: '/handling', label: 'Handling Performance', icon: Wrench },
  { to: '/volume-reduction', label: 'Volume Reduction', icon: Minimize2 },
  { to: '/inventory', label: 'Storage and Inventory', icon: Warehouse },
  { to: '/storage-forecast', label: 'Storage Forecasting', icon: TrendingUp },
  { to: '/compliance', label: 'Compliance Management', icon: ShieldCheck },
  { to: '/disposal', label: 'Transportation and Disposal', icon: Truck },
  { to: '/technology', label: 'Technology and Cost Analysis', icon: Scale },
  { to: '/recommendations', label: 'Handling Recommendations', icon: Lightbulb },
  { to: '/reports', label: 'Reports and Analytics', icon: FileSpreadsheet },
  { to: '/references', label: 'Reference Documents', icon: BookOpen },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { plants, activePlant, activePlantId, setActivePlantId } = usePlant();
  const { isIntakeOpen, setIsIntakeOpen, runState } = useAutomation();
  const location = useLocation();
  const navigate = useNavigate();

  const currentNav = NAV_ITEMS.find((n) => n.to === location.pathname) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:shrink-0 bg-slate-900 text-slate-100 border-r border-slate-800">
        <div className="px-5 py-4 border-b border-slate-800">
          <div className="text-base font-bold tracking-tight text-white">ETP Sludge Intelligence</div>
          <div className="text-sm text-slate-400 mt-0.5">Industrial Sludge Monitoring</div>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-1" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-sm text-slate-400">
          <div>Local SQLite Storage</div>
          <div className="text-slate-500 mt-0.5 truncate">{activePlant?.location || 'Plant configuring'}</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/60" onClick={() => setMobileOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-slate-900 text-slate-100 flex flex-col h-full">
            <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold text-white">ETP Sludge Intelligence</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-slate-300 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-0.5" aria-label="Mobile Navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-3 py-2.5 rounded text-sm font-medium ${
                        isActive ? 'bg-teal-700 text-white' : 'text-slate-300 hover:bg-slate-800'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="hidden sm:block text-sm text-slate-500 truncate">
              <span>{activePlant?.industry_name || 'ETP Plant'}</span>
              <span className="mx-1.5 text-slate-300">/</span>
              <span className="font-semibold text-slate-800">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 sm:flex-initial justify-end">
            <label htmlFor="active-plant-select" className="sr-only">
              Active Industrial Plant
            </label>
            <select
              id="active-plant-select"
              value={activePlantId}
              onChange={(e) => setActivePlantId(Number(e.target.value))}
              className="text-sm border border-slate-300 rounded px-2 sm:px-3 py-2 bg-white text-slate-800 min-w-0 max-w-[120px] sm:max-w-[230px] lg:max-w-[260px] truncate"
            >
              {plants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.plant_code} · {p.industry_name}
                </option>
              ))}
            </select>
            <button
              type="button"
              id="toggle-operator-intake-btn"
              onClick={() => setIsIntakeOpen((prev) => !prev)}
              aria-pressed={isIntakeOpen}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-sm font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                isIntakeOpen
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
              }`}
            >
              <ClipboardList className="w-4 h-4 shrink-0 text-teal-600" />
              <span className="sm:hidden">Intake</span>
              <span className="hidden sm:inline">
                {runState === 'running' ? 'Intake Active...' : 'Operator Intake'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/generation')}
              className="px-2.5 sm:px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded transition-colors whitespace-nowrap shrink-0"
            >
              <span className="sm:hidden">Log</span>
              <span className="hidden sm:inline">Log Daily Operation</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {/* Persistent One-Way Operator Log Intake Side Box */}
      <OperatorIntakeDrawer />
    </div>
  );
}
