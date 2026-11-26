/**
 * Modified for GymOS Phase 1: WhatsApp automation and Browserbase are disabled
 * under the zero-paid-infrastructure and no-WhatsApp architecture.
 */
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib-whatsapp.ts");

export function isWhatsAppRemoteConfigured(): boolean {
  return false;
}

export function isWhatsAppBlockedOnVercelServerless(): boolean {
  return true;
}

export interface WhatsAppMessage {
  phoneNumber: string;
  message: string;
}

export interface WhatsAppSession {
  browser: null;
  context: null;
  page: null;
  isAuthenticated: boolean;
}

class WhatsAppService {
  private session: WhatsAppSession = {
    browser: null,
    context: null,
    page: null,
    isAuthenticated: false,
  };

  async initialize(): Promise<void> {
    logger.info("WhatsApp integration is disabled in GymOS");
  }

  async checkAuthentication(): Promise<boolean> {
    return false;
  }

  async sendMessage(_phoneNumber: string, _message: string): Promise<boolean> {
    return false;
  }

  async sendBulkMessages(
    messages: WhatsAppMessage[],
    _delayMs: number = 0,
  ): Promise<{ success: number; failed: number; errors: string[] }> {
    return {
      success: 0,
      failed: messages.length,
      errors: messages.map(() => "WhatsApp integration is disabled in GymOS"),
    };
  }

  async close(): Promise<void> {
    this.session.isAuthenticated = false;
  }

  getStatus(): { isAuthenticated: boolean; hasSession: boolean; disabled: boolean } {
    return {
      isAuthenticated: false,
      hasSession: false,
      disabled: true,
    };
  }
}

let whatsappInstance: WhatsAppService | null = null;

export function getWhatsAppService(): WhatsAppService {
  if (!whatsappInstance) {
    whatsappInstance = new WhatsAppService();
  }
  return whatsappInstance;
}

export { WhatsAppService };
export default WhatsAppService;
