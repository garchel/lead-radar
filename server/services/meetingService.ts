import { getDb } from "../store/schema";
import { getLeadById, getSetting, setSetting } from "../store/db";
import { sendOwnerAlert } from "./ownerAlertService";
import { aceitesDoLead } from "./aceiteService";
import { getCommercialPolicy } from "./commercialPolicy";

/**
 * Reuniões com o Paulo.
 *
 * A regra do funil: a call é KICKOFF, não fechamento. Ela é oferecida depois do aceite
 * (quando a entrada já sinalizou compromisso) e só antes disso em quatro casos — ele pediu,
 * escopo fora do padrão, objeção que sobreviveu a duas rodadas, ou nicho que compra por
 * telefone.
 *
 * No app a agenda é local (nada de credencial externa); se o Paulo cadastrar um link de
 * agendamento, a Clara usa o link e a reunião entra aqui do mesmo jeito, para o funil não
 * perder o registro.
 */

export type TipoDeReuniao = "kickoff" | "revisao" | "previa";
export type StatusDaReuniao = "marcada" | "feita" | "cancelada" | "nao_compareceu";

export interface Reuniao {
  id: number;
  leadId: string;
  leadNome: string | null;
  tipo: TipoDeReuniao;
  quando: string; // ISO
  duracaoMin: number;
  pauta: string;
  status: StatusDaReuniao;
  canal: "whatsapp" | "link";
  criadoEm: string;
  lembreteEnviadoEm: string | null;
}

let tabelaPronta = false;

