import { beforeEach, describe, expect, it } from "vitest";
import { contextoDaConversa } from "../server/services/conversationContextService";
import { recordCommunication, upsertLead } from "../server/store/db";
import { getDb } from "../server/store/schema";

/**
 * O contexto que a Clara lê é a CONVERSA, não o log de tentativas.
 *
 * Quando a cobrança falhou oito vezes (gateway fora do ar), as oito ficaram no histórico
 * como falas dela. A rodada seguinte leu "CLARA: ESSENCIAL R$ 899" várias vezes e concluiu
 * que já tinha cobrado — o cliente ficou sem cobrança e sem resposta.
 */

const LEAD = "lead-contexto";

function msg(direction: "inbound" | "outbound", status: string, texto: string, segundos: number, hook?: string) {
  const quando = new Date(Date.now() + segundos * 1000).toISOString();
  recordCommunication({
    leadId: LEAD,
    channel: "whatsapp",
    direction,
    status: status as any,
    message: texto,
    hook,
    createdAt: quando,
    sentAt: quando,
  });
}

describe("contexto da conversa", () => {
  beforeEach(() => {
    upsertLead(
      {
        id: LEAD,
        name: "Lead contexto",
        phone: "+55 61 90000-0200",
        category: "barbearia",
        city: "Brasilia",
        state: "DF",
        pipelineStatus: "negotiating",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as any,
      { skipDedup: true } as any,
    );
    getDb().prepare("DELETE FROM communications WHERE lead_id = ?").run(LEAD);
  });

  it("tentativa que falhou não vira fala da Clara", () => {
    msg("inbound", "received", "quero o profissional", 0);
    msg("outbound", "failed", "cobrança que não saiu", 1);
    msg("outbound", "failed", "cobrança que não saiu 2", 2);

    const ctx = contextoDaConversa(LEAD);
    const textos = ctx.turnos.map((t) => t.texto);
    expect(textos).toContain("quero o profissional");
    expect(textos.some((t) => /cobrança que não saiu/.test(t))).toBe(false);
  });

  it("mensagem entregue aparece normalmente", () => {
    msg("inbound", "received", "oi", 0);
    msg("outbound", "sent", "olá! tudo bem?", 1);
    const ctx = contextoDaConversa(LEAD);
    expect(ctx.turnos.map((t) => t.texto)).toEqual(["oi", "olá! tudo bem?"]);
  });

  it("página com entrega falhada não conta como entregue", () => {
    msg("inbound", "received", "manda a página", 0);
    msg("outbound", "failed", "https://exemplo.pages.dev/barbearia", 1, "pagina_unica");
    msg("outbound", "sent", "mandei o link acima", 2);
    const ctx = contextoDaConversa(LEAD);
    expect(JSON.stringify(ctx)).not.toContain("exemplo.pages.dev");
  });

  it("a última mensagem registrada é a última que aconteceu", () => {
    msg("inbound", "received", "primeira", 0);
    msg("outbound", "sent", "resposta", 1);
    msg("outbound", "failed", "falhou depois", 2);
    const ctx = contextoDaConversa(LEAD);
    expect(ctx.turnos[ctx.turnos.length - 1].texto).toBe("resposta");
  });
});
