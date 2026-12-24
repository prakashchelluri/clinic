import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { post, qc, ApiError } from '../api';
import { Icon } from '../ui';
import { useTheme } from '../App';
import { ClinicSky, skyAt } from '../clinicSky';
import '../login.css';

/** Demo accounts show only on a development build, or a demo build made with VITE_DEMO_LOGIN=1. Never on a real clinic's sign-in. */
const SHOW_DEMO = import.meta.env.DEV || import.meta.env.VITE_DEMO_LOGIN === '1';
const DEMO = SHOW_DEMO ? [
  ['owner@demo.clinic', 'Owner'],
  ['doctor2@demo.clinic', 'Doctor'],
  ['reception@demo.clinic', 'Reception'],
  ['procedures@demo.clinic', 'Coordinator'],
  ['assistant@demo.clinic', 'Junior doctor'],
  ['pharmacy@demo.clinic', 'Pharmacy'],
  ...(import.meta.env.DEV ? [['superadmin@cubott.in', 'CUBOTT admin']] : []), // the platform account: development only
] : [];

const WRONG = 'That email or password is not right.';
const inClinic = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...o });

export function Login() {
  useTheme(); // the login follows the light or dark choice kept on this device
  const nav = useNavigate();
  const [f, setF] = useState({ email: '', password: SHOW_DEMO ? 'demo1234' : '', tenant: '' }); // never a pre-filled password outside a demo build
  const [clinics, setClinics] = useState<{ slug: string; name: string }[] | null>(null);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const sp = new URLSearchParams(location.search);
  const [blocked, setBlocked] = useState<string | null>(sp.get('blocked'));
  const idle = sp.get('idle');
  const [show, setShow] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10000); return () => clearInterval(t); }, []);
  const sky = skyAt(Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })));
  const submit = async (e?: React.FormEvent, email = f.email, tenant = f.tenant) => {
    e?.preventDefault(); setErr(''); setBusy(true);
    try { await post('/auth/login', { email, password: f.password, tenant: tenant || undefined }); qc.clear(); nav('/', { viewTransition: true }); }
    catch (x: any) {
      if (x instanceof ApiError && x.body.code === 'CHOOSE_CLINIC') setClinics(x.body.clinics);
      else if (x instanceof ApiError && x.body.code === 'IP_NOT_ALLOWED') setBlocked(x.body.ip ?? '');
      else if (!(x instanceof ApiError) || x.status === 0 || x.status >= 500) setErr("Can't reach the server. Check the internet and try again."); // no answer (status 0) or a server fault is not a wrong password
      else if (x.body.code === 'TOO_MANY_ATTEMPTS') setErr(`Too many wrong attempts. Try again in ${Math.ceil((x.body.retryAfterSeconds ?? 600) / 60)} minutes.`);
      else setErr(WRONG);
    } finally { setBusy(false); }
  };
  return (
    // a click on the scenery puts the cursor in the email box instead of losing it
    <div className="lg" data-sky={sky} onMouseDown={(e) => { if (!(e.target as Element).closest('.lg-card, .lg-demo')) { e.preventDefault(); document.getElementById('login-email')?.focus(); } }}>
      <ClinicSky at={sky} />
      <header className="lg-top">
        <div className="lg-brand"><img src="/cubott.png" alt="" />Cubott OPD</div>
        <div className="lg-now"><span>{inClinic(now, { weekday: 'long' })} {inClinic(now, { day: 'numeric', month: 'long' })}, </span>{inClinic(now, { hour: 'numeric', minute: '2-digit', hour12: true })}</div>
      </header>

      <main className="lg-card anim-fade-up">
        <h1>Sign in to your clinic</h1>
        {blocked !== null && <div className="lg-note is-stop" role="alert">
          <b>Not available from here</b>
          This clinic's app can be used only from the clinic's internet. If you are at the clinic, the owner has been told and can allow this connection.
          {blocked && <small>Your address: {blocked}</small>}
        </div>}
        {idle && blocked === null && <div className="lg-note">Signed out after {idle} minutes without use, to keep patient details safe on a shared computer.</div>}
        <form onSubmit={submit}>
          <div className="lg-in"><label htmlFor="login-email">Email</label><input id="login-email" autoFocus type="email" placeholder="you@clinic.in" autoComplete="username" required aria-invalid={err === WRONG} value={f.email} onChange={(e) => { setF({ ...f, email: e.target.value }); setClinics(null); }} /></div>
          <div className="lg-in"><label htmlFor="login-password">Password</label><input id="login-password" type={show ? 'text' : 'password'} autoComplete="current-password" required aria-invalid={err === WRONG} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <button type="button" className="lg-eye" aria-label="Show password" aria-pressed={show} onClick={() => setShow(!show)}><Icon name="eye" /></button></div>
          {clinics && <div className="lg-note lg-clinics">This email belongs to more than one clinic. Which one?{clinics.map((c) => <button type="button" key={c.slug} disabled={busy} onClick={() => submit(undefined, f.email, c.slug)}>{c.name}<Icon name="chevR" /></button>)}</div>}
          {err && <p className="lg-err" role="alert">{err}</p>}
          {!clinics && <button className="lg-go" disabled={busy}>{busy ? 'Signing in…' : 'Login'}<Icon name="chevR" /></button>}
        </form>
        <p className="lg-forgot">Forgot your password? The clinic owner can reset it.</p>
      </main>

      {/* SHOW_DEMO is fixed at build time, so a clinic's build carries none of this */}
      {SHOW_DEMO && <div className="lg-demo"><span>Demo</span>{DEMO.map(([e, role]) => <button type="button" key={e} disabled={busy} onClick={() => submit(undefined, e)}>{role}</button>)}</div>}
    </div>
  );
}
