import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getDb } from "../store/schema";
import { getCommercialPolicy } from "./commercialPolicy";

/**
 * Perfil dos agentes que trabalham o app.
 *
 * A pergunta que esta tela responde: "o que exatamente a Clara é, o que a gente manda
 * para ela, com que prompt e por qual funil?" — e a resposta tem de vir do que RODA,
 * não de uma descrição escrita à mão que envelhece. Por isso o prompt é lido do job do
 * cron (o que está no ar) e comparado com o do repositório.
 */

const JOB_CLARA = "8765e77ed0b5";

export interface SecaoDoPrompt {
  titulo: string;
  chars: number;
}

export interface PromptDoAgente {
  /** O que está rodando agora (prompt gravado no job). */
  emProducao: { chars: number; secoes: SecaoDoPrompt[]; texto: string; origem: string } | null;
  /** O que está versionado no repositório. */
  noRepositorio: { chars: number; secoes: SecaoDoPrompt[]; texto: string; caminho: string } | null;
  /** true quando são iguais: o que está no ar é o que está commitado. */
  sincronizados: boolean | null;
}

export interface EtapaDoPerfil {
  numero: number;
  nome: string;
  objetivo: string;
  /** O que a conversa precisa mostrar para a etapa ser considerada cumprida. */
  gatilho: string;
  /** A próxima ação que ela recebe autorização para fazer. */
  proximaAcao: string;
  /** O que ela NÃO pode fazer nesta etapa. */
  proibido: string;
}

export interface PerfilDeAgente {
  id: string;
  nome: string;
  papel: string;
  empresa: string;
  ativa: boolean;
  canal: { tipo: string; numero: string; instancia: string };
  rotina: string;
  dono: string;
  skills: string[];
  jobId: string | null;
  prompt: PromptDoAgente;
  funil: { etapas: EtapaDoPerfil[]; portoes: string[] };
  recebe: Array<{ bloco: string; itens: string[] }>;
  ferramentas: Array<{ metodo: string; rota: string; para: string }>;
  regras: string[];
  numeros: { porStatus: Record<string, number>; mensagens24h: number; aceites: number };
}

/* ------------------------------------------------------------------ */
/*  Leitura dos prompts                                                */
/* ------------------------------------------------------------------ */

function contarSecoes(texto: string): SecaoDoPrompt[] {
  const linhas = texto.split("\n");
  const secoes: SecaoDoPrompt[] = [];
  let titulo: string | null = null;
  let tamanho = 0;
  for (const linha of linhas) {
    const h2 = /^##\s+(.+)$/.exec(linha);
    if (h2) {
      if (titulo) secoes.push({ titulo, chars: tamanho });
      titulo = h2[1].trim();
      tamanho = linha.length + 1;
      continue;
    }
    tamanho += linha.length + 1;
  }
  if (titulo) secoes.push({ titulo, chars: tamanho });
  // Abertura (antes do primeiro ##) também conta como seção.
  const abertura = linhas.findIndex((l) => /^##\s+/.test(l));
  const antes = abertura > 0 ? linhas.slice(0, abertura).join("\n").length : 0;
  if (antes > 50) secoes.unshift({ titulo: "Abertura (identidade e tom)", chars: antes });
  return secoes;
}

/**
 * Comparação de prompt tem de ignorar a diferença CRLF x LF.
 *
 * O mesmo arquivo tem \r\n no disco (git converte no checkout) e \n no job do cron. Sem
 * normalizar, a tela acusava divergência em prompt idêntico — e um aviso que grita sempre
 * é um aviso que ninguém lê.
 */
function normalizarLinhas(texto: string): string {
  return texto.replace(/\r\n/g, "\n").trim();
}

function caminhoDoJobs(): string[] {
  const base = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || process.env.HOME || "", "AppData", "Local");
  const hermesHome = process.env.HERMES_HOME || join(base, "hermes");
  return [join(hermesHome, "cron", "jobs.json")];
}

/** Prompt que está no ar: o que o job do cron executa a cada minuto. */
export function promptEmProducao(jobId: string): { texto: string; origem: string } | null {
  for (const caminho of caminhoDoJobs()) {
    if (!existsSync(caminho)) continue;
    try {
      const bruto = JSON.parse(readFileSync(caminho, "utf-8"));
      const jobs = Array.isArray(bruto?.jobs) ? bruto.jobs : [];
      const job = jobs.find((j: any) => j?.id === jobId);
      const texto = String(job?.prompt || "");
      if (texto.trim()) return { texto, origem: caminho };
    } catch {
      /* jobs.json ilegível: a tela mostra "não encontrado" em vez de inventar */
    }
  }
  return null;
}

/** Prompt versionado: o arquivo do repositório. */
export function promptDoRepositorio(relativo = "server/prompts/clara.md"): { texto: string; caminho: string } | null {
  const raizes = [process.cwd(), join(process.cwd(), ".."), join(process.cwd(), "..", "..")];
  for (const raiz of raizes) {
    const caminho = join(raiz, relativo);
    if (!existsSync(caminho)) continue;
    try {
      return { texto: readFileSync(caminho, "utf-8"), caminho };
    } catch {
      /* segue para a próxima raiz */
    }
  }
  return null;
}

