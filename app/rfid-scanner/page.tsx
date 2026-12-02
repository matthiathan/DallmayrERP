'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import styles from './rfid-scanner.module.css';

type ScanRecord = {
  id: string;
  scannedAt: string;
  readerId: string;
  source: 'USB' | 'Wi-Fi';
  uid: string;
  idDec: string;
  reverseDec: string;
  cardType: string;
};

type RemoteScan = {
  sequence: number;
  id: string;
  scannedAt: string;
  readerId: string;
  uid: string;
  idDec: string;
  reverseDec: string;
  cardType: string;
};

const STORAGE_KEY = 'dallmayr-rfid-hybrid-v6-scans';
const SEQUENCE_KEY = 'dallmayr-rfid-hybrid-v6-sequence';
const BUFFER_TIMEOUT_MS = 1800;
const DUPLICATE_WINDOW_MS = 2500;

function normalizeReverseDec(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits ? digits.padStart(10, '0').slice(-10) : '';
}

function parseUsbLine(line: string): Omit<ScanRecord, 'id' | 'scannedAt'> | null {
  const clean = line.trim();
  if (!clean) return null;

  if (/^\d{1,10}$/.test(clean)) {
    return {
      readerId: 'USB reader',
      source: 'USB',
      uid: '',
      idDec: '',
      reverseDec: normalizeReverseDec(clean),
      cardType: 'RFID card',
    };
  }

  const delimiter = clean.includes('|') ? '|' : clean.includes(',') ? ',' : '';
  if (!delimiter) return null;

  const parts = clean.split(delimiter);
  if (parts.length < 5 || parts[0].trim().toUpperCase() !== 'RFID') return null;

  const reverseDec = normalizeReverseDec(parts[3]);
  if (!reverseDec) return null;

  return {
    readerId: 'USB reader',
    source: 'USB',
    uid: parts[1].trim(),
    idDec: parts[2].trim(),
    reverseDec,
    cardType: parts.slice(4).join(delimiter).trim() || 'RFID card',
  };
}

function isDuplicate(current: ScanRecord[], candidate: ScanRecord) {
  const candidateTime = Date.parse(candidate.scannedAt);
  return current.some((scan) => {
    if (scan.id === candidate.id) return true;
    if (scan.reverseDec !== candidate.reverseDec) return false;

    const uidMatches = !scan.uid || !candidate.uid || scan.uid === candidate.uid;
    if (!uidMatches) return false;

    const existingTime = Date.parse(scan.scannedAt);
    return Number.isFinite(candidateTime)
      && Number.isFinite(existingTime)
      && Math.abs(candidateTime - existingTime) <= DUPLICATE_WINDOW_MS;
  });
}

