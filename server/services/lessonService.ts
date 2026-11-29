import { getDb } from "../store/schema";
import { getLeadById, getSetting, setSetting } from "../store/db";

/**
 * Experiências da Clara: o que já funcionou e o que travou, em conversa real.
 *
 * Três decisões de projeto:
 *
 * 1. **Nada entra sozinho na cabeça dela.** Conversa crua é ruído: a proposta fica
 *    `sugerida` e só vira `aprovada` quando o Paulo aprova. Sem esse portão, uma resposta
 *    ruim de um dia ruim vira regra.
 * 2. **A experiência é um par, não um texto solto.** Situação (o que o lead disse) +
 *    resposta (o que a Clara disse) + resultado. É o que permite reaproveitar como exemplo.
 * 3. **Só entra o que tem desfecho.** "Fulano respondeu bem" não é evidência; aceite
 *    registrado, avanço de etapa ou silêncio depois da mensagem são.
 */

export type TipoDeExperiencia = "venceu" | "travou" | "objecao" | "frase";
export type ResultadoDaExperiencia = "fechou" | "avancou" | "esfriou" | "ignorou";
export type StatusDaExperiencia = "sugerida" | "aprovada" | "recusada";

export interface Experiencia {
  id: number;
  tipo: TipoDeExperiencia;
  nicho: string;
  estagio: string;
  situacao: string;
  resposta: string;
  resultado: ResultadoDaExperiencia;
  fonteLead: string | null;
  fonteData: string | null;
  status: StatusDaExperiencia;
  criadoEm: string;
  usos: number;
  ultimoUsoEm: string | null;
  /** Por que o sistema propôs — quem aprova precisa saber em que se baseou. */
  motivo: string;
}

let tabelaPronta = false;

/**
 * Data de corte da coleta.
 *
 * Enquanto a Clara só falou com o Paulo e com gente de confiança, nada daquilo é experiência
 * de venda: é teste de fluxo. Sem corte, o primeiro dia de uso real nasce contaminado por
 * conversas em que o "cliente" já sabia a resposta.
 *
 * Vazio = coleta desligada (nada é proposto). Definido = só conversa posterior à data entra.
 */
const CHAVE_CORTE = "experiencias_coleta_desde";

export function dataDeCorte(): string | null {
  const valor = String(getSetting(CHAVE_CORTE) || "").trim();
  return valor || null;
}

export function ligarColeta(quando?: string): string {
  const data = quando ? new Date(quando) : new Date();
  const iso = Number.isNaN(data.getTime()) ? new Date().toISOString() : data.toISOString();
  setSetting(CHAVE_CORTE, iso);
  return iso;
}

export function desligarColeta(): void {
  setSetting(CHAVE_CORTE, "");
}

/** Comunicação posterior ao corte? Sem corte, nada passa. */
function dentroDaColeta(quando: string | null | undefined): boolean {
  const corte = dataDeCorte();
  if (!corte) return false;
  if (!quando) return false;
  return String(quando) >= corte;
}

