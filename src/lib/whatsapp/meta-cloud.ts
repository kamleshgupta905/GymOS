/**
 * Modified for GymOS Phase 1: Meta WhatsApp Cloud API is disabled.
 */
export function isMetaWabaConfigured(): boolean {
  return false;
}

export type MetaWabaSendResult =
  | { ok: true; messageId: string }
  | { ok: false; reason: string };

export async function sendMetaWabaText(
  _toPhone: string,
  _body: string,
): Promise<MetaWabaSendResult> {
  return { ok: false, reason: "whatsapp_disabled_in_gymos" };
}
