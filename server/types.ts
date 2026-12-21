import type { Slot } from './time.ts';

export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';
export const LANGS: Lang[] = ['en', 'hinglish', 'hi', 'ta'];

export type Reason =
  | 'CUSTOMER_NOT_REACHABLE' | 'ADDRESS_ISSUE' | 'FUTURE_DELIVERY_REQUESTED' | 'CUSTOMER_REFUSED' | 'COD_NOT_READY';

export interface Address { line1: string; landmark?: string | null; city?: string; pincode: string }

export interface Ndr {
  ndr_id: string; awb: string; brand: string; reason_code: string; courier_remark?: string; attempt_no?: number;
  attempted_at: string; payment_mode: string; cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: Address; items: { sku: string; name: string; qty: number }[]; status?: string;
}

export interface TmsShipment {
  awb: string; status: string; payment_mode: string; address: Address;
  next_attempt: { date: string; slot: Slot } | null; opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[]; payment_link?: string | null;
}

export type Action = 'reattempt' | 'address' | 'payment-mode' | 'rto' | 'opt-out';
export type Outcome = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'closed_politely';