export function garantirTabelaDeExperiencias(): void {
  if (tabelaPronta) return;
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS clara_experiencias (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tipo TEXT NOT NULL DEFAULT 'venceu',
      nicho TEXT NOT NULL DEFAULT '',
      estagio TEXT NOT NULL DEFAULT '',
      situacao TEXT NOT NULL,
      resposta TEXT NOT NULL,
      resultado TEXT NOT NULL DEFAULT 'avancou',
      fonte_lead TEXT,
      fonte_data TEXT,
      status TEXT NOT NULL DEFAULT 'sugerida',
      motivo TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL,
      usos INTEGER NOT NULL DEFAULT 0,
      ultimo_uso_em TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_experiencias_status ON clara_experiencias(status);
  `);
  tabelaPronta = true;
}

function normalizar(v: string): string {
  return String(v || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function paraExperiencia(l: any): Experiencia {
  return {
    id: Number(l.id),
    tipo: l.tipo,
    nicho: String(l.nicho || ""),
    estagio: String(l.estagio || ""),
    situacao: String(l.situacao || ""),
    resposta: String(l.resposta || ""),
    resultado: l.resultado,
    fonteLead: l.fonte_lead || null,
    fonteData: l.fonte_data || null,
    status: l.status,
    criadoEm: String(l.criado_em),
    usos: Number(l.usos || 0),
    ultimoUsoEm: l.ultimo_uso_em || null,
    motivo: String(l.motivo || ""),
  };
}

export function listarExperiencias(filtro: { status?: StatusDaExperiencia; nicho?: string; limite?: number } = {}): Experiencia[] {
  garantirTabelaDeExperiencias();
  const onde: string[] = [];
  const params: any[] = [];
  if (filtro.status) {
    onde.push("status = ?");
    params.push(filtro.status);
  }
  if (filtro.nicho) {
    onde.push("lower(nicho) = lower(?)");
    params.push(filtro.nicho);
  }
  const sql = `SELECT * FROM clara_experiencias ${onde.length ? `WHERE ${onde.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
  return (getDb().prepare(sql).all(...params, Number(filtro.limite || 100)) as any[]).map(paraExperiencia);
}

export function criarExperiencia(entrada: {
  tipo?: TipoDeExperiencia;
  nicho?: string;
  estagio?: string;
  situacao: string;
  resposta: string;
  resultado?: ResultadoDaExperiencia;
  fonteLead?: string | null;
  status?: StatusDaExperiencia;
  motivo?: string;
}): { ok: boolean; erro?: string; experiencia?: Experiencia } {
  garantirTabelaDeExperiencias();
  const situacao = String(entrada.situacao || "").trim();
  const resposta = String(entrada.resposta || "").trim();
  if (situacao.length < 3 || resposta.length < 3) {
    return { ok: false, erro: "Situação e resposta precisam de pelo menos 3 caracteres." };
  }

  const info = getDb()
    .prepare(
      `INSERT INTO clara_experiencias
        (tipo, nicho, estagio, situacao, resposta, resultado, fonte_lead, fonte_data, status, motivo, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entrada.tipo || "venceu",
      String(entrada.nicho || "").trim(),
      String(entrada.estagio || "").trim(),
      situacao.slice(0, 400),
      resposta.slice(0, 900),
      entrada.resultado || "avancou",
      entrada.fonteLead || null,
      new Date().toISOString(),
      entrada.status || "sugerida",
      String(entrada.motivo || "").slice(0, 300),
      new Date().toISOString(),
    );

  const linha = getDb().prepare("SELECT * FROM clara_experiencias WHERE id = ?").get(Number(info.lastInsertRowid)) as any;
  return { ok: true, experiencia: paraExperiencia(linha) };
}

export function mudarStatusDaExperiencia(id: number, status: StatusDaExperiencia): boolean {
  garantirTabelaDeExperiencias();
  return getDb().prepare("UPDATE clara_experiencias SET status = ? WHERE id = ?").run(status, id).changes > 0;
}

/* ------------------------------------------------------------------ */
/*  Mineração: encontrar candidatos nas conversas reais                 */
/* ------------------------------------------------------------------ */

interface ParDeConversa {
  inbound: string;
  resposta: string;
  quando: string;
  resultado: ResultadoDaExperiencia;
  motivo: string;
}

/**
 * Extrai pares (o que o lead disse → o que a Clara respondeu) e classifica pelo desfecho.
 *
 * Critério do desfecho, do mais forte para o mais fraco:
 *  - `fechou`: existe aceite registrado depois daquela resposta;
 *  - `avancou`: o lead voltou a escrever depois dela (conversa andou);
 *  - `esfriou`: nada depois dela e nenhum aceite;
 *  - `ignorou`: nada depois e a mensagem seguinte da Clara foi cobrança/cadência.
 *
 * O que NÃO entra: mensagem automática de aviso, comprovante de aceite, contrato inteiro.
 */
/**
 * Aceite mais recente do lead.
 *
 * A tabela de aceites é criada pelo serviço de aceite sob demanda — num banco que nunca
 * registrou aceite ela simplesmente não existe, e isso não é erro: é "ninguém aceitou".
 */
function ultimoAceite(leadId: string): { aceito_em: string } | null {
  try {
    return (getDb()
      .prepare("SELECT aceito_em FROM contract_acceptances WHERE lead_id = ? ORDER BY aceito_em DESC LIMIT 1")
      .get(leadId) as any) || null;
  } catch {
    return null;
  }
}

function paresDoLead(leadId: string): ParDeConversa[] {
  // `rowid`, não `id`: o id é uuid e, quando duas mensagens caem no mesmo milissegundo,
  // ordenar por ele embaralha a conversa — a resposta aparece antes da pergunta e nenhum
  // par é encontrado. rowid é a ordem real de gravação.
  const linhas = getDb()
    .prepare(
      `SELECT direction, message, created_at FROM communications
        WHERE lead_id = ? AND message IS NOT NULL AND length(message) > 0
        ORDER BY created_at ASC, rowid ASC`,
    )
    .all(leadId) as any[];

  // Onde a venda aconteceu: a frase de aceite chegou como mensagem DO LEAD.
  const indiceAceite = linhas.findIndex(
    (l) => l.direction === "inbound" && /ACEITO O CONTRATO/i.test(String(l.message || "")),
  );
  const aceite = ultimoAceite(leadId);

  const pares: ParDeConversa[] = [];
  for (let i = 0; i < linhas.length; i++) {
    if (linhas[i].direction !== "inbound") continue;
    if (!dentroDaColeta(linhas[i].created_at)) continue;
    const inbound = limparEntrada(String(linhas[i].message || ""));
    if (inbound.length < 3 || ehMensagemIgnoravel(inbound) || ehFraseDeAceite(inbound)) continue;

    // primeira resposta da Clara depois do inbound (pula avisos automáticos)
    let j = i + 1;
    while (j < linhas.length && (linhas[j].direction !== "outbound" || ehMensagemIgnoravel(String(linhas[j].message || "")))) j++;
    if (j >= linhas.length) continue;

    const resposta = String(linhas[j].message || "");
    if (ehRespostaDeEnchimento(resposta) || ehRespostaQueOFiltroProibe(resposta)) continue;

    const quando = String(linhas[j].created_at);
    const depois = linhas.slice(j + 1);
    const leadVoltou = depois.some((l) => l.direction === "inbound");

    /**
     * "fechou" é SÓ a resposta que produziu o aceite.
     *
     * Se toda resposta anterior à aceitação virasse "fechou", o aprendizado seria este:
     * "dá um minutinho que eu mando o link" e a resposta ruim de preço entrariam como
     * campeãs só porque o cliente aceitou depois. O crédito é da última jogada, não da
     * conversa inteira.
     */
    const ultimoOutboundAntesDoAceite = indiceAceite > 0
      ? linhas.slice(0, indiceAceite).map((l, idx) => (l.direction === "outbound" ? idx : -1)).filter((idx) => idx >= 0).pop()
      : undefined;

    let resultado: ResultadoDaExperiencia;
    let motivo: string;

    if (indiceAceite >= 0 && j === ultimoOutboundAntesDoAceite) {
      resultado = "fechou";
      motivo = "foi esta resposta que o cliente respondeu com o aceite";
    } else if (indiceAceite >= 0 && j > indiceAceite) {
      resultado = "avancou";
      motivo = "conversa de produção, depois do aceite";
    } else if (leadVoltou) {
      resultado = "avancou";
      motivo = "o cliente voltou a escrever depois desta resposta";
    } else if (aceite) {
      resultado = "esfriou";
      motivo = "o cliente não respondeu depois desta resposta";
    } else {
      resultado = "esfriou";
      motivo = "o cliente não respondeu mais depois desta resposta";
    }

    pares.push({ inbound, resposta, quando, resultado, motivo });
  }
  return pares;
}

/** O texto guardado carrega marcador de canal: "[RECEBIDA] ...". */
function limparEntrada(texto: string): string {
  return String(texto || "")
    .replace(/^\s*\[[^\]]{2,20}\]\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function ehFraseDeAceite(texto: string): boolean {
  return /ACEITO O CONTRATO/i.test(texto);
}

/**
 * "Dá um minutinho", "já te mando" — não é resposta, é espera. Aprovar isso ensina a Clara
 * a enrolar.
 */
function ehRespostaDeEnchimento(texto: string): boolean {
  const t = String(texto || "").trim();
  if (t.length > 140) return false;
  return /(um )?minutinho|s[oó] um instante|j[aá] te mando|aguard[ae]|um momento|em instantes/i.test(t);
}

/**
 * Resposta que o filtro de saída já proíbe hoje (preço de um pacote só, "não entendi o sim").
 * Não pode virar lição aprovada: o sistema estaria ensinando o que ele mesmo bloqueia.
 */
function ehRespostaQueOFiltroProibe(texto: string): boolean {
  const t = String(texto || "");
  return (
    /a partir de\s*R\$/i.test(t) ||
    /n[ãa]o entendi o ["“']?sim/i.test(t) ||
    // resposta automática do porteiro: não é a Clara falando
    /recebemos sua mensagem aqui no LeadRadar/i.test(t) ||
    // frase proibida pelo Paulo: "primeira tela" não existe no vocabulário da Clara
    /primeira tela/i.test(t)
  );
}

/** Avisos do sistema, contrato e comprovantes não ensinam nada sobre conversa. */
function ehMensagemIgnoravel(texto: string): boolean {
  const t = String(texto || "");
  if (t.length > 1200) return true; // contrato
  return (
    /^AVISO\b/i.test(t) ||
    /^\//.test(t.trim()) || // comando do dono ("/simulacao"), não conversa
    /mensagem enviada para testar|teste de inbound|testando o/i.test(t) ||
    /COMPROVANTE DE ACEITE/i.test(t) ||
    /contrato de cria[çc][ãa]o e publica[çc][ãa]o/i.test(t) ||
    /p[aá]gina (j[aá] )?est[aá] no ar/i.test(t) && t.length > 500
  );
}

/**
 * Propõe experiências a partir de um lead.
 *
 * Devolve o que criou e o que já existia (dedupe por nicho + situação normalizada): a mesma
 * lição não pode entrar cinco vezes porque a conversa foi reprocessada.
 */
export function proporExperiencias(leadId: string): { criadas: Experiencia[]; ignoradas: number; motivo?: string } {
  garantirTabelaDeExperiencias();
  const lead = getLeadById(leadId);
  if (!lead) return { criadas: [], ignoradas: 0, motivo: "Lead não encontrado." };

  if (!dataDeCorte()) {
    return {
      criadas: [],
      ignoradas: 0,
      motivo:
        "Coleta desligada: as conversas de hoje são testes. Ligue a coleta na data em que começar a falar com leads reais.",
    };
  }

  const nicho = String(lead.category || "");
  const pares = paresDoLead(leadId);
  const criadas: Experiencia[] = [];
  let ignoradas = 0;

  for (const par of pares) {
    // resposta muito longa é bloco automático (cartão, contrato), não conversa
    if (par.resposta.length > 700) {
      ignoradas++;
      continue;
    }

    const situacaoChave = normalizar(par.inbound).slice(0, 120);
    const jaExiste = getDb()
      .prepare("SELECT id FROM clara_experiencias WHERE lower(nicho) = lower(?) AND substr(situacao, 1, 120) LIKE ?")
      .get(nicho, `${situacaoChave.slice(0, 40)}%`);
    if (jaExiste) {
      ignoradas++;
      continue;
    }

    const tipo: TipoDeExperiencia =
      par.resultado === "fechou" || par.resultado === "avancou"
        ? /por que|quanto|pre[çc]o|valor|caro|depois|pensar/i.test(par.inbound)
          ? "objecao"
          : "venceu"
        : "travou";

    const r = criarExperiencia({
      tipo,
      nicho,
      estagio: String(lead.pipelineStatus || ""),
      situacao: par.inbound.slice(0, 400),
      resposta: par.resposta.slice(0, 900),
      resultado: par.resultado,
      fonteLead: leadId,
      status: "sugerida",
      motivo: par.motivo,
    });
    if (r.ok && r.experiencia) criadas.push(r.experiencia);
  }

  return { criadas, ignoradas };
}

/** Minera os leads com conversa mais recente (o que a Clara viveu nesta semana). */
export function proporDosRecentes(limiteDeLeads = 20): { criadas: Experiencia[]; leads: number; motivo?: string } {
  garantirTabelaDeExperiencias();
  if (!dataDeCorte()) {
    return {
      criadas: [],
      leads: 0,
      motivo:
        "Coleta desligada: nada das conversas atuais entra como experiência. Ligue a coleta quando começar com leads reais.",
    };
  }
  const leads = getDb()
    .prepare(
      `SELECT lead_id, MAX(created_at) AS ultimo, COUNT(*) AS n
         FROM communications
        WHERE message IS NOT NULL AND length(message) > 0
        GROUP BY lead_id
        ORDER BY ultimo DESC
        LIMIT ?`,
    )
    .all(limiteDeLeads) as any[];

  const criadas: Experiencia[] = [];
  for (const l of leads) {
    criadas.push(...proporExperiencias(String(l.lead_id)).criadas);
  }
  return { criadas, leads: leads.length };
}

/* ------------------------------------------------------------------ */
/*  Uso: o que entra no prompt, agora                                  */
/* ------------------------------------------------------------------ */

/**
 * Só o que o Paulo aprovou e só o que parece com a conversa de agora.
 *
 * Pontuação: nicho igual (peso alto) + mesmo estágio + palavras em comum com o que o lead
 * acabou de escrever. Desempate pelo desfecho (fechou > avancou > esfriou).
 */
export function experienciasRelevantes(entrada: {
  nicho?: string;
  estagio?: string;
  texto?: string;
  limite?: number;
}): Experiencia[] {
  garantirTabelaDeExperiencias();
  const aprovadas = listarExperiencias({ status: "aprovada", limite: 400 });
  if (!aprovadas.length) return [];

  const nicho = normalizar(entrada.nicho || "");
  const estagio = normalizar(entrada.estagio || "");
  const palavras = new Set(normalizar(entrada.texto || "").split(" ").filter((p) => p.length > 3));

  const pesoResultado: Record<string, number> = { fechou: 3, avancou: 2, esfriou: 1, ignorou: 0 };

  const pontuadas = aprovadas.map((e) => {
    let pontos = 0;
    if (nicho && normalizar(e.nicho) === nicho) pontos += 5;
    if (estagio && normalizar(e.estagio) === estagio) pontos += 1;

    const palavrasDaSituacao = normalizar(e.situacao).split(" ").filter((p) => p.length > 3);
    const comuns = palavrasDaSituacao.filter((p) => palavras.has(p)).length;
    pontos += Math.min(comuns, 4);

    return { e, pontos };
  });

  return pontuadas
    .filter((p) => p.pontos > 0)
    .sort((a, b) => b.pontos - a.pontos || pesoResultado[b.e.resultado] - pesoResultado[a.e.resultado] || b.e.id - a.e.id)
    .slice(0, Math.max(1, entrada.limite || 3))
    .map((p) => p.e);
}

export function registrarUso(ids: number[]): void {
  if (!ids.length) return;
  garantirTabelaDeExperiencias();
  const agora = new Date().toISOString();
  const stmt = getDb().prepare("UPDATE clara_experiencias SET usos = usos + 1, ultimo_uso_em = ? WHERE id = ?");
  for (const id of ids) stmt.run(agora, id);
}

/**
 * Bloco para o prompt. Curto de propósito: exemplo longo vira imitação de texto alheio —
 * o que serve é a FORMA da saída (o que foi dito e o que aconteceu).
 */
export function blocoDeExperiencias(experiencias: Experiencia[]): string {
  if (!experiencias.length) return "";
  const linhas = experiencias.map((e) => {
    const rotulo =
      e.resultado === "fechou"
        ? "funcionou e o cliente fechou"
        : e.resultado === "avancou"
          ? "funcionou, a conversa andou"
          : "NÃO funcionou, a conversa parou";
    return `- Ele disse: "${e.situacao.slice(0, 160)}"\n  Você respondeu: "${e.resposta.slice(0, 260)}"\n  Resultado: ${rotulo}.`;
  });
  return [
    "## CASOS REAIS (aprendidos com clientes de verdade)",
    "Use como referência de TOM e de sequência, não copie palavra por palavra. Se o caso",
    "marcado como NÃO funcionou for parecido com o de agora, faça diferente.",
    "",
    ...linhas,
  ].join("\n");
}
