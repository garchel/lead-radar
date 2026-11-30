import { beforeEach, describe, expect, it } from "vitest";
import { ultimaMensagemEhNossa } from "../server/services/contactService";
import { recordCommunication, upsertLead } from "../server/store/db";
import { getDb } from "../server/store/schema";

/**
 * "Já falamos por último" só pode ser dito sobre mensagem ENTREGUE.
 *
 * Se tentativa falha contasse como nossa, cada bloqueio gravaria outra linha "nossa" e a
 * conversa travaria para sempre — foi o que aconteceu ao testar a cobrança: três tentativas
 * bloqueadas e o lead com a resposta pendente nunca mais recebia nada.
 */

const LEAD = "lead-direcao-teste";

function mensagem(direction: "inbound" | "outbound", status: string, texto: string, offsetSegundos = 0) {
  const quando = new Date(Date.now() + offsetSegundos * 1000).toISOString();
  recordCommunication({
    leadId: LEAD,
    channel: "whatsapp",
    direction,
    status: status as any,
    message: texto,
    createdAt: quando,
    sentAt: quando,
  });
}

describe("direção da conversa", () => {
  beforeEach(() => {
    upsertLead(
      {
        id: LEAD,
        name: "Lead direção",
        phone: "+55 61 90000-0100",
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

  it("mensagem entregue nossa deixa a bola com o lead", () => {
    mensagem("inbound", "received", "oi", 0);
    mensagem("outbound", "sent", "olá, tudo bem?", 1);
    expect(ultimaMensagemEhNossa(LEAD)).toBe(true);
  });

  it("tentativa FALHADA não conta como nossa", () => {
    mensagem("inbound", "received", "quero fechar", 0);
    mensagem("outbound", "failed", "cobrança que não saiu", 1);
    expect(ultimaMensagemEhNossa(LEAD)).toBe(false);
  });

  it("várias tentativas bloqueadas seguidas não travam a conversa", () => {
    mensagem("inbound", "received", "quero fechar", 0);
    mensagem("outbound", "failed", "bloqueada 1", 1);
    mensagem("outbound", "failed", "bloqueada 2", 2);
    mensagem("outbound", "failed", "bloqueada 3", 3);
    expect(ultimaMensagemEhNossa(LEAD)).toBe(false);
  });

  it("depois de uma falha, uma entrega nova volta a contar", () => {
    mensagem("inbound", "received", "oi", 0);
    mensagem("outbound", "failed", "não saiu", 1);
    mensagem("outbound", "sent", "agora foi", 2);
    expect(ultimaMensagemEhNossa(LEAD)).toBe(true);
  });

  it("mensagem pendente não conta", () => {
    mensagem("inbound", "received", "oi", 0);
    mensagem("outbound", "pending", "na fila", 1);
    expect(ultimaMensagemEhNossa(LEAD)).toBe(false);
  });

  it("sem histórico, ninguém falou ainda", () => {
    expect(ultimaMensagemEhNossa(LEAD)).toBe(false);
  });
});
