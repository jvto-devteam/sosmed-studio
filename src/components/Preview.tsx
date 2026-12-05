'use client';

import { useEffect, useState } from 'react';
import { stateOf, type Trip } from '@/lib/sheet';
import { blocking, preflight, trailingLink, type CatalogProduct } from '@/lib/preflight';
import { formatSlot, relative, type Forecast } from '@/lib/schedule';
import { prepare } from '@/lib/prepare';

/** Instagram collapses near 125 characters, Facebook nearer 480. */
const FOLD = { ig: 125, fb: 480 };

function fold(text: string, limit: number, expanded: boolean): [string, boolean] {
  const t = text.trim();
  if (expanded || t.length <= limit) return [t, false];
  return [t.slice(0, limit).replace(/\s+\S*$/, ''), true];
}

/**
 * The publisher drops ONLY the caption's trailing package link, and only when
 * that whole last line is the URL. Striking through every link would show
 * behaviour the code never has.
 */
function renderCaption(text: string, isInstagram: boolean, link: string | null) {
  const lines = text.split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;

  return lines.map((line, i) => {
    const isLink = i === last && link !== null && line.trim() === link;
    const key = `${i}-${line.slice(0, 12)}`;

    if (isLink) {
      return isInstagram ? (
        <span key={key} style={{ opacity: 0.55, textDecoration: 'line-through' }}>
          {line}
          {'\n'}
        </span>
      ) : (
        <span key={key}>
          <a href={line.trim()} target="_blank" rel="noopener noreferrer">{line}</a>
          {'\n'}
        </span>
      );
    }

    const parts = line.split(/(#\w+|@\w+)/g);
    return (
      <span key={key}>
        {parts.map((p, j) =>
          /^[#@]\w+$/.test(p) ? (
            <span key={j} style={{ color: 'var(--hot-2)', fontWeight: 600 }}>{p}</span>
          ) : (
            p
          ),
        )}
        {'\n'}
      </span>
    );
  });
}

/** Facebook lays photos out by count, so the preview has to as well. */
function fbLayout(n: number) {
  if (n <= 1) return { cols: 'cols-1', shown: 1, extra: 0, name: 'Satu foto' };
  if (n === 2) return { cols: 'cols-2', shown: 2, extra: 0, name: 'Dua berdampingan' };
  if (n === 3) return { cols: 'cols-3', shown: 3, extra: 0, name: 'Grid 3' };
  if (n === 4) return { cols: 'cols-2', shown: 4, extra: 0, name: 'Grid 2×2' };
  return { cols: 'cols-2', shown: 4, extra: n - 4, name: `Grid • +${n - 4} lainnya` };
}

export default function Preview({
  trip,
  catalog,
  catalogError,
  slot,
  onSaved,
  onDeleted,
}: {
  trip: Trip;
  catalog?: Map<string, CatalogProduct>;
  catalogError: string | null;
  slot?: Forecast;
  onSaved: () => void;
  onDeleted: (message: string) => void;
}) {
  const [idx, setIdx] = useState(0);
  const [xIg, setXIg] = useState(false);
  const [xFb, setXFb] = useState(false);

  // Local edits, so the preview reacts as you type without a round trip. The
  // sheet is only touched when Simpan is pressed.
  const [caption, setCaption] = useState(trip.caption);
  const [photos, setPhotos] = useState(trip.photos);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [armed, setArmed] = useState(false);
  const [armedDel, setArmedDel] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draftUrl, setDraftUrl] = useState('');

  function removePhoto(i: number) {
    setPhotos(photos.filter((_, j) => j !== i));
    setIdx(0);
  }

  /** Upload through crew-portal so the file lands beside every other trip photo. */
  async function uploadInto(i: number, file: File) {
    setBusy('upload');
    setNote(null);
    try {
      const ready = await prepare(file);
      const form = new FormData();
      form.append('photo', ready);
      form.append('name', `${trip.bookingId}-${photos[i].label}`);

      const res = await fetch('/api/upload', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);

      setPhotos(photos.map((p, j) => (j === i ? { ...p, url: data.url } : p)));
      setEditing(null);
      setIdx(i);
      setNote({ kind: 'ok', text: 'Foto diunggah. Tekan Simpan perubahan untuk menuliskannya.' });
    } catch (e) {
      setNote({ kind: 'bad', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  function replacePhoto(i: number, url: string) {
    const trimmed = url.trim();
    if (!trimmed) return;
    setPhotos(photos.map((p, j) => (j === i ? { ...p, url: trimmed } : p)));
    setEditing(null);
    setDraftUrl('');
    setIdx(i);
  }

  // A different trip means a different draft; keep them from bleeding across.
  useEffect(() => {
    setCaption(trip.caption);
    setPhotos(trip.photos);
    setIdx(0);
    setNote(null);
    setArmed(false);
    setArmedDel(false);
  }, [trip.bookingId, trip.caption, trip.photos]);

  const draft: Trip = { ...trip, caption, photos };
  const checks = preflight(draft, catalog);
  const photosChanged =
    photos.length !== trip.photos.length ||
    photos.some((p, i) => p.url !== trip.photos[i]?.url || p.label !== trip.photos[i]?.label);
  const dirty = caption !== trip.caption || photosChanged;

  async function send(path: string, body: unknown, label: string) {
    setBusy(label);
    setNote(null);
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(trip.bookingId)}/${path}`, {
        method: path === 'publish' ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
      setNote({ kind: 'ok', text: data.message ?? 'Tersimpan.' });
      onSaved();
    } catch (e) {
      setNote({ kind: 'bad', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const blocked = blocking(checks).length > 0;
  /** Anything already public keeps its row and photos. */
  const partlyPublic = trip.uploadedIg || trip.uploadedFb;

  async function remove() {
    setBusy('delete');
    setNote(null);
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(trip.bookingId)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? `HTTP ${res.status}`);
      onDeleted(data.message);
    } catch (e) {
      setNote({ kind: 'bad', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  /** Two narrow writes rather than one row write, and only for what changed. */
  async function save() {
    if (caption !== trip.caption) await send('caption', { caption }, 'save');
    if (photosChanged) {
      await send('photos', { photos }, 'save');
    }
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= photos.length) return;
    const next = [...photos];
    [next[from], next[to]] = [next[to], next[from]];
    setPhotos(next);
    setIdx(to);
  }

  /** Drag to reorder. Dropping downward lands after the target; inserting
   *  before in both directions makes a downward drag feel like it did nothing. */
  function drop(fromUrl: string, toIndex: number) {
    const from = photos.findIndex((p) => p.url === fromUrl);
    if (from === -1 || from === toIndex) return;
    const next = [...photos];
    const [moved] = next.splice(from, 1);
    // After the removal every index above `from` has shifted down by one, so
    // inserting at toIndex lands after the target when dragging down and
    // before it when dragging up - which is what both gestures should do.
    next.splice(toIndex, 0, moved);
    setPhotos(next);
    setIdx(next.findIndex((p) => p.url === fromUrl));
    setOver(null);
  }

  const link = trailingLink(caption);
  const state = stateOf(trip);
  const product = trip.packageCode ? catalog?.get(trip.packageCode) : undefined;

  const cursor = Math.min(idx, Math.max(photos.length - 1, 0));
  const cover = photos[cursor];
  const [, igCut] = fold(caption, FOLD.ig, xIg);
  const [, fbCut] = fold(caption, FOLD.fb, xFb);
  const layout = fbLayout(photos.length);

  return (
    <>
      <div className="wtop">
        <div>
          <h1>
            {trip.bookingId} <span>• {trip.customer || '—'}</span>
          </h1>
          <p>
            {trip.crew || '—'}
            {trip.instagramUsernames.length > 0 && ` • @${trip.instagramUsernames.join(', @')}`}
            {' • '}
            <span className="mono">{trip.packageCode || 'tanpa kode paket'}</span>
            {' • baris '}
            {trip.rowNumber}
          </p>
          {slot && (
            <p style={{ marginTop: 6 }}>
              {slot.at ? (
                <>
                  <span className="chip c-hot">{relative(slot.at)}</span>{' '}
                  <span className="mono" style={{ fontSize: 11.5 }}>{formatSlot(slot.at)}</span>{' '}
                  <span style={{ color: 'var(--faint)', fontSize: 11.5 }}>
                    {slot.reason === 'repair'
                      ? '· melengkapi platform yang tertinggal, tidak menunggu gerbang 4 hari'
                      : `· antrean ke-${slot.position}, paling cepat`}
                  </span>
                </>
              ) : slot.reason === 'blocked' ? (
                <span className="chip c-bad">Tidak akan diambil sampai pemeriksaan lolos</span>
              ) : (
                <span className="chip c-idle">Sudah terbit</span>
              )}
            </p>
          )}
        </div>
        <div className="sp" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {state !== 'published' && (
            <>
              <button
                className={`btn btn-del${armedDel ? ' arm' : ''}`}
                disabled={partlyPublic || busy !== null}
                title={partlyPublic ? 'Sudah terbit di salah satu platform, tidak bisa dihapus' : undefined}
                onClick={() => {
                  if (!armedDel) { setArmedDel(true); setTimeout(() => setArmedDel(false), 4000); return; }
                  setArmedDel(false);
                  void remove();
                }}
              >
                {busy === 'delete' ? 'Menghapus…' : armedDel ? 'Yakin hapus trip & fotonya?' : 'Hapus'}
              </button>
              <button
                className="btn"
                disabled={!dirty || busy !== null}
                onClick={() => void save()}
              >
                {busy === 'save' ? 'Menyimpan…' : dirty ? 'Simpan perubahan' : 'Tersimpan'}
              </button>
              <button
                className={`btn btn-p${armed ? ' arm' : ''}`}
                disabled={blocked || dirty || busy !== null}
                title={
                  dirty ? 'Simpan dulu sebelum posting'
                    : blocked ? 'Masih ada pemeriksaan yang gagal' : undefined
                }
                onClick={() => {
                  if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 4000); return; }
                  setArmed(false);
                  void send('publish', undefined, 'publish');
                }}
              >
                {busy === 'publish' ? 'Mengirim…' : armed ? 'Yakin posting sekarang?' : 'Posting sekarang →'}
              </button>
            </>
          )}
        </div>
      </div>

      {note && (
        <div className="alert" style={note.kind === 'ok'
          ? { background: 'var(--ok-bg)', color: 'var(--ok)', borderColor: 'transparent' }
          : { background: 'var(--bad-bg)', color: 'var(--bad)', borderColor: 'transparent' }}>
          {note.text}
        </div>
      )}

      {state === 'anomalous' && (
        <div className="alert">
          <b>Ditandai terbit di Instagram tanpa stempel waktu.</b> Kombinasi itu tidak bisa
          dihasilkan kode — publisher selalu menulis keduanya bersamaan. Kemungkinan diubah manual,
          dan trip ini tidak akan pernah terbit selama ditandai TRUE.
        </div>
      )}

      {catalogError && (
        <div className="alert">
          <b>Katalog Instagram Shop tidak terbaca.</b> {catalogError} — pemeriksaan produk
          dilewati, bukan dinyatakan gagal.
        </div>
      )}

      <div className="pf">
        {checks.map((c) => (
          <div key={c.key}>
            <i className={c.settled && (c.ok || !c.advisory) ? (c.ok ? 'p' : 'f') : 'u'}>
              {c.settled ? (c.ok ? '✓' : '!') : '?'}
            </i>
            <span>
              <b>{c.label}</b>
              <span>{c.detail}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="cols">
        <div className="box" id="pv-ig">
          <h2>
            Instagram Carousel
            <span className="sp">
              {photos.length} foto • {cursor + 1}/{photos.length || 1}
            </span>
          </h2>
          <div className="ph-head">
            <span className="av ig">JV</span>
            <span>
              <b>javavolcanotouroperator</b>
              <span>
                {trip.instagramUsernames.length
                  ? `bersama @${trip.instagramUsernames[0]}`
                  : 'tanpa collaborator'}
              </span>
            </span>
          </div>
          <div className="ig-wrap">
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover.url} alt={cover.label} />
            ) : (
              <div style={{ aspectRatio: '4/5', display: 'grid', placeItems: 'center', background: '#111', color: '#666' }}>
                belum ada foto
              </div>
            )}
            <span className="count">{cursor + 1}/{photos.length || 1}</span>
            {product && <span className="badge">◫ {trip.packageCode}</span>}
            <button className="ig-nav prev" onClick={() => setIdx(Math.max(0, cursor - 1))} disabled={cursor === 0}>‹</button>
            <button className="ig-nav next" onClick={() => setIdx(Math.min(photos.length - 1, cursor + 1))} disabled={cursor >= photos.length - 1}>›</button>
          </div>
          <div className="ig-dots">
            {photos.map((p, i) => (
              <i key={p.url} className={i === cursor ? 'on' : ''} />
            ))}
          </div>
          <div className="cap" style={{ whiteSpace: 'pre-wrap' }}>
            {renderCaption(fold(caption, FOLD.ig, xIg)[0], true, link)}
            {igCut && (
              <span className="more" onClick={() => setXIg(!xIg)}> … {xIg ? 'lebih sedikit' : 'selengkapnya'}</span>
            )}
          </div>
          <div className="why">
            Link dibuang — tag produk yang jadi tautannya. URL di caption Instagram tidak bisa diklik.
          </div>
        </div>

        <div className="box" id="pv-fb">
          <h2>
            Facebook<span className="sp">{layout.name}</span>
          </h2>
          <div className="ph-head">
            <span className="av fb">JV</span>
            <span>
              <b>Java Volcano Tour Operator</b>
              <span>Baru saja • 🌐</span>
            </span>
          </div>
          <div className="cap" style={{ whiteSpace: 'pre-wrap' }}>
            {renderCaption(fold(caption, FOLD.fb, xFb)[0], false, link)}
            {fbCut && (
              <span className="more" onClick={() => setXFb(!xFb)}> … {xFb ? 'lebih sedikit' : 'Lihat selengkapnya'}</span>
            )}
          </div>
          <div className={`fb-img ${layout.cols}`}>
            {photos.slice(0, layout.shown).map((p, i) =>
              i === layout.shown - 1 && layout.extra > 0 ? (
                <div className="more-count" key={p.url} data-more={`+${layout.extra}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" />
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.url} src={p.url} alt="" />
              ),
            )}
          </div>
          <div className="fb-acts">
            <span>👍 Suka</span>
            <span>💬 Komentar</span>
            <span>↗ Bagikan</span>
          </div>
          <div className="why">
            Link dipertahankan dan bisa diklik. Tanpa tag produk, tanpa collaborator — Graph API
            tidak menyediakan keduanya.
          </div>
        </div>
      </div>

      <div className="cols">
        <div className="box">
          <h2>Caption<span className="sp">{caption.length} karakter</span></h2>
          <div className="in">
            <textarea
              id="cap"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              disabled={state === 'published'}
              spellCheck={false}
            />
            <div className="meter">
              <span>{caption.length} karakter</span>
              <div className="bar">
                <i style={{ width: `${Math.min(100, (caption.length / 2200) * 100)}%` }} />
              </div>
              <span>2200</span>
            </div>
          </div>
        </div>

        <div className="box">
          <h2>Urutan foto<span className="sp">yang pertama jadi sampul</span></h2>
          <div className="in">
            {photos.map((p, i) => (
              <div
                className={`ord${dragging === p.url ? ' dragging' : ''}${over === p.url ? ' over' : ''}`}
                key={p.url}
                draggable={state !== 'published'}
                onDragStart={(e) => {
                  setDragging(p.url);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', p.url);
                }}
                onDragEnd={() => { setDragging(null); setOver(null); }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  if (dragging !== p.url) setOver(p.url);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const url = e.dataTransfer.getData('text/plain') || dragging;
                  if (url) drop(url, i);
                }}
              >
                <span className="grip" title="Seret untuk mengubah urutan">⋮⋮</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" />
                <b>{p.label}</b>
                {i === 0 && <span className="cv">SAMPUL</span>}
                <button className="mv" onClick={() => move(i, i - 1)}
                        disabled={i === 0 || state === 'published'}>↑</button>
                <button className="mv" onClick={() => move(i, i + 1)}
                        disabled={i === photos.length - 1 || state === 'published'}>↓</button>
                <button className="mv" title="Ganti URL foto"
                        onClick={() => { setEditing(editing === i ? null : i); setDraftUrl(p.url); }}
                        disabled={state === 'published'}>✎</button>
                <button className="mv del" title={
                          photos.length <= 2 ? 'Carousel butuh minimal 2 foto' : 'Hapus foto'}
                        onClick={() => removePhoto(i)}
                        disabled={photos.length <= 2 || state === 'published'}>✕</button>
              </div>
            ))}
            {editing !== null && photos[editing] && (
              <div className="swap">
                <label>Ganti URL untuk <b>{photos[editing].label}</b></label>
                <input
                  value={draftUrl}
                  onChange={(e) => setDraftUrl(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') replacePhoto(editing, draftUrl); }}
                  placeholder="https://…"
                  autoFocus
                  spellCheck={false}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <button className="btn" onClick={() => replacePhoto(editing, draftUrl)}
                          disabled={busy !== null}>Pakai URL ini</button>
                  <label className="btn" style={{ cursor: busy ? 'wait' : 'pointer' }}>
                    {busy === 'upload' ? 'Mengunggah…' : 'Unggah berkas…'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      disabled={busy !== null}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void uploadInto(editing, f);
                      }}
                    />
                  </label>
                  <button className="btn" onClick={() => { setEditing(null); setDraftUrl(''); }}
                          disabled={busy !== null}>Batal</button>
                </div>
                <p style={{ margin: '8px 0 0', fontSize: 11.5, color: 'var(--muted)' }}>
                  Berkas yang diunggah disimpan lewat crew-portal dan dipaskan ke 4:5 lebih dulu,
                  sama seperti foto yang dikirim crew. URL yang ditempel harus https dan benar-benar
                  bisa diambil sebagai gambar.
                </p>
              </div>
            )}
            <p style={{ margin: '10px 0 0', fontSize: 11.5, color: 'var(--muted)' }}>
              Seret barisnya atau pakai ↑ ↓ untuk urutan · ✎ ganti URL · ✕ hapus. Foto pertama jadi sampul.
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
