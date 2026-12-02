'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import styles from './rfid-scanner.module.css';

type ScanRecord = {
  id: string;
  scannedAt: string;
  uid: string;
  idDec: string;
  reverseDec: string;
  cardType: string;
};

const STORAGE_KEY = 'dallmayr-rfid-usb-v7-scans';
const BUFFER_TIMEOUT_MS = 1800;

function normalizeReverseDec(value: string) {
  const digits = value.replace(/\D/g, '');
  return digits ? digits.padStart(10, '0').slice(-10) : '';
}

function parseUsbLine(line: string): Omit<ScanRecord, 'id' | 'scannedAt'> | null {
  const clean = line.trim();
  if (!clean) return null;

  if (/^\d{1,10}$/.test(clean)) {
    return {
      uid: '',
      idDec: '',
      reverseDec: normalizeReverseDec(clean),
      cardType: 'RFID card',
    };
  }

  const delimiter = clean.includes(',') ? ',' : clean.includes('|') ? '|' : '';
  if (!delimiter) return null;

  const parts = clean.split(delimiter);
  if (parts.length < 5 || parts[0].trim().toUpperCase() !== 'RFID') return null;

  const reverseDec = normalizeReverseDec(parts[3]);
  if (!reverseDec) return null;

  return {
    uid: parts[1].trim(),
    idDec: parts[2].trim(),
    reverseDec,
    cardType: parts.slice(4).join(delimiter).trim() || 'RFID card',
  };
}

function csvCell(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function downloadCsv(scans: ScanRecord[]) {
  const header = ['Number', 'Scanned', 'UID', 'ID (dec)', 'Reverse DEC', 'Card type'];
  const rows = scans.map((scan, index) => [
    String(index + 1),
    scan.scannedAt,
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
  const [message, setMessage] = useState('Ready for USB RFID scans.');
  const [loaded, setLoaded] = useState(false);
  const bufferRef = useRef('');
  const lastKeyAtRef = useRef(0);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ScanRecord[];
        if (Array.isArray(parsed)) setScans(parsed);
      }
    } catch {
      // Browser storage is optional; live scanning still works without it.
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scans));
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
          if (rawLine.trim()) {
            setMessage('USB input was detected, but the RFID record format was not recognised.');
          }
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

        setScans((current) => [...current, record]);
        setMessage(`USB scan received: ${record.reverseDec}`);
        return;
      }

      if (event.key === 'Backspace') {
        bufferRef.current = bufferRef.current.slice(0, -1);
        return;
      }

      if (event.key.length === 1) {
        bufferRef.current += event.key;
        if (bufferRef.current.length > 180) {
          bufferRef.current = bufferRef.current.slice(-180);
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const uniqueCards = useMemo(
    () => new Set(scans.map((scan) => scan.reverseDec)).size,
    [scans],
  );

  const latest = scans.length ? scans[scans.length - 1] : null;

  function clearScans() {
    if (!window.confirm('Clear the RFID scan list stored in this browser?')) return;
    setScans([]);
    setMessage('Scan list cleared. Ready for the next USB card scan.');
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
            <h1>USB card scanning</h1>
            <p>Connect the Arduino UNO R4 RFID reader by USB and scan directly into this page.</p>
          </div>
          <div className={styles.actions}>
            <button
              className={styles.secondaryButton}
              disabled={!scans.length}
              onClick={() => downloadCsv(scans)}
              type="button"
            >
              Export for Excel
            </button>
            <button
              className={styles.dangerButton}
              disabled={!scans.length}
              onClick={clearScans}
              type="button"
            >
              Clear list
            </button>
          </div>
        </header>

        <div className={styles.statusBar} role="status" aria-live="polite">
          <span className={styles.statusDot} />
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
            <span>Connection</span>
            <strong className={styles.readerState}>USB HID</strong>
          </article>
        </section>

        <section className={styles.cardTools}>
          <article className={styles.toolPanel}>
            <h2>Normal operation</h2>
            <p>Plug the UNO R4 into the Windows PC. The firmware opens this scanner page automatically and sends each card as USB keyboard input.</p>
            <div className={styles.memoryValue}>
              <span>Scan path</span>
              <strong>RC522 → UNO R4 → USB HID → browser</strong>
            </div>
          </article>

          <article className={styles.toolPanel}>
            <h2>No installation required</h2>
            <p>There is no localhost service, Wi-Fi connection, background application or serial-port permission. The UNO R4 behaves as a standard USB HID device.</p>
            <div className={styles.memoryValue}>
              <span>Operator workflow</span>
              <strong>Plug in → page opens → scan</strong>
            </div>
          </article>
        </section>

        <section className={styles.tableCard}>
          <div className={styles.tableHeading}>
            <div>
              <h2>Scanned cards</h2>
              <p>Reverse DEC is kept as exactly 10 digits, including leading zeroes.</p>
            </div>
            <span className={styles.readyBadge}>USB ready</span>
          </div>

          {scans.length ? (
            <div className={styles.tableWrap}>
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Time</th>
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
                      <td className={styles.mono}>{scan.uid || '—'}</td>
                      <td className={styles.mono}>{scan.idDec || '—'}</td>
                      <td className={`${styles.mono} ${styles.reverseDec}`}>{scan.reverseDec}</td>
                      <td>{scan.cardType}</td>
                      <td>
                        <button
                          className={styles.copyButton}
                          onClick={() => copyReverseDec(scan.reverseDec)}
                          type="button"
                        >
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
              <strong>Ready for the first USB scan</strong>
              <span>Present a supported RFID card to the RC522 reader.</span>
            </div>
          )}
        </section>

        <p className={styles.footerNote}>
          Scan history is stored locally in this browser until you clear it. Excel export preserves the 10-digit Reverse DEC value.
        </p>
      </section>
    </main>
  );
}
