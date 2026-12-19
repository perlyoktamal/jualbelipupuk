export type FertilizerCode = 'UREA' | 'NPK' | 'ORGANIK';
export type UserRole = 'pemilik' | 'penjaga';
export type PurchaseMode = 'langsung' | 'diwakilkan';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: UserRole;
  is_active: number;
}

export interface StaffMember extends AuthUser {
  nik: string | null;
  created_at: string;
}

export interface FertilizerStock {
  id: number;
  code: FertilizerCode;
  name: string;
  unit: string;
  stock_kg: number;
  price_per_kg: number;
  updated_at: string;
}

export interface Recipient {
  id: number;
  nik: string;
  full_name: string;
  poktan: string;
  village: string;
  commodity: string;
  land_area_ha: number;
  phone: string;
  plan_urea_kg: number;
  plan_urea_mt1_kg?: number;
  plan_urea_mt2_kg?: number;
  plan_urea_mt3_kg?: number;
  quota_urea_kg: number;
  used_urea_kg: number;
  plan_npk_kg: number;
  plan_npk_mt1_kg?: number;
  plan_npk_mt2_kg?: number;
  plan_npk_mt3_kg?: number;
  quota_npk_kg: number;
  used_npk_kg: number;
  plan_organik_kg: number;
  plan_organik_mt1_kg?: number;
  plan_organik_mt2_kg?: number;
  plan_organik_mt3_kg?: number;
  quota_organik_kg: number;
  used_organik_kg: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface AllocationSettings {
  pct_urea: number;
  pct_npk: number;
  pct_organik: number;
  updated_at: string | null;
}

export interface AllocationHistoryRecord {
  id: number;
  pct_urea: number;
  pct_npk: number;
  pct_organik: number;
  note: string;
  operator_name: string;
  created_at: string;
}

export interface TransactionRecord {
  id: number;
  receipt_no: string;
  recipient_id: number;
  recipient_nik: string;
  recipient_name: string;
  recipient_poktan: string;
  fertilizer_code: FertilizerCode;
  fertilizer_name: string;
  quantity_kg: number;
  purchase_mode: PurchaseMode;
  proxy_name: string | null;
  proxy_nik: string | null;
  proxy_relation: string | null;
  has_original_ktp: number;
  has_power_of_attorney: number;
  power_of_attorney_number: string | null;
  special_notes: string | null;
  operator_id: number;
  operator_name: string;
  created_at: string;
}

export interface StockMovement {
  id: number;
  fertilizer_code: FertilizerCode;
  delta_kg: number;
  reason: string;
  nota_number?: string | null;
  operator_name: string;
  created_at: string;
}

export interface DistributorRestockRecord {
  id: number;
  nota_number: string;
  nota_date: string;
  distributor_name: string;
  urea_kg: number;
  npk_kg: number;
  organik_kg: number;
  total_kg: number;
  notes: string;
  operator_id: number;
  operator_name: string;
  created_at: string;
}

export interface MonthlyFertilizerSale {
  fertilizer_code: FertilizerCode;
  fertilizer_name: string;
  total_kg: number;
  transaction_count: number;
  price_per_kg: number;
}

export interface MonthlySalesSummary {
  month_key: string;
  month_label: string;
  total_kg: number;
  total_transactions: number;
  by_fertilizer: MonthlyFertilizerSale[];
}

export interface DashboardPayload {
  storeName: string;
  storeCode: string;
  stocks: FertilizerStock[];
  recipients: Recipient[];
  transactions: TransactionRecord[];
  stockMovements: StockMovement[];
  distributorRestocks: DistributorRestockRecord[];
  staff: StaffMember[];
  allocationSettings: AllocationSettings;
  allocationHistory: AllocationHistoryRecord[];
  monthlySummary: MonthlySalesSummary;
}

export interface RecipientPortalData {
  recipient: Recipient;
  transactions: TransactionRecord[];
  storeName: string;
  storeCode: string;
}
