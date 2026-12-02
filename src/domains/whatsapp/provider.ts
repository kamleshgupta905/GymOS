export type ProviderResult =
  | { status: "SUBMITTED"; messageId: string }
  | { status: "FAILED" | "UNKNOWN"; errorCode: string; pause: boolean };
export interface WhatsAppProvider {
  send(input: {
    senderId?: string;
    provider?: string;
    messageBody?: string | null;
    phoneNumberId: string;
    token: string;
    to: string;
    templateName: string;
    languageCode: string;
    parameters: string[];
  }): Promise<ProviderResult>;
}
/** Official Cloud API templates only. No automatic retry after a network timeout. */
export class MetaCloudProvider implements WhatsAppProvider {
  async send(
    input: Parameters<WhatsAppProvider["send"]>[0],
  ): Promise<ProviderResult> {
    const version = process.env.META_GRAPH_API_VERSION;
    if (!version || !/^v\d+\.\d+$/.test(version))
      return {
        status: "FAILED",
        errorCode: "GRAPH_VERSION_NOT_CONFIGURED",
        pause: true,
      };
    try {
      const response = await fetch(
        `https://graph.facebook.com/${version}/${encodeURIComponent(input.phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${input.token}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: input.to,
            type: "template",
            template: {
              name: input.templateName,
              language: { code: input.languageCode },
              ...(input.parameters.length
                ? {
                    components: [
                      {
                        type: "body",
                        parameters: input.parameters.map((text) => ({
                          type: "text",
                          text,
                        })),
                      },
                    ],
                  }
                : {}),
            },
          }),
        },
      );
      const data = (await response.json()) as {
        messages?: Array<{ id: string }>;
        error?: { code?: number };
      };
      if (response.ok && data.messages?.[0]?.id)
        return { status: "SUBMITTED", messageId: data.messages[0].id };
      // A 5xx or malformed success can occur after acceptance. Never retry blindly.
      if (response.ok || response.status >= 500)
        return {
          status: "UNKNOWN",
          errorCode: "UNCERTAIN_PROVIDER_RESPONSE",
          pause: true,
        };
      return {
        status: "FAILED",
        errorCode: `META_${data.error?.code ?? response.status}`,
        pause:
          response.status === 429 ||
          response.status === 401 ||
          response.status === 403 ||
          [130429, 131048, 131049, 368].includes(data.error?.code ?? 0),
      };
    } catch {
      return {
        status: "UNKNOWN",
        errorCode: "NETWORK_OR_RESPONSE_UNCERTAIN",
        pause: true,
      };
    }
  }
}
export function normalizeWhatsAppPhone(phone: string) {
  let normalized = phone.replace(/\D/g, "");
  // Preserve the existing Indian local-number convention; international values retain their prefix.
  if (/^[6-9]\d{9}$/.test(normalized)) normalized = `91${normalized}`;
  return normalized;
}
export function clickToChat(phone: string, message: string) {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!/^\d{10,15}$/.test(normalized))
    throw new Error("Use an international phone number");
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}
