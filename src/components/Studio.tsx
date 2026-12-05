'use client';

import { useEffect, useMemo, useState } from 'react';
import { byQueueOrder, stateOf, type Trip } from '@/lib/sheet';
import { blocking, preflight, type CatalogProduct } from '@/lib/preflight';
import { forecast, formatSlot, relative } from '@/lib/schedule';
import Preview from './Preview';

type Payload = {
  trips: Trip[];
  catalog: CatalogProduct[] | null;
  catalogError: string | null;
  intervalDays: number;
  readAt: string;
};

const LABEL: Record<string, string> = {
  queued: 'Siap terbit',
  half: 'Setengah terbit',
  published: 'Terbit',
  anomalous: 'Perlu diperiksa',
};

const CHIP: Record<string, string> = {
  queued: 'c-hot',
  half: 'c-warn',
  published: 'c-idle',
  anomalous: 'c-warn',
};

export default function Studio() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [interval, setIntervalDays] = useState<number | null>(null);
  const [savingInterval, setSavingInterval] = useState(false);
  const [intervalNote, setIntervalNote] = useState<string | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [savingOrder, setSavingOrder] = useState(false);

  async function load() {
    setBusy(true);
    try {
      const res = await fetch('/api/trips', { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error((await res.json()).message ?? `HTTP ${res.status}`);
      const payload: Payload = await res.json();
      setData(payload);
      setIntervalDays(payload.intervalDays);
      setOrder(null);   // the sheet is the authority again after a reload
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const catalog = useMemo(() => {
    if (!data?.catalog) return undefined;
    return new Map(data.catalog.map((p) => [p.retailerId, p]));
  }, [data]);

  const trips = data?.trips ?? [];
  const fromSheet = trips.filter((t) => stateOf(t) !== 'published').sort(byQueueOrder);
  // While a drag is unsaved the local order wins, so the list does not snap
  // back under the pointer.
  const queued = order
    ? (order.map((id) => fromSheet.find((t) => t.bookingId === id)).filter(Boolean) as Trip[])
    : fromSheet;
  const done = trips.filter((t) => stateOf(t) === 'published');
  const trip = trips.find((t) => t.bookingId === selected) ?? queued[0] ?? trips[0];

  const issues = queued.filter((t) => blocking(preflight(t, catalog)).length).length;
  const slots = useMemo(
    () => forecast(trips, catalog, interval ?? data?.intervalDays),
    [trips, catalog, interval, data?.intervalDays],
  );

  async function saveOrder(next: string[]) {
    setSavingOrder(true);
    setIntervalNote(null);
    try {
      const res = await fetch('/api/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: next }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
      setIntervalNote(body.message);
      setTimeout(() => setIntervalNote(null), 4000);
      await load();
    } catch (e) {
      setIntervalNote((e as Error).message);
      setOrder(null);
    } finally {
      setSavingOrder(false);
    }
  }

  function drop(fromId: string, toId: string) {
    const current = queued.map((t) => t.bookingId);
    const from = current.indexOf(fromId);
    const to = current.indexOf(toId);
    if (from === -1 || to === -1 || from === to) return;

    const next = [...current];
    const [moved] = next.splice(from, 1);
    // After the removal every index above `from` shifted down by one, so
    // inserting at `to` lands after the target when dragging down and before
    // it when dragging up.
    next.splice(to, 0, moved);
    setOrder(next);
    setDragOver(null);
    void saveOrder(next);
  }

  async function saveInterval(days: number) {
    setSavingInterval(true);
    setIntervalNote(null);
    try {
      const res = await fetch('/api/interval', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
      setIntervalNote(body.message);
      setTimeout(() => setIntervalNote(null), 5000);
    } catch (e) {
      setIntervalNote((e as Error).message);
      setIntervalDays(data?.intervalDays ?? null);
    } finally {
      setSavingInterval(false);
    }
  }

  function row(t: Trip, position?: number) {
    const state = stateOf(t);
    const fails = blocking(preflight(t, catalog)).length;
    const cover = t.photos[0];
    const slot = slots.get(t.bookingId);

    return (
      <button
        key={t.bookingId}
        className={`qrow${dragging === t.bookingId ? ' dragging' : ''}${dragOver === t.bookingId ? ' over' : ''}`}
        aria-selected={trip?.bookingId === t.bookingId}
        onClick={() => setSelected(t.bookingId)}
        draggable={position !== undefined && !savingOrder}
        onDragStart={(e) => {
          setDragging(t.bookingId);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', t.bookingId);
        }}
        onDragEnd={() => { setDragging(null); setDragOver(null); }}
        onDragOver={(e) => {
          if (!dragging || position === undefined) return;
          e.preventDefault();
          if (dragging !== t.bookingId) setDragOver(t.bookingId);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const id = e.dataTransfer.getData('text/plain') || dragging;
          if (id) drop(id, t.bookingId);
        }}
      >
        {position !== undefined && (
          <>
            <span className="pos">{position}</span>
            <span className="grip" title="Seret untuk mengubah urutan posting">⋮⋮</span>
          </>
        )}
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={cover.url} alt="" />
        ) : (
          <span className="ph">no img</span>
        )}
        <span className="t">
          <b>{t.bookingId}</b>
          <span>{t.customer || t.crew || '—'}</span>
          <span className="meta">
            <span className={`chip ${fails && state !== 'published' ? 'c-bad' : CHIP[state]}`}>
              {fails && state !== 'published' ? `${fails} perlu perbaikan` : LABEL[state]}
            </span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--faint)' }}>
              {t.photos.length} foto
            </span>
            {slot?.at && (
              <span className="mono" style={{ fontSize: 10, color: 'var(--hot-2)' }}>
                · {relative(slot.at)}
              </span>
            )}
          </span>
        </span>
      </button>
    );
  }

  return (
    <>
      <header>
        <div className="brand">
          <div className="mark">S</div>
          <div>
            <b>Sosmed Studio</b>
            <i>Java Volcano • Publisher</i>
          </div>
        </div>
        <div className="hdr-meta">
          <div className="st">
            <span className={`dot${issues ? ' w' : ''}`} />
            <span>{issues ? 'Ada yang perlu dicek' : 'Siap publish'}</span>
          </div>
          <div className="st mono">{queued.length} antrian</div>
          {interval !== null && (
            <div className="st" title="Jarak minimum antar postingan otomatis">
              <span>Tiap</span>
              <select
                value={interval}
                disabled={savingInterval}
                onChange={(e) => {
                  const days = Number(e.target.value);
                  setIntervalDays(days);
                  void saveInterval(days);
                }}
                style={{
                  font: 'inherit', fontSize: 11.5, border: 0, background: 'transparent',
                  color: 'var(--ink)', fontWeight: 600, cursor: 'pointer',
                }}
              >
                {[1, 2, 3, 4, 5, 6, 7, 10, 14].map((d) => (
                  <option key={d} value={d}>{d} hari</option>
                ))}
              </select>
              {savingInterval && <span style={{ color: 'var(--faint)' }}>…</span>}
            </div>
          )}
          {data?.catalogError && (
            <div className="st" title={data.catalogError}>
              <span className="dot w" />
              <span>Katalog tak terbaca</span>
            </div>
          )}
        </div>
        <div className="hdr-actions">
          <button className="btn" onClick={() => void load()} disabled={busy}>
            {busy ? 'Memuat…' : 'Muat ulang'}
          </button>
          <a className="btn" href="/api/logout">Keluar</a>
        </div>
      </header>

      {intervalNote && (
        <div className="alert" style={{ margin: '10px 20px 0' }}>{intervalNote}</div>
      )}

      <div className="wrap">
        <aside className="queue">
          <div className="qhead">
            <span>Antrian Posting</span>
            <em>{trips.length ? `${trips.length} trip` : ''}</em>
          </div>
          <div className="q-list">
            {!data && !error && <div className="loading">Memuat antrean…</div>}
            {error && <div className="empty"><b>Gagal memuat</b>{error}</div>}
            {data && (
              <>
                <div className="qsec">
                  <span>Antre · {queued.length}</span>
                  <em>{savingOrder ? 'menyimpan…' : queued.length > 1 ? 'seret untuk urutkan' : ''}</em>
                </div>
                {queued.map((t, i) => row(t, i + 1))}
                {done.length > 0 && (
                  <>
                    <div className="qsec"><span>Sudah terbit · {done.length}</span></div>
                    {done.map((t) => row(t))}
                  </>
                )}
              </>
            )}
          </div>
        </aside>

        <main className="work">
          {trip ? (
            <Preview
              trip={trip}
              catalog={catalog}
              catalogError={data?.catalogError ?? null}
              slot={slots.get(trip.bookingId)}
              onSaved={() => void load()}
              onDeleted={(message) => {
                setSelected(null);
                setIntervalNote(message);
                setTimeout(() => setIntervalNote(null), 8000);
                void load();
              }}
            />
          ) : (
            <div className="empty">
              <b>{data ? 'Antrean kosong' : 'Memuat…'}</b>
              {data ? 'Belum ada trip di spreadsheet.' : ''}
            </div>
          )}
        </main>
      </div>
    </>
  );
}