export function garantirTabelaDeReunioes(): void {
  if (tabelaPronta) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'kickoff',
      quando TEXT NOT NULL,
      duracao_min INTEGER NOT NULL DEFAULT 30,
      pauta TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'marcada',
      canal TEXT NOT NULL DEFAULT 'whatsapp',
      criado_em TEXT NOT NULL,
      lembrete_enviado_em TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_meetings_quando ON meetings(quando);
  `);
  tabelaPronta = true;
}

const PAUTA_PADRAO: Record<TipoDeReuniao, string> = {
  kickoff:
    "1) confirmar as seções e a ordem\n2) textos, fotos e logo que ele vai mandar\n3) o que aparece em destaque\n4) quem aprova\n5) prazo e data de publicação",
  revisao: "1) ver a página com a marca dele\n2) ajustes desta rodada\n3) aprovação e ida para o domínio",
  previa: "1) entender a dor\n2) o que a página resolve\n3) próximos passos",
};

function paraReuniao(linha: any): Reuniao {
  return {
    id: Number(linha.id),
    leadId: String(linha.lead_id),
    leadNome: linha.lead_nome ?? getLeadById(String(linha.lead_id))?.name ?? null,
    tipo: (linha.tipo as TipoDeReuniao) || "kickoff",
    quando: String(linha.quando),
    duracaoMin: Number(linha.duracao_min || 30),
    pauta: String(linha.pauta || ""),
    status: (linha.status as StatusDaReuniao) || "marcada",
    canal: linha.canal === "link" ? "link" : "whatsapp",
    criadoEm: String(linha.criado_em),
    lembreteEnviadoEm: linha.lembrete_enviado_em || null,
  };
}

/**
 * Marca a reunião.
 *
 * Não exige aceite no código — há casos legítimos de call antes (listados no prompt) — mas
 * devolve `aviso` quando não existe aceite, para o Paulo saber que aquela call é de venda e
 * não de produção.
 */
export function marcarReuniao(entrada: {
  leadId: string;
  tipo?: TipoDeReuniao;
  quando: string;
  duracaoMin?: number;
  pauta?: string;
  canal?: "whatsapp" | "link";
}): { ok: boolean; reuniao?: Reuniao; erro?: string; aviso?: string } {
  garantirTabelaDeReunioes();
  const lead = getLeadById(entrada.leadId);
  if (!lead) return { ok: false, erro: "Lead não encontrado." };

  // `new Date("amanhã às 10")` NÃO é inválido em JS: o parser do V8 ignora o que não
  // entende e devolve uma data qualquer. Aqui só passa formato de máquina.
  const bruto = String(entrada.quando || "").trim();
  const formatoAceito = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(bruto);
  const quando = formatoAceito ? new Date(bruto) : new Date(Number.NaN);
  if (!formatoAceito || Number.isNaN(quando.getTime())) {
    return { ok: false, erro: "Data inválida: use ISO 8601 (ex: 2026-12-01T10:00:00-03:00)." };
  }

  const tipo: TipoDeReuniao = entrada.tipo === "revisao" || entrada.tipo === "previa" ? entrada.tipo : "kickoff";
  const duracao = Number(entrada.duracaoMin || 30);
  const agora = new Date().toISOString();

  const info = getDb()
    .prepare(
      `INSERT INTO meetings (lead_id, tipo, quando, duracao_min, pauta, status, canal, criado_em)
       VALUES (?, ?, ?, ?, ?, 'marcada', ?, ?)`,
    )
    .run(
      entrada.leadId,
      tipo,
      quando.toISOString(),
      duracao,
      String(entrada.pauta || PAUTA_PADRAO[tipo]),
      entrada.canal === "link" ? "link" : "whatsapp",
      agora,
    );

  const reuniao = paraReuniao({
    id: Number(info.lastInsertRowid),
    lead_id: entrada.leadId,
    tipo,
    quando: quando.toISOString(),
    duracao_min: duracao,
    pauta: String(entrada.pauta || PAUTA_PADRAO[tipo]),
    status: "marcada",
    canal: entrada.canal === "link" ? "link" : "whatsapp",
    criado_em: agora,
  });

  const temAceite = aceitesDoLead(entrada.leadId).length > 0;
  const aviso = temAceite
    ? undefined
    : "Sem aceite registrado: esta reunião é de venda. O normal é oferecer call só depois da entrada.";

  const quandoBR = quando.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
  void sendOwnerAlert({
    kind: "reuniao_marcada",
    detail: `${lead.name} — ${tipo} em ${quandoBR} (${duracao} min)`,
    leadId: lead.id,
    leadName: lead.name,
    leadPhone: lead.phone,
  }).catch(() => undefined);

  return { ok: true, reuniao, aviso };
}

export function listarReunioes(opts: { leadId?: string; status?: StatusDaReuniao; limite?: number } = {}): Reuniao[] {
  garantirTabelaDeReunioes();
  const condicoes: string[] = [];
  const params: any[] = [];
  if (opts.leadId) {
    condicoes.push("m.lead_id = ?");
    params.push(opts.leadId);
  }
  if (opts.status) {
    condicoes.push("m.status = ?");
    params.push(opts.status);
  }
  const onde = condicoes.length ? `WHERE ${condicoes.join(" AND ")}` : "";
  const linhas = getDb()
    .prepare(
      `SELECT m.*, l.name AS lead_nome
         FROM meetings m LEFT JOIN leads l ON l.id = m.lead_id
         ${onde}
        ORDER BY m.quando DESC
        LIMIT ?`,
    )
    .all(...params, Number(opts.limite || 50)) as any[];
  return linhas.map(paraReuniao);
}

export function mudarStatusDaReuniao(id: number, status: StatusDaReuniao): boolean {
  garantirTabelaDeReunioes();
  const info = getDb().prepare("UPDATE meetings SET status = ? WHERE id = ?").run(status, id);
  return info.changes > 0;
}

/** Reuniões marcadas que começam nas próximas N horas e ainda não avisaram. */
export function reunioesParaLembrar(horas = 26): Reuniao[] {
  garantirTabelaDeReunioes();
  const agora = new Date();
  const limite = new Date(agora.getTime() + horas * 60 * 60 * 1000);
  const linhas = getDb()
    .prepare(
      `SELECT m.*, l.name AS lead_nome
         FROM meetings m LEFT JOIN leads l ON l.id = m.lead_id
        WHERE m.status = 'marcada'
          AND m.lembrete_enviado_em IS NULL
          AND m.quando BETWEEN ? AND ?
        ORDER BY m.quando ASC`,
    )
    .all(agora.toISOString(), limite.toISOString()) as any[];
  return linhas.map(paraReuniao);
}

/**
 * Roda os lembretes: avisa o Paulo e marca como avisado.
 *
 * Idempotente por reunião (`lembrete_enviado_em`), para rodar de hora em hora sem repetir.
 * O aviso ao LEAD é feito pela Clara, que é quem escreve no WhatsApp dele — aqui só se
 * prepara e registra o que ela precisa mandar.
 */
export function rodarLembretes(): Array<{ reuniao: Reuniao; mensagemAoLead: string }> {
  const pendentes = reunioesParaLembrar();
  const saida: Array<{ reuniao: Reuniao; mensagemAoLead: string }> = [];
  const policy = getCommercialPolicy();

  for (const reuniao of pendentes) {
    const quando = new Date(reuniao.quando);
    const horas = Math.max(1, Math.round((quando.getTime() - Date.now()) / (60 * 60 * 1000)));
    const hora = quando.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
    const mensagemAoLead = `Oi! Passando pra confirmar nossa conversa de amanhã às ${hora} (${reuniao.duracaoMin} min). Se precisar remarcar, me avisa por aqui. — ${policy.companyName}`;

    getDb().prepare("UPDATE meetings SET lembrete_enviado_em = ? WHERE id = ?").run(new Date().toISOString(), reuniao.id);
    void sendOwnerAlert({
      kind: "reuniao_lembrete",
      detail: `${reuniao.leadNome || reuniao.leadId} em ~${horas}h (${quando.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })})`,
      leadId: reuniao.leadId,
      leadName: reuniao.leadNome || undefined,
    }).catch(() => undefined);
    saida.push({ reuniao, mensagemAoLead });
  }
  return saida;
}

/* ------------------------------------------------------------------ */
/*  Dossiê da reunião                                                  */
/* ------------------------------------------------------------------ */

export interface DossieDaReuniao {
  leadId: string;
  nome: string;
  nicho: string;
  cidade: string | null;
  telefone: string | null;
  pacote: string | null;
  valores: { total: number | null; entrada: number | null };
  aceite: { quando: string; frase: string; canal: string } | null;
  oQueElePediu: string[];
  pendencias: string[];
  ultimasMensagens: Array<{ de: "lead" | "clara"; texto: string; quando: string }>;
  pauta: string;
  linkDaPagina: string | null;
}

/**
 * O que o Paulo precisa ler 10 minutos antes da call.
 *
 * Sai tudo do que está gravado: aceite, seções e pedidos ditos na conversa, pendências
 * (chave Pix, e-mail para o contrato, fotos). Sem isso a reunião começa com ele
 * perguntando ao cliente o que o próprio sistema já sabe.
 */
export function dossieDaReuniao(reuniaoId: number): DossieDaReuniao | null {
  const reuniao = listarReunioes({ limite: 200 }).find((r) => r.id === reuniaoId);
  if (!reuniao) return null;
  const lead = getLeadById(reuniao.leadId);
  if (!lead) return null;

  const policy = getCommercialPolicy();
  const aceites = aceitesDoLead(reuniao.leadId);
  const pacote = aceites.length ? policy.packages.find((p) => p.name === aceites[0].pacote) || null : null;

  const mensagens = (getDb()
    .prepare("SELECT direction, message, created_at FROM communications WHERE lead_id = ? ORDER BY created_at DESC LIMIT 25")
    .all(reuniao.leadId) as any[]).reverse();

  const textoDoLead = mensagens.filter((m) => m.direction === "inbound").map((m) => String(m.message || ""));
  const pedidos = new Set<string>();
  for (const texto of textoDoLead) {
    const achado = /(quero|gostaria|preciso|podia|seria bom|queria)[^.!?\n]{4,90}/gi;
    for (const m of texto.matchAll(achado)) pedidos.add(m[0].trim().replace(/\s+/g, " "));
  }

  const pendencias: string[] = [];
  if (!String(policy.pixKey || "").trim()) pendencias.push("Chave Pix real ainda não cadastrada (a cobrança sai sem chave).");
  if (!mensagens.some((m) => /foto/i.test(String(m.message || "")))) pendencias.push("Fotos do negócio: ninguém mandou ainda.");
  pendencias.push("Contrato em PDF: conferir se já foi enviado ao cliente.");

  return {
    leadId: lead.id,
    nome: lead.name,
    nicho: String(lead.category || ""),
    cidade: lead.city || null,
    telefone: lead.phone || null,
    pacote: pacote ? `${pacote.name} — ${pacote.price}` : aceites.length ? aceites[0].pacote : null,
    valores: {
      total: pacote ? pacote.price : null,
      entrada: policy.entradaFixa || null,
    },
    aceite: aceites.length
      ? { quando: aceites[0].aceitoEm, frase: aceites[0].mensagem, canal: aceites[0].canal }
      : null,
    oQueElePediu: Array.from(pedidos).slice(0, 8),
    pendencias,
    ultimasMensagens: mensagens.slice(-10).map((m) => ({
      de: m.direction === "inbound" ? "lead" : "clara",
      texto: String(m.message || "").slice(0, 300),
      quando: String(m.created_at),
    })),
    pauta: reuniao.pauta,
    linkDaPagina: String(getSetting("last_preview_url") || "") || null,
  };
}

/** Link de agendamento externo, se o Paulo cadastrar um. Sem ele, a agenda é a do app. */
export function linkDeAgendamento(): string | null {
  const link = String(getSetting("agenda_url") || process.env.AGENDA_URL || "").trim();
  return link || null;
}

export function salvarLinkDeAgendamento(url: string): void {
  setSetting("agenda_url", String(url || "").trim());
}