function montarPrompt(jobId: string): PromptDoAgente {
  const producao = promptEmProducao(jobId);
  const repo = promptDoRepositorio();
  return {
    emProducao: producao
      ? { chars: producao.texto.length, secoes: contarSecoes(producao.texto), texto: producao.texto, origem: producao.origem }
      : null,
    noRepositorio: repo
      ? { chars: repo.texto.length, secoes: contarSecoes(repo.texto), texto: repo.texto, caminho: repo.caminho }
      : null,
    sincronizados:
      producao && repo ? normalizarLinhas(producao.texto) === normalizarLinhas(repo.texto) : null,
  };
}

/* ------------------------------------------------------------------ */
/*  Funil                                                              */
/* ------------------------------------------------------------------ */

/**
 * As cinco etapas da conversa.
 *
 * Espelha `etapaDoFunil` (conversationContextService), que é quem CALCULA a etapa a partir
 * do que já foi dito. Aqui está a versão legível, para a tela.
 */
const ETAPAS: EtapaDoPerfil[] = [
  {
    numero: 1,
    nome: "entender e doer",
    objetivo: "Descobrir como chega cliente hoje e conectar com o que ele acabou de dizer.",
    gatilho: "o lead fala de indicação, Google ou Instagram — ou a prévia já foi entregue",
    proximaAcao: "Perguntar de onde vêm os clientes hoje, uma pergunta só.",
    proibido: "Falar de preço, de seções ou de produção.",
  },
  {
    numero: 2,
    nome: "o que a página teria",
    objetivo: "Mostrar o conteúdo concreto do nicho dele, com os nomes do segmento.",
    gatilho: "as falas dela já citam seções (galeria, equipe, agendamento, depoimentos…)",
    proximaAcao: "Dizer o que a página de um negócio como o dele tem, com termos do nicho.",
    proibido: "Prometer seção que não está na lista do nicho. Dizer \"primeira tela\".",
  },
  {
    numero: 3,
    nome: "pacotes e valor",
    objetivo: "Apresentar os dois pacotes e o que muda entre eles.",
    gatilho: "algum valor (R$ 899 / R$ 1.199) já foi dito",
    proximaAcao: "Mandar o cartão com os dois pacotes — nunca um valor solto.",
    proibido: "Desconto inventado, valor fora da política, preço em prosa.",
  },
  {
    numero: 4,
    nome: "fechar",
    objetivo: "Tirar a dúvida que ficou e propor o próximo passo comercial.",
    gatilho: "preço já foi dado",
    proximaAcao: "Pedir o aceite na frase fixa, oferecendo texto ou áudio.",
    proibido: "Pedir decisão de produção antes do aceite.",
  },
  {
    numero: 5,
    nome: "produção",
    objetivo: "Combinar o que produzir, agora que ele aceitou.",
    gatilho: "aceite registrado depois do preço",
    proximaAcao: "Combinar serviço em destaque, fotos, textos e aprovação.",
    proibido: "Voltar a apresentar pacote ou preço.",
  },
];

const PORTOES = [
  "A prévia é entregue pelo servidor: se ela escrever \"dá um minutinho\", a entrega é abortada (duas mensagens nossas seguidas).",
  "Preço só depois das seções — e sempre no cartão com os dois pacotes.",
  "Produção só depois do aceite: antes disso, nenhuma pergunta sobre conteúdo.",
  "Aceite é frase fixa, registrada com telefone, hora e hash do contrato.",
  "Dois erros na frase: em vez de insistir, ela oferece a assinatura no gov.br.",
  "Nunca duas mensagens nossas seguidas.",
];

/* ------------------------------------------------------------------ */
/*  O que a gente manda para ela                                       */
/* ------------------------------------------------------------------ */

function blocosRecebidos(): Array<{ bloco: string; itens: string[] }> {
  const policy = getCommercialPolicy();
  return [
    {
      bloco: "Dossiê do lead (briefingService)",
      itens: [
        "nome de exibição, categoria e cidade",
        "nota e número de avaliações no Google",
        "sinais de dor verificáveis (facts) e o que a falta de site custa (losses)",
        "o que ela NÃO pode citar (forbidden)",
        "histórico das últimas mensagens, com quem falou e a hora",
        "objetivo do toque e o que ainda falta saber (missingInfo)",
        "tentativas anteriores e status no funil",
      ],
    },
    {
      bloco: "Etapa calculada (conversationContextService)",
      itens: [
        "etapa.numero e etapa.nome — medidos pelo que já foi dito, não pela impressão dela",
        "etapa.proxima_acao — a única ação autorizada naquele turno",
        "fatos da conversa: prévia entregue, link, elogio depois de ver, já respondido",
        "se a rede de segurança falou antes e o fio precisa ser retomado",
      ],
    },
    {
      bloco: "Política comercial (fonte da verdade)",
      itens: [
        `pacotes: ${policy.packages.map((p) => `${p.name} ${p.price}`).join(" · ")}`,
        `entrada fixa R$ ${policy.entradaFixa}, garantia ${policy.garantiaDias} dias`,
        `prazo ${policy.deliveryDays[0]}–${policy.deliveryDays[1]} dias úteis depois do fechamento`,
        "proibido desconto; parcelamento além do previsto só com o Paulo",
      ],
    },
    {
      bloco: "Contexto do nicho",
      itens: [
        "seções essenciais e seções diferencial medidas em sites reais do segmento",
        "o que a página de um negócio daquele tipo precisa ter para converter",
      ],
    },
  ];
}

