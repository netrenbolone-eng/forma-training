/**
 * Extension point for a future payment integration.
 * The current product intentionally uses manual payment tracking only.
 * Do not add provider secrets to VITE_* variables or the browser bundle.
 */
export type PaymentInvoiceRequest = {
  accessLinkId: string
  amountMinor: number
  currency: string
  description: string
  paidUntil: string
}

export type PaymentInvoice = { providerInvoiceId: string; checkoutUrl: string }
export type VerifiedPayment = { accessLinkId: string; paidUntil: string; providerEventId: string }

export interface PaymentProviderAdapter {
  createInvoice(input: PaymentInvoiceRequest): Promise<PaymentInvoice>
  verifyWebhook(payload: unknown, signature: string): Promise<VerifiedPayment | null>
}

/** Manual mode is the only enabled mode in this release. */
export const paymentMode: 'manual' | 'provider' = 'manual'
export const paymentProvider: PaymentProviderAdapter | null = null
