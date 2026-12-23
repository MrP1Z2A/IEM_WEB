import { consoleSupabase as supabase } from './consoleClient';

export type PackageKey = 'full_school' | 'tuition_center' | 'language_center' | 'tutor';
export type Edition = 'cloud' | 'ssd';
export type SubStatus = 'trial' | 'active' | 'suspended';
export type SchoolState = 'trial' | 'active' | 'grace' | 'overdue' | 'suspended' | 'no_date';
export type PlatformRole = 'owner' | 'finance' | null;
export type PayMethod = 'kbzpay' | 'wavepay' | 'bank' | 'cash' | 'other';

export interface Addons {
  parent_portal?: boolean;
  student_service?: boolean;
  extra_storage?: number;
  extra_students?: number;
  extras?: Partial<Record<string, boolean>>;
}

export interface Subscription {
  edition: Edition;
  package: PackageKey;
  addons: Addons;
  paid_until: string | null;
  status: SubStatus;
  notes: string | null;
  saved: boolean;
}

export interface BillLine { label: string; amount: number; one_time?: boolean }

export interface Quote {
  students: number;
  tier: string;
  lines: BillLine[];
  total: number;
  package: PackageKey;
  edition: Edition;
}

export interface SchoolRow {
  id: string;
  name: string;
  slug: string | null;
  email: string | null;
  phone: string | null;
  created_at: string | null;
  teachers: number;
  subscription: Subscription;
  state: SchoolState;
  quote: Quote;
  unpaid_invoices: number;
}

export interface Invoice {
  id: string;
  number: number;
  school_id: string;
  period: string;
  lines: BillLine[];
  total_mmk: number;
  status: 'unpaid' | 'paid' | 'void';
  created_at: string;
  paid_at: string | null;
}

export interface Payment {
  id: string;
  invoice_id: string | null;
  amount_mmk: number;
  method: PayMethod;
  paid_on: string;
  months: number;
  note: string | null;
}

export interface SchoolDetail {
  subscription: Subscription;
  state: SchoolState;
  quote: Quote;
  invoices: Invoice[];
  payments: Payment[];
}

export interface Tier { max: number; price: number }
export interface PriceList {
  packages: Record<PackageKey, { label: string; tiers: Tier[]; above_rate: number }>;
  addons: {
    parent_portal: { label: string; price: number; included_in: PackageKey[] };
    student_service: { label: string; price: number; included_in: PackageKey[] };
    extra_storage: { label: string; price: number };
    extra_students: { label: string; block: number; discount: number };
  };
  services: Record<PackageKey, { installation: number; onsite_training: number; online_training: number }>;
  ssd: { once: number; per_student: number };
  grace_days: number;
  storage_included_gb?: Partial<Record<PackageKey, number>>;
  platform?: { plan: string; db_limit_mb: number; storage_limit_gb: number };
}

export const PACKAGE_KEYS: PackageKey[] = ['full_school', 'tuition_center', 'language_center', 'tutor'];
export const PACKAGE_LABELS: Record<PackageKey, string> = {
  full_school: 'Full School',
  tuition_center: 'Tuition Center',
  language_center: 'Language Center',
  tutor: 'Tutor',
};
export const METHOD_LABELS: Record<PayMethod, string> = {
  kbzpay: 'KBZPay',
  wavepay: 'WavePay',
  bank: 'Bank transfer',
  cash: 'Cash',
  other: 'Other',
};

export const formatMMK = (n: number | null | undefined) =>
  `${Math.round(Number(n || 0)).toLocaleString('en-US')} MMK`;

const call = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) {
    if ((error as { code?: string }).code === 'PGRST202') {
      throw new Error('The owner console is not set up in the database yet. Run docs/owner/owner_console.sql first.');
    }
    throw new Error(error.message || 'Something went wrong.');
  }
  return data as T;
};

export const ownerApi = {
  async signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(error.message);
  },
  async signOut() {
    await supabase.auth.signOut();
  },
  async currentEmail(): Promise<string | null> {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user || (user as { is_anonymous?: boolean }).is_anonymous) return null;
    return user.email ?? null;
  },
  async isOwner(): Promise<boolean> {
    try {
      return Boolean(await call<boolean>('is_platform_owner'));
    } catch {
      return false;
    }
  },
  /** 'owner', 'finance' or null. Falls back to the older owner check before owner_ops.sql is installed. */
  async platformRole(): Promise<PlatformRole> {
    const { data, error } = await supabase.rpc('platform_role');
    if (!error) return data === 'owner' || data === 'finance' ? data : null;
    if ((error as { code?: string }).code === 'PGRST202') return (await ownerApi.isOwner()) ? 'owner' : null;
    return null;
  },
  overview: () => call<SchoolRow[]>('owner_overview'),
  detail: (schoolId: string) => call<SchoolDetail>('owner_school_detail', { p_school: schoolId }),
  saveSubscription: (schoolId: string, sub: Omit<Subscription, 'saved'>) =>
    call<SchoolDetail>('owner_save_subscription', {
      p_school: schoolId,
      p_edition: sub.edition,
      p_package: sub.package,
      p_addons: sub.addons,
      p_paid_until: sub.paid_until || null,
      p_status: sub.status,
      p_notes: sub.notes || '',
    }),
  createInvoice: (schoolId: string, period: string, extraLines: BillLine[]) =>
    call<SchoolDetail>('owner_create_invoice', { p_school: schoolId, p_period: period, p_extra_lines: extraLines }),
  voidInvoice: (invoiceId: string) => call<SchoolDetail>('owner_void_invoice', { p_invoice: invoiceId }),
  recordPayment: (
    schoolId: string,
    p: { invoiceId: string | null; amount: number; method: PayMethod; paidOn: string; months: number; note: string },
  ) =>
    call<SchoolDetail>('owner_record_payment', {
      p_school: schoolId,
      p_invoice: p.invoiceId,
      p_amount: p.amount,
      p_method: p.method,
      p_paid_on: p.paidOn,
      p_months: p.months,
      p_note: p.note,
    }),
  getPriceList: () => call<PriceList>('owner_get_price_list'),
  savePriceList: (prices: PriceList) => call<PriceList>('owner_save_price_list', { p_prices: prices }),
};
