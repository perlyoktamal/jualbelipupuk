export function formatKg(value: number): string {
  return `${new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value)} kg`;
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(value);
}

export function formatRupiah(value: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(value);
}

export function formatDateTime(isoOrSqlite: string): string {
  const normalized = isoOrSqlite.includes('T') ? isoOrSqlite : isoOrSqlite.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return isoOrSqlite;
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function hasSeasonBreakdown(mt1?: number, mt2?: number, mt3?: number): boolean {
  return (Number(mt1) || 0) + (Number(mt2) || 0) + (Number(mt3) || 0) > 0;
}

export function formatSeasonMt(mt1?: number, mt2?: number, mt3?: number): string | null {
  const m1 = Number(mt1) || 0;
  const m2 = Number(mt2) || 0;
  const m3 = Number(mt3) || 0;
  if (m1 + m2 + m3 <= 0) return null;
  return `MT1 ${formatNumber(m1)} · MT2 ${formatNumber(m2)} · MT3 ${formatNumber(m3)}`;
}

