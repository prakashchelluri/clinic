import { useMutation } from '@tanstack/react-query';
import { post, del, errText, qc } from './api';
import { Avatar, Icon, toast, ask } from './ui';

/** A phone photo is large and may carry its place: keep the middle square at 256 px, as a fresh JPG. */
async function squareJpg(f: File): Promise<string> {
  const img = await createImageBitmap(f); const n = Math.min(img.width, img.height); const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256); g.drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 256, 256);
  return c.toDataURL('image/jpeg', 0.88);
}

/** A staff member's photo: the calendar's headings, the staff list and the top row show it. Without one they show the initials. */
export function PhotoUpload({ id, name, url, onChanged }: { /** the doctor or the account, 'me' for your own; none until the person is saved */ id: string | null; name: string; url?: string; onChanged?: () => void }) {
  const done = () => { qc.invalidateQueries({ queryKey: ['config'] }); onChanged?.(); };
  const to = id === 'me' ? '/me/photo' : `/admin/people/${id}/photo`;
  const up = useMutation({
    mutationFn: async (f: File) => { if (!['image/png', 'image/jpeg'].includes(f.type)) throw new Error('TYPE'); return post(to, { mime: 'image/jpeg', dataBase64: await squareJpg(f) }); },
    onSuccess: () => { toast('Photo saved'); done(); },
    onError: (e: any) => toast(e?.message === 'TYPE' || e?.name === 'InvalidStateError' ? 'Use a JPG or PNG picture' : errText(e), 'err'),
  });
  const rm = useMutation({ mutationFn: () => del(to), onSuccess: () => { toast('Photo removed', 'info'); done(); }, onError: (e: any) => toast(errText(e), 'err') });
  const askRemove = async () => { if (await ask({ title: 'Remove the photo?', body: 'The initials show in its place. You can add one again any time.', confirmLabel: 'Remove' })) rm.mutate(); };
  const busy = up.isPending || rm.isPending;
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-surface-2 p-3.5">
      <Avatar name={name || '?'} photo={url} size="h-[72px] w-[72px] text-xl" />
      <div className="min-w-0"><b className="block text-sm font-semibold">Photo</b>
        <div className="mb-2 mt-0.5 text-xs text-muted">Shown on the calendar, in the staff list and beside the name at the top. JPG or PNG.</div>
        {!id ? <div className="text-xs text-muted">Save this person first, then add their photo.</div> : <div className="flex flex-wrap gap-2">
          <label className={`btn btn-sm cursor-pointer focus-within:outline-2 focus-within:outline-clay ${busy ? 'pointer-events-none opacity-50' : ''}`}>{up.isPending ? 'Uploading…' : url ? 'Change photo' : 'Add photo'}
            <input type="file" className="sr-only" aria-label={url ? 'Change photo' : 'Add photo'} accept="image/png,image/jpeg" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up.mutate(f); }} /></label>
          {url && <button type="button" className="btn btn-sm" disabled={busy} onClick={askRemove}>Remove</button>}</div>}
      </div>
    </div>
  );
}

/** A small picture printed on paper: the clinic's logo or a doctor's signature. PNG or JPG, up to 1 MB; replace or remove any time. */
export function PictureUpload({ url, uploadTo, label, hint, empty, wide, maxMb = 1, onChanged }: { url: string | null | undefined; uploadTo: string; label: string; hint: string; empty: string; wide?: boolean; maxMb?: number; onChanged?: () => void }) {
  const done = () => { qc.invalidateQueries({ queryKey: ['config'] }); onChanged?.(); };
  const up = useMutation({
    mutationFn: async (f: File) => {
      if (!['image/png', 'image/jpeg'].includes(f.type)) throw new Error('TYPE');
      if (f.size > maxMb * 1024 * 1024) throw new Error('TOO_LARGE');
      const dataBase64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
      return post(uploadTo, { mime: f.type, dataBase64 });
    },
    onSuccess: () => { toast(`${label} saved`); done(); },
    onError: (e: any) => toast(e?.message === 'TOO_LARGE' || e?.body?.code === 'TOO_LARGE' ? `Keep the picture under ${maxMb} MB` : e?.message === 'TYPE' ? 'Use a PNG or JPG picture' : errText(e), 'err'),
  });
  const rm = useMutation({ mutationFn: () => del(uploadTo), onSuccess: () => { toast(`${label} removed`, 'info'); done(); }, onError: (e: any) => toast(errText(e), 'err') });
  const askRemove = async () => { if (await ask({ title: `Remove the ${label.toLowerCase()}?`, body: 'Prints from now on go without it. You can upload one again any time.', confirmLabel: 'Remove' })) rm.mutate(); };
  const busy = up.isPending || rm.isPending;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <span className={`grid shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-line-2 bg-white ${wide ? 'h-16 w-48' : 'h-16 w-16'}`}>
        {url ? <img src={url} alt={label} className="max-h-full max-w-full object-contain" /> : <span className="px-2 text-center text-xs text-muted">{empty}</span>}
      </span>
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <label className={`btn btn-sm cursor-pointer ${busy ? 'pointer-events-none opacity-50' : ''}`}><Icon name="plus" className="h-3.5 w-3.5" />{up.isPending ? 'Uploading…' : url ? 'Replace' : 'Upload'}
            <input type="file" className="sr-only" aria-label={`Upload ${label.toLowerCase()}`} accept="image/png,image/jpeg" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up.mutate(f); }} /></label>
          {url && <button type="button" className="btn btn-sm btn-ghost text-rose" disabled={busy} onClick={askRemove}>Remove</button>}
        </div>
        <div className="text-xs text-muted">{hint}</div>
      </div>
    </div>
  );
}
