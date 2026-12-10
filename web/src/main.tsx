import { StrictMode, Suspense, lazy, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { BarChart3, Compass, FileText, Globe, LayoutDashboard, Lightbulb, Link2, Megaphone, Menu, Search, Settings as SettingsIcon, Target, X } from 'lucide-react';
import './index.css';
import { Spinner } from './components/ui';
import { useJobs } from './lib/hooks';

const Overview = lazy(() => import('./pages/Overview'));
const Websites = lazy(() => import('./pages/Websites'));
const WebsiteDetail = lazy(() => import('./pages/WebsiteDetail'));
const Campaigns = lazy(() => import('./pages/Campaigns'));
const CampaignDetail = lazy(() => import('./pages/CampaignDetail'));
const TargetPages = lazy(() => import('./pages/TargetPages'));
const Seo = lazy(() => import('./pages/Seo'));
const Distribution = lazy(() => import('./pages/Distribution'));
const Referrals = lazy(() => import('./pages/Referrals'));
const Ideas = lazy(() => import('./pages/Ideas'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Settings = lazy(() => import('./pages/Settings'));

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/websites', label: 'Websites', icon: Globe },
  { to: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { to: '/target-pages', label: 'Target Pages', icon: Target },
  { to: '/seo', label: 'SEO Discovery', icon: Search },
  { to: '/distribution', label: 'Content Distribution', icon: FileText },
  { to: '/referrals', label: 'Referral Opportunities', icon: Link2 },
  { to: '/ideas', label: 'Content Generator', icon: Lightbulb },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const jobs = useJobs();
  const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="grid h-8 w-8 place-items-center rounded-lg bg-slate-900 text-emerald-400">
          <Compass className="h-4.5 w-4.5" />
        </div>
        <div>
          <div className="text-sm font-semibold leading-tight">Organic Traffic</div>
          <div className="text-xs leading-tight text-slate-500">Engine</div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 px-3" aria-label="Main">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            onClick={onNavigate}
            className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
          >
            <n.icon className="h-4 w-4" />
            {n.label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-slate-200 px-5 py-4 text-xs text-slate-500">
        {active.length ? (
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
            {active.length} background job{active.length > 1 ? 's' : ''} running
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Idle · genuine traffic only
          </div>
        )}
      </div>
    </div>
  );
}

function Layout() {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <Sidebar />
      </aside>
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Compass className="h-4 w-4" /> Organic Traffic Engine
        </div>
        <button className="btn-ghost btn-sm" onClick={() => setOpen(true)} aria-label="Open menu">
          <Menu className="h-5 w-5" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl">
            <button className="btn-ghost btn-sm absolute right-3 top-4" onClick={() => setOpen(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
            <Sidebar onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        <Suspense fallback={<Spinner />} key={loc.pathname}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/websites" element={<Websites />} />
            <Route path="/websites/:id" element={<WebsiteDetail />} />
            <Route path="/campaigns" element={<Campaigns />} />
            <Route path="/campaigns/:id" element={<CampaignDetail />} />
            <Route path="/target-pages" element={<TargetPages />} />
            <Route path="/seo" element={<Seo />} />
            <Route path="/distribution" element={<Distribution />} />
            <Route path="/referrals" element={<Referrals />} />
            <Route path="/ideas" element={<Ideas />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<div className="text-sm text-slate-500">Page not found.</div>} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Layout />
    </BrowserRouter>
  </StrictMode>,
);
