import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Routes, Route } from 'react-router';
import './index.css';
import './glass.css';
import { qc } from './api';
import { watchProblems } from './clientErrors';
import { App, Home } from './App';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';

import { Navigate } from 'react-router';
import { PrintRx } from './pages/PrintRx';

import { PatientLink } from './pages/PatientLink';
import { Display } from './pages/Display';
import { NotFound } from './ui';
import { useLocation, useParams } from 'react-router';

/** Pages load when first opened, so sign-in and the calendar come up fast. Once the app is idle the rest are fetched too:
 *  every page still opens with no internet, as before. */
const loaders: (() => Promise<unknown>)[] = [];
function page(load: () => Promise<React.ComponentType<any>>) { loaders.push(load); return React.lazy(() => load().then((c) => ({ default: c }))); }
const Patients = page(() => import('./pages/Patients').then((m) => m.Patients));
const Encounter = page(() => import('./pages/Encounter').then((m) => m.Encounter));
const Worklist = page(() => import('./pages/Worklist').then((m) => m.Worklist));
const Reports = page(() => import('./pages/Reports').then((m) => m.Reports));
const TestReports = page(() => import('./pages/TestReports').then((m) => m.TestReports));
const Calls = page(() => import('./pages/Followups').then((m) => m.Calls));
const Inbox = page(() => import('./pages/Inbox').then((m) => m.Inbox));
const Help = page(() => import('./pages/Help').then((m) => m.Help));
const Clinic = page(() => import('./pages/Clinic').then((m) => m.Clinic));
const Settings = page(() => import('./pages/Settings').then((m) => m.Settings));
const Platform = page(() => import('./pages/Platform').then((m) => m.Platform));
const AuditLog = page(() => import('./pages/Privacy').then((m) => m.AuditLog));
const Expenses = page(() => import('./pages/Expenses').then((m) => m.Expenses));
const Accounts = page(() => import('./pages/Accounts').then((m) => m.Accounts));
const ProcFormBuilder = page(() => import('./pages/ProcFormBuilder').then((m) => m.ProcFormBuilder));
const ProcSessionPage = page(() => import('./pages/ProcSession').then((m) => m.ProcSessionPage));
const Pharmacy = page(() => import('./pages/Pharmacy').then((m) => m.Pharmacy));
const InventoryPage = page(() => import('./pages/Pharmacy').then((m) => m.InventoryPage));
const Billing = page(() => import('./billing').then((m) => m.Billing));
const fetchRest = async () => { for (const l of loaders) await l().catch(() => {}); };
window.addEventListener('load', () => setTimeout(fetchRest, 4000));
// A new version was put live while this tab was open, so its old page files are gone: save what is open and load the new version, once.
window.addEventListener('vite:preloadError', (e) => {
  const last = Number(sessionStorage.getItem('reloaded-at') ?? 0);
  if (!navigator.onLine || Date.now() - last < 60_000) return;
  e.preventDefault(); sessionStorage.setItem('reloaded-at', String(Date.now()));
  window.dispatchEvent(new Event('app:save-now')); setTimeout(() => location.reload(), 800);
});
watchProblems();

/** A fresh pad per patient: keyed on the id, nothing from patient A's pad can carry over (or autosave) into patient B's. */
function EncounterById() { return <Encounter key={useParams().id} />; }
/** An old address (Today, Front desk, Appointments, Follow-ups) goes to the page that replaced it, keeping its query (?book=1, ?arrive=1…). */
function Moved({ to, add = '' }: { to: string; add?: string }) {
  const q = new URLSearchParams(useLocation().search); new URLSearchParams(add).forEach((v, k) => q.set(k, v));
  const s = q.toString();
  return <Navigate to={s ? `${to}?${s}` : to} replace />;
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/print/:id" element={<PrintRx />} />
          <Route path="/a/:slug/:token" element={<PatientLink />} />
          <Route path="/display/:slug/:token" element={<Display />} />
          <Route element={<App />}>
            <Route index element={<Home />} />
            {/* ponytail: the old Overview (pages/Overview.tsx) is parked; its address, and the Dashboard's, go to Reports */}
            <Route path="/overview" element={<Navigate to="/reports" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            {['/today', '/today/week', '/queue', '/appointments', '/calendar', '/bookings'].map((p) => <Route key={p} path={p} element={<Moved to="/dashboard" />} />)}
            <Route path="/booking" element={<Moved to="/dashboard" add="book=1" />} />
            <Route path="/patients" element={<Patients />} />
            <Route path="/patients/:id" element={<Patients />} />
            <Route path="/encounter/:id" element={<EncounterById />} />
            <Route path="/worklist" element={<Worklist />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/billing" element={<Billing />} />
            <Route path="/tests" element={<TestReports />} />
            <Route path="/calls" element={<Calls />} />
            <Route path="/whatsapp" element={<Inbox />} />
            <Route path="/followups" element={<Moved to="/calls" />} />
            <Route path="/help" element={<Help />} />

            <Route path="/clinic" element={<Clinic />} />
            <Route path="/pharmacy" element={<Pharmacy />} />
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/procedures/:id/form" element={<ProcFormBuilder />} />
            <Route path="/procedure-sessions/:id" element={<ProcSessionPage />} />

            <Route path="/expenses" element={<Expenses />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/platform" element={<Platform />} />
            <Route path="/audit" element={<AuditLog />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