function ferramentas(): Array<{ metodo: string; rota: string; para: string }> {
  return [
    { metodo: "GET", rota: "/api/agent/oferta", para: "cartão com os dois pacotes" },
    { metodo: "GET", rota: "/api/agent/cobranca", para: "plano de pagamento e chave Pix" },
    { metodo: "GET", rota: "/api/agent/contrato", para: "contrato de uma página (texto/HTML)" },
    { metodo: "POST", rota: "/api/agent/aceite", para: "registrar o aceite e gerar comprovante" },
    { metodo: "GET", rota: "/api/agent/aceite/:leadId", para: "frase fixa e histórico de aceites" },
    { metodo: "GET", rota: "/api/agent/contexto/:leadId", para: "memória da conversa e etapa" },
    { metodo: "GET", rota: "/api/previews/deliveries", para: "conferir entrega pendente da prévia" },
    { metodo: "POST", rota: "/api/leads/:id/palette", para: "mandar o cartão de paleta" },
    { metodo: "POST", rota: "/api/leads/:id/brand-image", para: "salvar imagem da marca que o lead mandou" },
    { metodo: "GET", rota: "/api/agent/policy", para: "preço, prazo e regras vigentes" },
  ];
}

/* ------------------------------------------------------------------ */
/*  Números ao vivo                                                    */
/* ------------------------------------------------------------------ */

function numeros(): PerfilDeAgente["numeros"] {
  try {
    const db = getDb();
    const porStatus: Record<string, number> = {};
    for (const linha of db.prepare("SELECT pipeline_status AS s, COUNT(*) AS n FROM leads GROUP BY pipeline_status").all() as any[]) {
      porStatus[String(linha.s)] = Number(linha.n);
    }
    const corte = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const msgs = db.prepare("SELECT COUNT(*) AS n FROM communications WHERE created_at >= ?").get(corte) as any;
    let aceites = 0;
    try {
      const a = db.prepare("SELECT COUNT(*) AS n FROM contract_acceptances").get() as any;
      aceites = Number(a?.n || 0);
    } catch {
      aceites = 0;
    }
    return { porStatus, mensagens24h: Number(msgs?.n || 0), aceites };
  } catch {
    return { porStatus: {}, mensagens24h: 0, aceites: 0 };
  }
}

/* ------------------------------------------------------------------ */
/*  API pública                                                        */
/* ------------------------------------------------------------------ */

export function perfilDaClara(): PerfilDeAgente {
  const policy = getCommercialPolicy();
  return {
    id: "clara",
    nome: "Clara",
    papel: "Atendente comercial no WhatsApp",
    empresa: policy.companyName,
    ativa: true,
    canal: {
      tipo: "WhatsApp",
      numero: String(process.env.WHATSMAU_OWNER_PHONE || "+55 61 9379-7728"),
      instancia: String(process.env.WHATSMAU_INSTANCE || "leadradar"),
    },
    rotina: "acorda a cada 1 minuto quando existe mensagem de lead esperando",
    dono: "Paulo",
    skills: ["negociacao-fechamento-b2b"],
    jobId: JOB_CLARA,
    prompt: montarPrompt(JOB_CLARA),
    funil: { etapas: ETAPAS, portoes: PORTOES },
    recebe: blocosRecebidos(),
    ferramentas: ferramentas(),
    regras: [
      "Nunca manda duas mensagens seguidas.",
      "Nunca promete posição no Google — fala de título e descrição otimizados.",
      "Nunca dá desconto, nunca inventa promoção, nunca cria urgência falsa.",
      "Elogio não é pedido de link.",
      "Parcela é só a do plano: qualquer outro parcelamento confirma com o Paulo.",
      "Não diz que é robô, IA ou assistente virtual.",
    ],
    numeros: numeros(),
  };
}

export function perfisDeAgentes(): Array<Pick<PerfilDeAgente, "id" | "nome" | "papel" | "ativa" | "canal" | "jobId">> {
  const clara = perfilDaClara();
  return [
    { id: clara.id, nome: clara.nome, papel: clara.papel, ativa: clara.ativa, canal: clara.canal, jobId: clara.jobId },
    // Registro de futuros agentes: entram aqui quando existirem de verdade, com o seu job.
  ];
}

export const ETAPAS_DO_FUNIL = ETAPAS;
export const PORTOES_DO_FUNIL = PORTOES;
