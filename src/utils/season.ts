import type { FertilizerCode, Recipient, TransactionRecord } from '../types.ts';

export interface PlantingSeasonInfo {
  mt: 1 | 2 | 3;
  code: 'MT 1' | 'MT 2' | 'MT 3';
  shortMonths: string;
  label: string;
  year: number;
  startMonth: number; // 1-12 inclusive
  endMonth: number; // 1-12 inclusive
}

/**
 * Planting seasons split into 4-month windows:
 * - MT 1: Jan - Apr (months 1..4)
 * - MT 2: Mei - Agt (months 5..8)
 * - MT 3: Sep - Des (months 9..12)
 */
export function getPlantingSeason(date: Date = new Date()): PlantingSeasonInfo {
  const year = date.getFullYear();
  const month = date.getMonth() + 1; // 1..12

  if (month <= 4) {
    return {
      mt: 1,
      code: 'MT 1',
      shortMonths: 'Jan–Apr',
      label: `MT 1 (Jan–Apr ${year})`,
      year,
      startMonth: 1,
      endMonth: 4,
    };
  }
  if (month <= 8) {
    return {
      mt: 2,
      code: 'MT 2',
      shortMonths: 'Mei–Agt',
      label: `MT 2 (Mei–Agt ${year})`,
      year,
      startMonth: 5,
      endMonth: 8,
    };
  }
  return {
    mt: 3,
    code: 'MT 3',
    shortMonths: 'Sep–Des',
    label: `MT 3 (Sep–Des ${year})`,
    year,
    startMonth: 9,
    endMonth: 12,
  };
}

export function getSeasonDateBounds(season: PlantingSeasonInfo): { start: string; end: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(season.year, season.endMonth, 0).getDate();
  return {
    start: `${season.year}-${pad(season.startMonth)}-01 00:00:00`,
    end: `${season.year}-${pad(season.endMonth)}-${pad(lastDay)} 23:59:59`,
  };
}

export function isTimestampInSeason(isoOrSqlite: string, season: PlantingSeasonInfo): boolean {
  if (!isoOrSqlite) return false;
  const normalized = isoOrSqlite.includes('T') ? isoOrSqlite : isoOrSqlite.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return false;
  const month = d.getMonth() + 1;
  return d.getFullYear() === season.year && month >= season.startMonth && month <= season.endMonth;
}

export function getRecipientSeasonPlan(
  recipient: Partial<Recipient>,
  code: FertilizerCode,
  mt: 1 | 2 | 3
): { mt1: number; mt2: number; mt3: number; activePlan: number; hasSeasonData: boolean; planTotal: number; quotaTotal: number; usedTotal: number } {
  let mt1 = 0;
  let mt2 = 0;
  let mt3 = 0;
  let planTotal = 0;
  let quotaTotal = 0;
  let usedTotal = 0;

  if (code === 'UREA') {
    mt1 = Number(recipient.plan_urea_mt1_kg) || 0;
    mt2 = Number(recipient.plan_urea_mt2_kg) || 0;
    mt3 = Number(recipient.plan_urea_mt3_kg) || 0;
    planTotal = Number(recipient.plan_urea_kg) || 0;
    quotaTotal = Number(recipient.quota_urea_kg) || 0;
    usedTotal = Number(recipient.used_urea_kg) || 0;
  } else if (code === 'NPK') {
    mt1 = Number(recipient.plan_npk_mt1_kg) || 0;
    mt2 = Number(recipient.plan_npk_mt2_kg) || 0;
    mt3 = Number(recipient.plan_npk_mt3_kg) || 0;
    planTotal = Number(recipient.plan_npk_kg) || 0;
    quotaTotal = Number(recipient.quota_npk_kg) || 0;
    usedTotal = Number(recipient.used_npk_kg) || 0;
  } else {
    mt1 = Number(recipient.plan_organik_mt1_kg) || 0;
    mt2 = Number(recipient.plan_organik_mt2_kg) || 0;
    mt3 = Number(recipient.plan_organik_mt3_kg) || 0;
    planTotal = Number(recipient.plan_organik_kg) || 0;
    quotaTotal = Number(recipient.quota_organik_kg) || 0;
    usedTotal = Number(recipient.used_organik_kg) || 0;
  }

  const seasonSum = mt1 + mt2 + mt3;
  const activePlan = mt === 1 ? mt1 : mt === 2 ? mt2 : mt3;
  return {
    mt1,
    mt2,
    mt3,
    activePlan,
    hasSeasonData: seasonSum > 0,
    planTotal: planTotal > 0 ? planTotal : seasonSum,
    quotaTotal,
    usedTotal,
  };
}

export interface SeasonQuotaSnapshot {
  hasSeasonData: boolean;
  season: PlantingSeasonInfo;
  mtPlanKg: number;
  mtApprovedKg: number;
  mtUsedKg: number;
  mtRemainingKg: number;
  annualRemainingKg: number;
}

export function computeSeasonQuotaSnapshot(
  recipient: Partial<Recipient>,
  code: FertilizerCode,
  usedInSeasonKg: number,
  season: PlantingSeasonInfo = getPlantingSeason()
): SeasonQuotaSnapshot {
  const info = getRecipientSeasonPlan(recipient, code, season.mt);
  const annualRemainingKg = Math.max(0, info.quotaTotal - info.usedTotal);

  if (!info.hasSeasonData) {
    return {
      hasSeasonData: false,
      season,
      mtPlanKg: 0,
      mtApprovedKg: info.quotaTotal,
      mtUsedKg: usedInSeasonKg,
      mtRemainingKg: annualRemainingKg,
      annualRemainingKg,
    };
  }

  const ratio = info.planTotal > 0 ? info.quotaTotal / info.planTotal : 1;
  const mtApprovedKg = Math.min(info.quotaTotal, Math.round(info.activePlan * ratio));
  const mtRemainingKg = Math.max(0, Math.min(annualRemainingKg, mtApprovedKg - usedInSeasonKg));

  return {
    hasSeasonData: true,
    season,
    mtPlanKg: info.activePlan,
    mtApprovedKg,
    mtUsedKg: usedInSeasonKg,
    mtRemainingKg,
    annualRemainingKg,
  };
}

export function sumUsedInSeasonFromTransactions(
  transactions: TransactionRecord[],
  recipientId: number,
  code: FertilizerCode,
  season: PlantingSeasonInfo
): number {
  return transactions.reduce((sum, tx) => {
    if (tx.recipient_id !== recipientId) return sum;
    if (tx.fertilizer_code !== code) return sum;
    if (!isTimestampInSeason(tx.created_at, season)) return sum;
    return sum + (Number(tx.quantity_kg) || 0);
  }, 0);
}
