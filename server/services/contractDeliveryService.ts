import { createHash } from "node:crypto";
import { getDb } from "../store/schema";
import { getLeadById } from "../store/db";

/**
 * Contrato entregue — a prova de que ele LEU antes de aceitar.
 *
 * Sem isso, a Clara pedia o aceite de um contrato que o cliente nunca viu: juridicamente
 * fraco (adesão a termos desconhecidos) e, na prática, o cliente responde "aceito o quê?".
 * O hash amarra o aceite ao texto exato que foi mandado — se alguém editar o contrato
 * depois, os hashes não batem.
 */

export interface ContratoEntregue {
  leadId: string;
  pacote: string;
  hash: string;
  canal: "whatsapp" | "pdf" | "assinatura" | "outro";
  enviadoEm: string;
}

let tabelaPronta = false;

function garantirTabela(): void {
  if (tabelaPronta) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS contract_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      pacote TEXT NOT NULL,
      hash TEXT NOT NULL,
      canal TEXT NOT NULL DEFAULT 'whatsapp',
      enviado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_contract_deliveries_lead ON contract_deliveries(lead_id);
  `);
  tabelaPronta = true;
}

/** Para quem precisa falar com a tabela antes de qualquer registro (testes, relatórios). */
export function garantirTabelaDeEntregas(): void {
  garantirTabela();
}

/** Hash estável do contrato em texto (tira espaços das pontas e normaliza quebra de linha). */
export function hashDoContrato(texto: string): string {
  const limpo = String(texto || "")
    .replace(/\r\n/g, "\n")
    .trim();
  return createHash("sha256").update(limpo, "utf8").digest("hex");
}

export function registrarEnvioDoContrato(entrada: {
  leadId: string;
  pacote: string;
  hash: string;
  canal?: ContratoEntregue["canal"];
}): { ok: boolean; erro?: string; entrega?: ContratoEntregue } {
  garantirTabela();
  if (!getLeadById(entrada.leadId)) return { ok: false, erro: "Lead não encontrado." };
  if (!entrada.hash || entrada.hash.length < 32) return { ok: false, erro: "Informe o hash do contrato enviado." };

  const canal: ContratoEntregue["canal"] =
    entrada.canal === "pdf" || entrada.canal === "assinatura" || entrada.canal === "outro" ? entrada.canal : "whatsapp";
  const enviadoEm = new Date().toISOString();

  getDb()
    .prepare("INSERT INTO contract_deliveries (lead_id, pacote, hash, canal, enviado_em) VALUES (?, ?, ?, ?, ?)")
    .run(entrada.leadId, entrada.pacote, entrada.hash, canal, enviadoEm);

  return { ok: true, entrega: { leadId: entrada.leadId, pacote: entrada.pacote, hash: entrada.hash, canal, enviadoEm } };
}

/** Último contrato entregue para o lead (pelo nome do pacote, quando informado). */
export function contratoEntregue(leadId: string, pacote?: string): ContratoEntregue | null {
  garantirTabela();
  const linha = (pacote
    ? getDb()
        .prepare(
          "SELECT * FROM contract_deliveries WHERE lead_id = ? AND lower(pacote) = lower(?) ORDER BY id DESC LIMIT 1",
        )
        .get(leadId, pacote)
    : getDb().prepare("SELECT * FROM contract_deliveries WHERE lead_id = ? ORDER BY id DESC LIMIT 1").get(leadId)) as any;
  if (!linha) return null;
  return {
    leadId: String(linha.lead_id),
    pacote: String(linha.pacote),
    hash: String(linha.hash),
    canal: linha.canal,
    enviadoEm: String(linha.enviado_em),
  };
}
