import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RemoteRfidScan = {
  sequence: number;
  id: string;
  readerId: string;
  uid: string;
  idDec: string;
  reverseDec: string;
  cardType: string;
  firmware: string;
  scannedAt: string;
};

type RfidStore = {
  nextSequence: number;
  scans: RemoteRfidScan[];
};

declare global {
  var __dallmayrRfidStore: RfidStore | undefined;
}

function store(): RfidStore {
  if (!globalThis.__dallmayrRfidStore) {
    globalThis.__dallmayrRfidStore = { nextSequence: 1, scans: [] };
  }
  return globalThis.__dallmayrRfidStore;
}

function safeEqual(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cleanText(value: unknown, maxLength: number) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function normalizeReverseDec(value: unknown) {
  const digits = cleanText(value, 20).replace(/\D/g, '');
  if (!digits) return '';
  return digits.padStart(10, '0').slice(-10);
}

export async function GET(request: NextRequest) {
  const afterRaw = request.nextUrl.searchParams.get('after') ?? '0';
  const after = Number.parseInt(afterRaw, 10);
  const minimum = Number.isFinite(after) && after > 0 ? after : 0;
  const current = store();
  const scans = current.scans.filter((scan) => scan.sequence > minimum).slice(-250);

  return NextResponse.json(
    {
      scans,
      latestSequence: current.nextSequence - 1,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}

export async function POST(request: NextRequest) {
  const expectedKey = process.env.RFID_DEVICE_KEY ?? '';
  const suppliedKey = request.headers.get('x-rfid-key') ?? '';

  if (!expectedKey) {
    return NextResponse.json({ error: 'RFID remote upload is not configured.' }, { status: 503 });
  }

  if (!suppliedKey || !safeEqual(suppliedKey, expectedKey)) {
    return NextResponse.json({ error: 'Unauthorized RFID reader.' }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const readerId = cleanText(body.readerId, 64);
  const uid = cleanText(body.uid, 64);
  const idDec = cleanText(body.idDec, 32).replace(/[^0-9]/g, '');
  const reverseDec = normalizeReverseDec(body.reverseDec);
  const cardType = cleanText(body.cardType, 80);
  const firmware = cleanText(body.firmware, 64);

  if (!readerId || !uid || !idDec || reverseDec.length !== 10 || !cardType) {
    return NextResponse.json({ error: 'Incomplete RFID scan payload.' }, { status: 400 });
  }

  const current = store();
  const sequence = current.nextSequence++;
  const record: RemoteRfidScan = {
    sequence,
    id: `remote-${sequence}`,
    readerId,
    uid,
    idDec,
    reverseDec,
    cardType,
    firmware,
    scannedAt: new Date().toISOString(),
  };

  current.scans.push(record);
  if (current.scans.length > 500) {
    current.scans.splice(0, current.scans.length - 500);
  }

  return NextResponse.json({ ok: true, scan: record }, { status: 201 });
}
