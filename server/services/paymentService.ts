/**
 * Pagamento confirmado.
 *
 * Era o buraco do funil: com aceite registrado, a conversa ia direto para "produção" — e a
 * Clara chegou a escrever "seu projeto já está na fila" para um cliente que nunca pagou a
 * entrada. Aqui o pagamento vira fato do sistema, e a produção passa a depender dele.
 *
 * Quem confirma é o Paulo (com o comprovante na mão). O app não valida Pix: valida o que
 * alguém viu. Registrar cedo demais é pior que registrar tarde — produzir sem entrada é
 * trabalhar de graça.
 */

import { getDb } from "../store/schema";
import { getLeadById } from "../store/db";
import { brl, planoDePagamento } from "./paymentPlan";
import { getCommercialPolicy } from "./commercialPolicy";

export type TipoDePagamento = "entrada" | "saldo";

export interface Pagamento {
  id: number;
  leadId: string;
  pacote: string;
  tipo: TipoDePagamento;
  valor: number;
  confirmadoEm: string;
  referencia: string | null;
  registradoPor: string;
}

let tabelaPronta = false;

export function garantirTabelaDePagamentos(): void {
  if (tabelaPronta) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      pacote TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'entrada',
      valor REAL NOT NULL DEFAULT 0,
      confirmado_em TEXT NOT NULL,
      referencia TEXT,
      registrado_por TEXT NOT NULL DEFAULT 'paulo'
    );
    CREATE INDEX IF NOT EXISTS idx_payments_lead ON payments(lead_id);
  `);
  tabelaPronta = true;
}

function paraPagamento(l: any): Pagamento {
  return {
    id: Number(l.id),
    leadId: String(l.lead_id),
    pacote: String(l.pacote),
    tipo: l.tipo === "saldo" ? "saldo" : "entrada",
    valor: Number(l.valor || 0),
    confirmadoEm: String(l.confirmado_em),
    referencia: l.referencia || null,
    registradoPor: String(l.registrado_por || "paulo"),
  };
}

/**
 * Registra o pagamento recebido.
 *
 * Sem `valor`, usa o valor da parcela da política — a entrada é R$ 150 hoje, e quem registra
 * não precisa lembrar disso.
 */
export function registrarPagamento(entrada: {
  leadId: string;
  pacote?: string;
  tipo?: TipoDePagamento;
  valor?: number;
  referencia?: string;
  registradoPor?: string;
}): { ok: boolean; erro?: string; pagamento?: Pagamento } {
  garantirTabelaDePagamentos();
  const lead = getLeadById(entrada.leadId);
  if (!lead) return { ok: false, erro: "Lead não encontrado." };

  const policy = getCommercialPolicy();
  const tipo: TipoDePagamento = entrada.tipo === "saldo" ? "saldo" : "entrada";
  const pacote =
    policy.packages.find((p) => p.id === String(entrada.pacote || "").toLowerCase() || p.name.toLowerCase() === String(entrada.pacote || "").toLowerCase()) ||
    policy.packages[0];

  const plano = planoDePagamento(policy, pacote);
  const esperado = tipo === "entrada" ? plano.parcelas[0].valor : plano.parcelas[1].valor;
  const valor = Number.isFinite(Number(entrada.valor)) && Number(entrada.valor) > 0 ? Number(entrada.valor) : esperado;

  const agora = new Date().toISOString();
  const info = getDb()
    .prepare(
      `INSERT INTO payments (lead_id, pacote, tipo, valor, confirmado_em, referencia, registrado_por)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entrada.leadId,
      pacote.name,
      tipo,
      valor,
      agora,
      entrada.referencia ? String(entrada.referencia).slice(0, 120) : null,
      String(entrada.registradoPor || "paulo"),
    );

  const linha = getDb().prepare("SELECT * FROM payments WHERE id = ?").get(Number(info.lastInsertRowid)) as any;
  return { ok: true, pagamento: paraPagamento(linha) };
}

export function pagamentosDoLead(leadId: string): Pagamento[] {
  garantirTabelaDePagamentos();
  return (getDb()
    .prepare("SELECT * FROM payments WHERE lead_id = ? ORDER BY id DESC")
    .all(leadId) as any[]).map(paraPagamento);
}

/** A entrada está paga? É esta pergunta que libera (ou não) a produção. */
export function entradaPaga(leadId: string): boolean {
  return pagamentosDoLead(leadId).some((p) => p.tipo === "entrada");
}

/** Saldo pago? Sem ele, o domínio não vai para o nome do cliente. */
export function saldoPago(leadId: string): boolean {
  return pagamentosDoLead(leadId).some((p) => p.tipo === "saldo");
}

/** Situação para o painel e para o prompt: o que já entrou e o que falta. */
export function resumoDePagamento(leadId: string): { entrada: number; saldo: number; falta: string } {
  const pagamentos = pagamentosDoLead(leadId);
  const entrada = pagamentos.filter((p) => p.tipo === "entrada").reduce((s, p) => s + p.valor, 0);
  const saldo = pagamentos.filter((p) => p.tipo === "saldo").reduce((s, p) => s + p.valor, 0);
  const falta = entrada > 0 ? (saldo > 0 ? "nada — pagamento completo" : "saldo, na entrega") : "entrada";
  return { entrada, saldo, falta };
}

export function descricaoDoPagamento(leadId: string): string {
  const { entrada, saldo, falta } = resumoDePagamento(leadId);
  if (!entrada && !saldo) return "Nenhum pagamento registrado.";
  return `Recebido: ${brl(entrada)} de entrada${saldo ? ` e ${brl(saldo)} de saldo` : ""}. Falta: ${falta}.`;
}