function addIfNew(current: ScanRecord[], candidate: ScanRecord) {
  return isDuplicate(current, candidate) ? current : [...current, candidate];
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function downloadCsv(scans: ScanRecord[]) {
  const header = ['Number', 'Scanned', 'Reader', 'Transport', 'UID', 'ID (dec)', 'Reverse DEC', 'Card type'];
  const rows = scans.map((scan, index) => [
    String(index + 1),
    scan.scannedAt,
    scan.readerId,
    scan.source,
    scan.uid,
    scan.idDec,
    `="${scan.reverseDec}"`,
    scan.cardType,
  ]);

  const csv = [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `RFID-Scans-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export default function RfidScannerPage() {
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [message, setMessage] = useState('Ready for USB or Wi-Fi RFID scans.');
  const [remoteOnline, setRemoteOnline] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const bufferRef = useRef('');
  const lastKeyAtRef = useRef(0);
  const lastSequenceRef = useRef(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ScanRecord[];
        if (Array.isArray(parsed)) setScans(parsed);
      }
      const savedSequence = Number.parseInt(window.localStorage.getItem(SEQUENCE_KEY) ?? '0', 10);
      if (Number.isFinite(savedSequence) && savedSequence > 0) lastSequenceRef.current = savedSequence;
    } catch {
      // Browser storage is optional; live scanning still works without it.
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scans));
      window.localStorage.setItem(SEQUENCE_KEY, String(lastSequenceRef.current));
    } catch {
      // Ignore storage failures.
    }
  }, [loaded, scans]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.altKey || event.metaKey) return;

      const now = Date.now();
      if (now - lastKeyAtRef.current > BUFFER_TIMEOUT_MS) bufferRef.current = '';
      lastKeyAtRef.current = now;

      if (event.key === 'Enter') {
        const rawLine = bufferRef.current;
        bufferRef.current = '';
        const parsed = parseUsbLine(rawLine);

        if (!parsed) {
          if (rawLine.trim()) setMessage('USB keyboard input detected, but the RFID record format was not recognised.');
          return;
        }

        event.preventDefault();
        const record: ScanRecord = {
          ...parsed,
          id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `usb-${Date.now()}-${Math.random()}`,
          scannedAt: new Date().toISOString(),
        };

        setScans((current) => addIfNew(current, record));
        setMessage(`USB scan received: ${record.reverseDec}`);
        return;
      }

      if (event.key === 'Backspace') {
        bufferRef.current = bufferRef.current.slice(0, -1);
        return;
      }

      if (event.key.length === 1) {
        bufferRef.current += event.key;
        if (bufferRef.current.length > 180) bufferRef.current = bufferRef.current.slice(-180);
      }
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function pollRemote() {
      try {
        const response = await fetch(`/api/rfid/scan?after=${lastSequenceRef.current}`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const payload = await response.json() as { scans?: RemoteScan[]; latestSequence?: number };
        if (cancelled) return;
        setRemoteOnline(true);

        if (typeof payload.latestSequence === 'number' && payload.latestSequence < lastSequenceRef.current) {
          lastSequenceRef.current = 0;
        }

        const incoming = Array.isArray(payload.scans) ? payload.scans : [];
        if (incoming.length) {
          const newest = Math.max(...incoming.map((scan) => scan.sequence));
          lastSequenceRef.current = Math.max(lastSequenceRef.current, newest);

          setScans((current) => {
            let next = current;
            for (const scan of incoming) {
              const candidate: ScanRecord = {
                id: scan.id,
                scannedAt: scan.scannedAt,
                readerId: scan.readerId,
                source: 'Wi-Fi',
                uid: scan.uid,
                idDec: scan.idDec,
                reverseDec: normalizeReverseDec(scan.reverseDec),
                cardType: scan.cardType,
              };
              next = addIfNew(next, candidate);
            }
            return next;
          });

          const latest = incoming[incoming.length - 1];
          setMessage(`Wi-Fi scan received from ${latest.readerId}: ${normalizeReverseDec(latest.reverseDec)}`);
        } else if (typeof payload.latestSequence === 'number') {
          lastSequenceRef.current = Math.max(lastSequenceRef.current, payload.latestSequence);
        }
      } catch {
        if (!cancelled) setRemoteOnline(false);
      }
    }

    void pollRemote();
    const timer = window.setInterval(() => void pollRemote(), 900);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const uniqueCards = useMemo(
    () => new Set(scans.map((scan) => scan.reverseDec)).size,
    [scans],
  );
  const latest = scans.length ? scans[scans.length - 1] : null;

  function clearScans() {
    if (!window.confirm('Clear the scan list stored in this browser?')) return;
    setScans([]);
    setMessage('Local scan list cleared. New USB and Wi-Fi scans will continue to appear.');
  }

  async function copyReverseDec(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(`Copied ${value}`);
    } catch {
      setMessage('Clipboard access was not available.');
    }
  }

  return (
    <main className={styles.page}>
      <section className={styles.shell}>
        <header className={styles.header}>
          <div>
            <div className={styles.brand}>Dallmayr RFID Scanner</div>
            <h1>USB + Wi-Fi card scanning</h1>
            <p>Use the same UNO R4 reader by USB at a computer or remotely over Wi-Fi.</p>
          </div>
          <div className={styles.actions}>
            <button className={styles.secondaryButton} disabled={!scans.length} onClick={() => downloadCsv(scans)} type="button">
              Export for Excel
            </button>
            <button className={styles.dangerButton} disabled={!scans.length} onClick={clearScans} type="button">
              Clear list
            </button>
          </div>
        </header>

        <div className={styles.statusBar} role="status" aria-live="polite">
          <span className={remoteOnline ? styles.statusDot : styles.statusDotOffline} />
          <span>{message}</span>
        </div>

        <section className={styles.stats} aria-label="RFID summary">
          <article className={styles.statCard}>
            <span>Total scans</span>
            <strong>{scans.length}</strong>
          </article>
          <article className={styles.statCard}>
            <span>Unique cards</span>
            <strong>{uniqueCards}</strong>
          </article>
          <article className={styles.statCard}>
            <span>Latest reverse DEC</span>
            <strong className={styles.mono}>{latest?.reverseDec ?? '—'}</strong>
          </article>
          <article className={styles.statCard}>
            <span>Remote relay</span>
            <strong className={styles.readerState}>{remoteOnline ? 'Online' : 'Connecting'}</strong>
          </article>
        </section>

        <section className={styles.cardTools}>
          <article className={styles.toolPanel}>
            <h2>USB mode</h2>
            <p>Plug the UNO R4 into a Windows PC. The firmware opens this page automatically. If Wi-Fi is unavailable, the scan is delivered through USB HID.</p>
            <div className={styles.memoryValue}>
              <span>USB path</span>
              <strong>RC522 → UNO R4 → USB HID → browser</strong>
            </div>
          </article>

          <article className={styles.toolPanel}>
            <h2>Wi-Fi mode</h2>
            <p>Power the reader anywhere with configured Wi-Fi. Scans are sent by HTTPS to this site and appear here without a USB connection to this computer.</p>
            <div className={styles.memoryValue}>
              <span>Remote path</span>
              <strong>RC522 → UNO R4 WiFi → HTTPS → browser</strong>
            </div>
          </article>
        </section>

        <section className={styles.tableCard}>
          <div className={styles.tableHeading}>
            <div>
              <h2>Scanned cards</h2>
              <p>Reverse DEC is kept as exactly 10 digits, including leading zeroes.</p>
            </div>
            <span className={styles.readyBadge}>USB + Wi-Fi</span>
          </div>

          {scans.length ? (
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Time</th>
                    <th>Reader</th>
                    <th>Transport</th>
                    <th>UID</th>
                    <th>ID (dec)</th>
                    <th>Reverse DEC</th>
                    <th>Card type</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {[...scans].reverse().map((scan, reverseIndex) => (
                    <tr key={scan.id}>
                      <td>{scans.length - reverseIndex}</td>
                      <td>{new Date(scan.scannedAt).toLocaleString()}</td>
                      <td>{scan.readerId}</td>
                      <td>{scan.source}</td>
                      <td className={styles.mono}>{scan.uid || '—'}</td>
                      <td className={styles.mono}>{scan.idDec || '—'}</td>
                      <td className={`${styles.mono} ${styles.reverseDec}`}>{scan.reverseDec}</td>
                      <td>{scan.cardType}</td>
                      <td>
                        <button className={styles.copyButton} onClick={() => copyReverseDec(scan.reverseDec)} type="button">
                          Copy
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={styles.emptyState}>
              <strong>Ready for the first scan</strong>
              <span>Use the connected USB reader or a remotely powered Wi-Fi reader.</span>
            </div>
          )}
        </section>

        <p className={styles.footerNote}>
          Browser history is retained locally. The Render relay keeps a short live buffer so remotely scanned cards can reach open scanner pages.
        </p>
      </section>
    </main>
  );
}
