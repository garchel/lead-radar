/**
 * Agente comercial de IA: escreve a abordagem, a conversa e os follow-ups.
 *
 * Arquitetura: DOSSIÊ (código) → MODELO (texto) → PORTÃO (QA) → humanização
 *
 * - O dossiê vem de `briefingService` (fatos reais, nunca do modelo).
 * - O modelo só tem uma tarefa: transformar o dossiê em UMA mensagem curta.
 * - O portão de QA rejeita preço inventado, link, textão, emoji, "prezado" e
 *   saudação repetida — e manda o modelo reescrever uma vez.
 * - Se ainda assim falhar (ou a IA estiver fora), cai no texto determinístico:
 *   o agente NUNCA deixa de responder por causa da IA.
 */

import { comDeepSeek, getAiClient } from "./aiClient";
import { recordAiUsage, usageFromResponse } from "./aiUsageService";
import { getGeminiModel } from "../config";
import { getCommunicationsByLead, getSetting } from "../store/db";
import type { StoredLead } from "../store/types";
import { buildLeadBriefing, type LeadBriefing } from "./briefingService";
import { WHATSAPP_STYLE_RULES, packageLines, whatsAppify } from "./messageStyle";
import { cartaoDePacotes } from "./offerCard";
import { blocoDeExperiencias, experienciasRelevantes, registrarUso } from "./lessonService";
import { sendOwnerAlert } from "./ownerAlertService";
import {
  allowedPrices,
  cheapestPackage,
  deliveryLabel,
  formatBRL,
  getCommercialPolicy,
} from "./commercialPolicy";
import { dispatchLeadContact, dispatchLeadReply, type ContactDispatchResult } from "./interactionService";

const GEMINI_TIMEOUT_MS = Number(process.env.GEMINI_AGENT_TIMEOUT_MS || 30000);

/**
 * `automation_agent_enabled` controla QUEM responde o WhatsApp — com o bot
 * Clara no comando, o auto-atendimento do app fica desligado. Não é um
 * interruptor da IA: a composição sempre tenta a IA e cai no texto
 * determinístico se ela falhar.
 */
export function agentEnabled(): boolean {
  try {
    return getSetting("automation_agent_enabled") !== "false";
  } catch {
    return true;
  }
}

export type ComposedSource = "ia" | "template";

export interface ComposedMessage {
  message: string;
  source: ComposedSource;
  /** Gancho comercial (métrica). */
  hook: string;
  /** Por que esse texto — auditoria, não vai para o cliente. */
  rationale?: string;
  /** O que o QA reprovou na 1ª tentativa (vazio = passou de primeira). */
  issues?: string[];
}

export interface AgentContext {
  lead: StoredLead;
  briefing: LeadBriefing;
}

/* ------------------------------------------------------------------ */
/*  Chamada ao modelo (com reserva, como manda o padrão do repo)       */
/* ------------------------------------------------------------------ */

function modelList(): string[] {
  const primary = getGeminiModel();
  const fallbacks = (
    process.env.GEMINI_AGENT_FALLBACK_MODEL ||
    process.env.GEMINI_PROFILE_FALLBACK_MODEL ||
    process.env.GEMINI_VISION_FALLBACK_MODEL ||
    "gemini-3.1-flash-lite"
  )
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return comDeepSeek(Array.from(new Set([primary, ...fallbacks])));
}

function isCapacityError(message: string): boolean {
  return /aborted|timeout|timed out|UNAVAILABLE|high demand|overloaded|503|500|502|429|quota/i.test(message);
}

/**
 * Uma chamada de texto ao Gemini. Devolve `null` quando não há chave, quando
 * todos os modelos estão sobrecarregados ou quando o texto volta vazio.
 * Erro definitivo (chave inválida, prompt bloqueado) também degrada para null:
 * o chamador tem fallback e o agente não pode morrer por causa da IA.
 */
async function generateText(prompt: string, opts: { temperature?: number } = {}): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const ai = getAiClient(apiKey);
  for (const model of modelList()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          temperature: opts.temperature ?? 0.7,
          maxOutputTokens: 400,
          abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        },
      });
      const raw = response.text?.trim();
      if (raw) {
        const uso = usageFromResponse(response, prompt, raw);
        recordAiUsage({ kind: "clara", model, tokensIn: uso.tokensIn, tokensOut: uso.tokensOut });
        return raw;
      }
    } catch (err: any) {
      const message = String(err?.message || err || "");
      if (isCapacityError(message)) continue;
      console.warn(`[agent] IA falhou (${model}): ${message.slice(0, 160)}`);
      return null;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/*  Portão de qualidade do texto                                       */
/* ------------------------------------------------------------------ */

const BANNED_OPENERS = /^(prezad[oa]|estimad[oa]|caro\b|cordialmente|atenciosamente)/i;
/**
 * Palavra proibida: formalidade e anything que denuncie robô.
 *
 * `\bbot\b` não serve: em JS, "ã" não é caractere de palavra, então o \b casa no meio de
 * "Bo*tão*" e o portão reprovava o cartão de oferta inteiro por causa do item
 * "*Botão de WhatsApp*". Agora a fronteira é explícita, aceitando letra acentuada.
 */
const BANNED_WORDS = /(prezad[oa]|estimad[oa]|cordialmente|atenciosamente|assistente virtual|chatbot|(?<![a-zà-ÿ])bot(?![a-zà-ÿ])|(?<![a-zà-ÿ])ia(?![a-zà-ÿ]))/i;
const URL_PATTERN = /(https?:\/\/|www\.|\.com\b|\.com\.br)/i;
/**
 * Emoji de verdade (blocos 1F000–1FAFF). NÃO usar faixas largas tipo
 * U+2600–27BF: "★" mora lá e é parte legítima do gancho ("5★ no Google").
 */
const EMOJI = /[\u{1F000}-\u{1FAFF}]/u;
const EMOJI_TODOS = /[\u{1F000}-\u{1FAFF}]/gu;
/**
 * Quantificador que o agente NÃO pode provar. "Muitos clientes desistem" é
 * afirmação sobre o negócio do lead que nenhum dado nosso sustenta — e é o
 * tipo de frase que queima a conversa quando o dono pergunta "quantos?".
 */
const UNPROVABLE = /\b(muitos|muitas|v[aá]rios|v[aá]rias|a maioria|grande parte|quase todos|quase todas|70%|80%|90%)\b/i;
const GREETING = /^(ol[áa]|oi|opa|bom dia|boa tarde|boa noite)\b/i;

export interface TextCheck {
  ok: boolean;
  issues: string[];
}

/** Remove acentos para comparar padrões com `\b` (que só entende ASCII). */
function deaccent(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function startsWithGreeting(text: string): boolean {
  return GREETING.test(deaccent(text));
}

/**
 * Extrai os valores em reais citados no texto — tanto `R$ 900` quanto
 * `900 reais` (o modelo escreve das duas formas; validar só `R$` deixaria
 * passar "2.500 reais" inventado).
 */
export function extractPrices(text: string): number[] {
  const found: number[] = [];
  const patterns = [
    /R\$\s*([\d.]+)(?:,(\d{2}))?/gi,
    /(?:^|[^\d])([\d]{1,3}(?:\.[\d]{3})+|[\d]{2,6})(?:,(\d{2}))?\s*(?:reais|real)\b/gi,
  ];
  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const value = Number(match[1].replace(/\./g, ""));
      if (Number.isFinite(value) && value > 0) found.push(value);
    }
  }
  return found;
}

/** Padroniza o valor citado para `R$ 900` (o modelo às vezes escreve "900 reais"). */
export function normalizePriceFormat(text: string, allowedPriceList: number[]): string {
  return text.replace(/([^\d]?)([\d]{1,3}(?:\.[\d]{3})+|[\d]{2,6})\s*(?:reais|real)\b/gi, (full, lead, raw) => {
    const value = Number(String(raw).replace(/\./g, ""));
    if (!allowedPriceList.includes(value)) return full;
    return `${lead}R$ ${raw}`;
  });
}

/**
 * Mesma limpeza, mas preservando quebra de linha.
 *
 * O cartão de oferta é uma lista: cada item numa linha. `normalizeSpaces` colapsa \s+ e
 * transformava o cartão em um parágrafo com "•" no meio — o formato que ele existe para
 * garantir morria no caminho (visto no draft de 28/11).
 */
function normalizeSpacesComLinhas(text: string): string {
  return text
    .replace(/\*\*/g, "")
    .replace(/^["'`“”]+|["'`“”]+$/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeSpaces(text: string): string {
  return text
    .replace(/\*\*/g, "")
    .replace(/^["'`“”]+|["'`“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Valida a mensagem ANTES de ela virar WhatsApp.
 * `previous` é o histórico: serve para proibir saudação repetida (o lead não
 * pode receber "Oi, tudo bem?" três vezes na mesma conversa).
 */
export function checkAgentText(
  raw: string,
  input: {
    kind: "approach" | "reply";
    allowedPriceList: number[];
    previousOutbound?: string[];
    /** O que o lead escreveu — o portão precisa saber a PERGUNTA, não só a resposta. */
    inbound?: string;
  }
): TextCheck {
  const issues: string[] = [];
  const text = normalizeSpaces(raw);
  // Cartão de preço é longo por natureza (dois pacotes + itens): 360 caracteres cortariam
  // itens. Fora do preço, a regra de mensagem curta continua valendo.
  const respostaDePreco = input.kind === "reply" && perguntaPreco(String(input.inbound || ""));
  const maxLength = input.kind === "approach" ? 420 : respostaDePreco ? 1100 : 360;
  const previous = input.previousOutbound || [];

  if (!text) issues.push("mensagem vazia");
  if (text.length > maxLength) issues.push(`texto longo (${text.length}/${maxLength} caracteres)`);
  if (BANNED_OPENERS.test(text)) issues.push("abertura formal (prezado/estimado)");
  if (BANNED_WORDS.test(text)) issues.push("palavra proibida (formalidade ou dizer que é bot/IA)");
  if (URL_PATTERN.test(text)) issues.push("link no corpo da mensagem");
  // A regra da casa é "até 3 emojis", não "nenhum". Reprovar qualquer emoji
  // derrubava resposta boa para o texto de reserva (aconteceu na simulação de
  // 19/11: a IA escreveu, o portão recusou por "emoji" e o lead ficou esperando).
  const emojis = (text.match(EMOJI_TODOS) || []).length;
  if (emojis > 3) issues.push(`emoji demais (${emojis}/3)`);
  if (UNPROVABLE.test(text)) issues.push("quantificador não comprovável (muitos/vários/a maioria)");

  for (const value of extractPrices(text)) {
    if (!input.allowedPriceList.includes(value)) issues.push(`preço não autorizado (R$ ${value})`);
  }
  if (input.kind === "approach" && !text.includes("?")) issues.push("sem pergunta (o toque precisa terminar com pergunta)");

  // Concordância curta não admite "não entendi": quem disse sim ouviu que não foi entendido.
  if (input.kind === "reply" && ehAfirmacaoCurta(String(input.inbound || ""))) {
    // E não admite repetir o cartão que ele acabou de receber: seria ler tudo de novo.
    const anterior = previous.join("\n");
    const jaTinhaOsDois = input.allowedPriceList.every((v) => anterior.includes(formatBRL(v)));
    const repeteOsDois = input.allowedPriceList.every((v) => text.includes(formatBRL(v)));
    if (jaTinhaOsDois && repeteOsDois) {
      issues.push("repetiu o cartão de preço em resposta a uma concordância");
    }
    if (/n[ãa]o\s+entendi|n[ãa]o\s+compreendi|n[ãa]o\s+ficou\s+claro|n[ãa]o\s+sei\s+o\s+que|pode\s+repetir|repete/i.test(text)) {
      issues.push("respondeu que não entendeu a uma concordância (\"sim\", \"pode\"...)");
    }
  }

  // Preço citado é preço COMPLETO: se o texto cita um pacote e não o outro, o cliente fica
  // sem comparação — foi o erro de 27/11 ("fica a partir de R$ 899"), e reapareceu como
  // "a partir de R$ 899" respondendo a um elogio, onde preço nem deveria entrar.
  if (input.kind === "reply") {
    const citados = input.allowedPriceList.filter(
      (valor) => text.includes(formatBRL(valor)) || text.includes(String(valor)),
    );
    if (citados.length > 0 && citados.length < input.allowedPriceList.length) {
      issues.push(`citou só um pacote (${citados.map((v) => formatBRL(v)).join(", ")}) — preço é sempre o cartão com os dois`);
    }
  }

  // Pergunta de preço se responde com os dois pacotes: um valor só deixa o cliente sem
  // comparação — foi o erro de 27/11 ("fica a partir de R$ 899").
  if (respostaDePreco) {
    const faltando = input.allowedPriceList.filter((valor) => !text.includes(formatBRL(valor)) && !text.includes(String(valor)));
    if (faltando.length) issues.push(`preço sem o cartão completo (faltou ${faltando.map((v) => formatBRL(v)).join(", ")})`);
  }

  const greetings = previous.filter((p) => startsWithGreeting(normalizeSpaces(p))).length;
  if (greetings > 0 && startsWithGreeting(text)) {
    issues.push("saudação repetida (já cumprimentamos nesta conversa)");
  }
  // Nunca repetir a mensagem anterior palavra por palavra.
  const normalizedPrevious = previous.map((p) => normalizeSpaces(p).toLowerCase());
  if (normalizedPrevious.includes(text.toLowerCase())) issues.push("mensagem idêntica à anterior");

  return { ok: issues.length === 0, issues };
}

/* ------------------------------------------------------------------ */
/*  Prompts                                                            */
/* ------------------------------------------------------------------ */

const VOICE_RULES = `## COMO ESCREVER
- Português do Brasil, tom de gente conversando no WhatsApp. Sem "prezado", sem markdown com #, sem link.
- 2 a 5 linhas curtas, uma ideia por linha (saudação / prova / proposta / pergunta). Nunca um bloco único corrido.
- NUNCA use travessão (—) nem meia-risca (–). É a marca mais óbvia de texto de IA: use vírgula ou ponto.
- Negrito do WhatsApp (*assim*) em no máximo 2 trechos-chave e no máximo 3 emojis (👋 ⭐ 📦 🚀).
- Uma única pergunta, curta, que se responde em 5 segundos ("posso te mandar?", "faz sentido?").
- Fale do negócio DELE primeiro; a empresa aparece no máximo uma vez.
- Escreva como se estivesse digitando no celular: frases curtas, sem parágrafo, sem bullet.
- Nunca invente fato, número, prêmio, cliente ou prazo que não esteja no dossiê.
- Você é a **Clara**, atendente da Vértice Páginas Web. Assine a apresentação com o seu nome ("aqui é a Clara, da Vértice").
- Nunca diga que é IA, bot, assistente virtual ou automação.
- Se o dossiê não tiver o dado que ele pediu, diga que confirma e faça uma pergunta — não chute.
- Nunca use quantificador que você não pode provar: "muitos clientes", "vários", "a maioria", "80%". Se não está no dossiê, não existe.
- Valor sempre no formato "R$ 899", nunca "899 reais".`;

function approachPrompt(ctx: AgentContext): string {
  const { briefing } = ctx;
  return `Você é a Clara, atendente da Vértice Páginas Web (vende landing pages para pequenos negócios), escrevendo UMA mensagem de WhatsApp.

${briefing.prompt}

${VOICE_RULES}

${WHATSAPP_STYLE_RULES}

## TAREFA
Escreva o toque descrito em "Objetivo deste toque".
- Use UM fato verificado e UMA consequência concreta. Não empilhe argumentos.
- Termine com uma pergunta de baixo esforço que ofereça a PRÉVIA da primeira tela (é gratuita). Nunca ofereça "proposta", "orçamento" ou "reunião" no primeiro contato.
- Preço e pacote NÃO entram neste toque. Nem cite os nomes dos pacotes: a conversa é sobre a página dele.

Responda APENAS com a mensagem, sem aspas e sem explicação.`;
}

function replyPrompt(ctx: AgentContext, inbound: string): string {
  const { briefing } = ctx;

  // Casos reais aprovados pelo Paulo, escolhidos pelo que o lead acabou de escrever.
  // Ficam no fim do prompt porque é a última coisa lida antes de responder.
  const licoes = experienciasRelevantes({
    nicho: String(ctx.lead.category || ""),
    estagio: String(ctx.lead.pipelineStatus || ""),
    texto: inbound,
    limite: 3,
  });
  if (licoes.length) registrarUso(licoes.map((l) => l.id));
  return `Você é um vendedor experiente de páginas web para pequenos negócios, respondendo no WhatsApp.

${briefing.prompt}

## O QUE ELE ACABOU DE ESCREVER
"${inbound}"

${VOICE_RULES}

${WHATSAPP_STYLE_RULES}

## TAREFA
Responda o que ele perguntou, respeitando esta ESCADA (não pule etapa):
1. Pediu a prévia/demonstração: confirme que vai montar e faça UMA pergunta objetiva (o que destacar, ou se tem logo/fotos).
2. Se a prévia JÁ foi enviada e ele reagiu bem: pergunte se ele quer conhecer os pacotes (sem citar valor ainda). Só depois dessa resposta sim é que preço entra.
3. Perguntou preço ou pediu os pacotes: aí sim apresente os pacotes em linhas separadas (nome, valor fechado e o que inclui), em negrito no nome e no valor. Liste de 4 a 8 benefícios curtos por pacote, um por linha, cada um sendo algo concreto que o cliente recebe. Nunca invente desconto, item que não esteja na política ou valor fora dela.
4. Se pediu para depois: concorde, pergunte a melhor semana/dia e não insista.
5. Se recusou: agradeça em uma linha e encerre. Não tente reverter.
6. Se foi vago ("oi", "manda"): confirme e faça uma pergunta de qualificação.
NUNCA ofereça pacote nem cite preço no primeiro contato: primeiro a prévia gratuita, depois o convite, depois o preço.
Nunca repita a saudação se o histórico já tem uma.
${perguntaPreco(inbound) ? blocoDoCartao(briefing.policy) : ""}
${ehAfirmacaoCurta(inbound) ? blocoDeConcordancia(briefing) : ""}
${blocoDeExperiencias(licoes)}

Responda APENAS com a mensagem, sem aspas e sem explicação.`;
}

/**
 * Preço no WhatsApp é CARTÃO, não prosa.
 *
 * O texto vem pronto do catálogo: nome e valor em negrito, um item por linha, os dois
 * pacotes e a pergunta de escolha no fim. A IA só transporta — se reescrevesse, voltaria
 * a citar um pacote só (foi o que aconteceu em 27/11: "fica a partir de R$ 899").
 */
function blocoDoCartao(policy: any): string {
  const cartao = cartaoDePacotes(policy, { fechamento: "Qual dos dois faz mais sentido pra você?" });
  return `
## ELE PERGUNTOU PREÇO — RESPONDA COM ESTE CARTÃO
Copie o texto abaixo EXATAMENTE como está, do começo ao fim, sem reescrever, sem resumir,
sem cortar pacote, sem trocar valor e sem acrescentar frase antes ou depois. Já está com
negrito e listas no formato que o WhatsApp entende:

${cartao}
`;
}

/**
 * Concordância curta usa a última pergunta como referência.
 *
 * "Sim" responde a pergunta anterior — não é texto vazio. Aqui a tarefa é executar o que
 * ele autorizou, nunca pedir para repetir.
 */
function blocoDeConcordancia(briefing: LeadBriefing): string {
  const ultima = [...briefing.history].reverse().find((h) => h.direction === "outbound");
  const pergunta = ultima ? String(ultima.text || "").split("\n").filter(Boolean).slice(-2).join(" ") : "";
  return `
## ELE CONCORDOU (resposta curta)
Ele respondeu afirmativamente${pergunta ? ` à sua última mensagem: "_${pergunta.slice(0, 180)}_"` : ""}.
Trate como SIM para o próximo passo combinado e execute a ação — não peça para ele repetir e
NUNCA diga que não entendeu. Se a pergunta anterior era sobre mandar a prévia, confirme que
vai mandar e diga em quanto tempo.

Atenção: se você acabou de mandar o CARTÃO de preço, "sim" não escolheu pacote. Nesse caso
NÃO repita o cartão (ele acabou de ler) — pergunte qual dos dois, em uma linha:
"Qual dos dois fica melhor pra você: o Essencial ou o Profissional?"
`;
}

function cadencePrompt(ctx: AgentContext, angle: "prova" | "prazo"): string {
  const { briefing } = ctx;
  const task =
    angle === "prova"
      ? `Este é o SEGUNDO toque (ele não respondeu). Traga algo concreto: a prévia gratuita já publicada, já que você viu o negócio dele no Google. Nada de "passando para saber se viu". Se a prévia JÁ foi enviada no histórico, não ofereça de novo: faça UMA pergunta curta sobre como chegam os contatos dele hoje (se chegam sabendo o que querem ou só perguntando preço).`
      : `Este é o TERCEIRO e ÚLTIMO toque. Faça uma pergunta de saída honesta: reconheça que talvez não seja prioridade agora e pergunte se pode encerrar o contato. Zero pressão, zero prazo inventado, zero escassez.`;
  return `Você é um vendedor experiente de páginas web para pequenos negócios, no WhatsApp.

${briefing.prompt}

${VOICE_RULES}

${WHATSAPP_STYLE_RULES}

## TAREFA
${task}
Não repita o que já foi dito no histórico.

Responda APENAS com a mensagem, sem aspas e sem explicação.`;
}

/* ------------------------------------------------------------------ */
/*  Fallback determinístico (sem IA)                                   */
/* ------------------------------------------------------------------ */

/**
 * Texto de emergência. Segue a MESMA estrutura do prompt (fato + perda +
 * pergunta) para o lead não perceber que a IA caiu. Usa só dado do briefing.
 */
export function fallbackApproachMessage(briefing: LeadBriefing, angle: "abertura" | "prova" | "prazo" = "abertura"): string {
  const name = briefing.displayName;
  const fact = briefing.facts[0] || `Achei a ${name} no Google`;
  const loss = briefing.losses[0] || "quem procura no Google não encontra vocês";

  if (angle === "prova") {
    return whatsAppify(
      [
        `Oi, ${name}! Fiz uma prévia de como ficaria a página de vocês 👀`,
        "",
        "Já vem com botão de WhatsApp e formulário de orçamento.",
        "",
        "É grátis. Quer ver como ficou?",
      ].join("\n")
    );
  }
  if (angle === "prazo") {
    return whatsAppify(
      [
        `Oi, ${name}. Imagino que site não seja prioridade agora.`,
        "",
        "Quer que eu encerre o contato por aqui? Se um dia fizer sentido, é só me chamar.",
      ].join("\n")
    );
  }
  return whatsAppify(
    [
      `Oi! Vi a ${name} no Google 👋`,
      "",
      `${fact.replace(/\.$/, "")}, e ${loss}.`,
      "",
      "A gente monta uma página bonita, rápida e funcional, com botão de WhatsApp levando o cliente direto pra você. A prévia é grátis.",
      "",
      "Posso te mandar?",
    ].join("\n")
  );
}

export function fallbackReplyMessage(briefing: LeadBriefing, inbound: string): string {
  const policy = briefing.policy;
  const cheapest = cheapestPackage(policy);
  const text = inbound.toLowerCase();

  if (/quanto|pre[çc]o|valor|custa|or[çc]amento/.test(text)) {
    // Mesma lista de benefícios do documento dos pacotes: quando a IA está fora
    // do ar, o cliente ainda recebe o escopo, não uma linha seca com o preço.
    return whatsAppify(
      [
        "Claro, te explico rapidinho 🙂",
        "",
        ...packageLines(policy, { detailed: true }),
        "",
        `Pra fechar: a *prévia é grátis* e o prazo é de ${deliveryLabel(policy)} depois do ok.`,
        "",
        "Quer que eu monte a prévia da sua?",
      ].join("\n")
    );
  }
  if (/n[aã]o (tenho|quero)|sem interesse|para de/.test(text)) {
    return "Sem problema, obrigado pelo retorno. Não envio mais mensagens.";
  }
  if (/depois|semana|amanh[ãa]|mais tarde/.test(text)) {
    return "Combinado. Qual dia da semana fica melhor pra eu te chamar?";
  }
  return `Perfeito. Pra eu montar a prévia: o que você quer que apareça primeiro na página? E entrega em ${deliveryLabel(policy)} depois do ok.`;
}

/* ------------------------------------------------------------------ */
/*  Composição                                                         */
/* ------------------------------------------------------------------ */

interface ComposeResultOptions {
  kind: "approach" | "reply";
  angle?: "abertura" | "prova" | "prazo";
  inbound?: string;
}

/**
 * Pergunta de preço, do jeito que o cliente escreve no WhatsApp.
 *
 * Existe para o preço sair no CARTÃO (os dois pacotes, mesmo formato sempre) em vez de
 * prosa improvisada. Na simulação de 27/11 a resposta saiu "fica a partir de R$ 899" —
 * um pacote só, sem o Profissional, e o lead não teve como comparar.
 */
const PERGUNTA_PRECO =
  /(pre[çc]o|quanto\s+(custa|cobra|fica|sai|é|e)|quanto\s+vai|valor|valores|custa|cobr\w*|or[çc]amento|os\s+pacotes|quais\s+pacotes|quais\s+os\s+planos|investimento|mensalidade|tabela)/i;

export function perguntaPreco(texto: string): boolean {
  return PERGUNTA_PRECO.test(String(texto || ""));
}

/**
 * Concordância curta: "sim", "pode", "beleza", "ok".
 *
 * Sozinha ela não tem conteúdo, mas TEM referência: a última pergunta que a Clara fez.
 * Responder "não entendi o sim" é o pior dos mundos — o cliente disse sim e ouviu que
 * não foi entendido (aconteceu na simulação de 28/11).
 */
const AFIRMACAO =
  /^\s*(sim|s|si|ok|okay|okey|blz|beleza|beleza então|pode|pode ser|pode mandar|claro|com certeza|fechado|isso|isso mesmo|exato|acho que sim|uhum|aham|positivo|vamos|vamos nessa|bora|tá|ta|tá bom|ta bom|tudo bem|combinado|perfeito|show|demais|manda|manda ver|quero|quero sim)[\s.!,]*$/i;

export function ehAfirmacaoCurta(texto: string): boolean {
  const original = String(texto || "").trim();
  const limpo = original.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F900}-\u{1F9FF}]/gu, "").trim();
  // "👍" sozinho é concordância: não tem palavra, mas também não tem dúvida.
  if (!limpo) return original.length > 0 && original.length <= 4;
  return limpo.length <= 20 && AFIRMACAO.test(limpo);
}

function previousOutboundTexts(briefing: LeadBriefing): string[] {
  return briefing.history.filter((h) => h.direction === "outbound").map((h) => h.text);
}

/**
 * Pede o texto à IA, valida, e se reprovar tenta UMA vez com a correção
 * explícita. Devolve `null` quando a IA não entrega algo aceitável — e os
 * motivos da reprovação, que ficam registrados para auditoria.
 */
async function composeWithGuardrails(
  ctx: AgentContext,
  opts: ComposeResultOptions
): Promise<{ composed: ComposedMessage | null; issues: string[] }> {
  const { briefing } = ctx;
  const basePrompt =
    opts.kind === "reply"
      ? replyPrompt(ctx, String(opts.inbound || ""))
      : opts.angle === "abertura"
        ? approachPrompt(ctx)
        : cadencePrompt(ctx, opts.angle === "prova" ? "prova" : "prazo");

  const allowed = allowedPrices(briefing.policy);
  const previous = previousOutboundTexts(briefing);
  let issues: string[] = [];

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const hint =
      attempt === 0
        ? ""
        : `\n\n## CORRIJA ANTES DE RESPONDER\nA tentativa anterior foi reprovada por: ${issues.join("; ")}. Reescreva respeitando essas regras.`;
    const raw = await generateText(`${basePrompt}${hint}`);
    if (!raw) return { composed: null, issues: ["IA indisponível"] };

    const inlet = String(opts.inbound || "");
    const base = opts.kind === "reply" && perguntaPreco(inlet) ? normalizeSpacesComLinhas(raw) : normalizeSpaces(raw);
    const text = normalizePriceFormat(base, allowed);
    const check = checkAgentText(text, {
      kind: opts.kind,
      allowedPriceList: allowed,
      previousOutbound: previous,
      inbound: opts.inbound,
    });
    if (check.ok) {
      return {
        composed: {
          message: text,
          source: "ia",
          hook: hookFor(briefing, opts),
          issues: attempt > 0 ? issues : undefined,
          rationale: `objetivo=${briefing.objective}`,
        },
        issues,
      };
    }
    issues = check.issues;
  }

  return { composed: null, issues };
}

function hookFor(briefing: LeadBriefing, opts: ComposeResultOptions): string {
  if (opts.kind === "reply") return "conversa";
  if (opts.angle === "prova") return "preview";
  if (opts.angle === "prazo") return "exit_question";
  const status = briefing.facts.join(" ").toLowerCase();
  if (status.includes("marketplace")) return "marketplace";
  if (status.includes("rede social")) return "social_only";
  return "sem_site";
}

/* ------------------------------------------------------------------ */
/*  API pública usada pelo autopilot, pela cadência e pelo webhook     */
/* ------------------------------------------------------------------ */

/** Mensagem de primeiro contato (D0). */
export async function composeApproachMessage(lead: StoredLead, angle: "abertura" | "prova" | "prazo" = "abertura"): Promise<ComposedMessage> {
  const briefing = buildLeadBriefing(lead, getCommercialPolicy());
  const { composed, issues } = await composeWithGuardrails({ lead, briefing }, { kind: "approach", angle });
  if (composed) return composed;
  if (issues.length) console.warn(`[agent] IA reprovada (${angle}) para ${lead.name}: ${issues.join("; ")}`);
  return {
    message: fallbackApproachMessage(briefing, angle),
    source: "template",
    hook: hookFor(briefing, { kind: "approach", angle }),
    issues,
  };
}

/** Mensagem de follow-up da cadência (D+3 = prova, D+7 = saída). */
export async function composeCadenceMessage(lead: StoredLead, angle: "prova" | "prazo"): Promise<ComposedMessage> {
  return composeApproachMessage(lead, angle);
}

/** Resposta a uma mensagem recebida. */
export async function composeReplyMessage(lead: StoredLead, inbound: string): Promise<ComposedMessage> {
  const briefing = buildLeadBriefing(lead, getCommercialPolicy());
  const { composed, issues } = await composeWithGuardrails({ lead, briefing }, { kind: "reply", inbound });
  if (composed) return composed;
  if (issues.length) console.warn(`[agent] IA reprovada (resposta) para ${lead.name}: ${issues.join("; ")}`);
  // A IA não entregou texto aceitável: o lead vai receber o texto padrão, mas o
  // Paulo precisa saber que a conversa saiu do trilho.
  void sendOwnerAlert({
    kind: "ia_falhou",
    detail: issues.join("; ") || "a IA não devolveu texto",
    leadId: lead.id,
    leadName: lead.name,
    leadPhone: lead.phone,
  });
  return {
    message: fallbackReplyMessage(briefing, inbound),
    source: "template",
    hook: "conversa",
    issues,
  };
}

/** Aborda o lead: compõe e envia pelo mesmo caminho de todo envio. */
export async function approachLead(lead: StoredLead): Promise<ComposedMessage & { dispatch: ContactDispatchResult }> {
  const composed = await composeApproachMessage(lead, "abertura");
  const dispatch = await dispatchLeadContact(lead, {
    channel: "whatsapp",
    message: composed.message,
    hook: composed.hook,
  });
  return { ...composed, dispatch };
}

/**
 * Responde o lead. Recusa/opt-out NÃO passam por aqui: quem recusa nunca mais
 * recebe mensagem (LGPD) — a única exceção é o agradecimento em uma linha,
 * decidido no webhook.
 */
export async function answerLead(lead: StoredLead, inbound: string): Promise<ComposedMessage & { dispatch: ContactDispatchResult | null }> {
  if (lead.doNotContact) {
    return {
      message: "",
      source: "template",
      hook: "conversa",
      dispatch: null,
    };
  }

  // Só responde conversa ABERTA (a última mensagem é dele). Sem esta guarda,
  // `dispatchLeadReply` cai em `dispatchLeadContact` e vira um novo contato —
  // o lead receberia uma abordagem no meio de uma resposta.
  const latest = getCommunicationsByLead(lead.id)[0];
  if (!latest || latest.direction !== "inbound") {
    return { message: "", source: "template", hook: "conversa", dispatch: null };
  }

  const composed = await composeReplyMessage(lead, inbound);
  // Marca a origem: a mensagem da rede de seguranca nao e uma fala da Clara. Sem
  // este hook, o turno dela ficava "respondido" por um texto de outro repertorio
  // (foi assim que o lead recebeu "primeira tela" e "qual servico primeiro").
  const dispatch = await dispatchLeadReply(lead, { channel: "whatsapp", message: composed.message, hook: "fallback_ia" });

  // Ninguém respondeu: ou o gateway recusou, ou a humanização barrou. O lead está
  // esperando e o Paulo é a única pessoa que pode destravar.
  if (dispatch.status !== "sent") {
    void sendOwnerAlert({
      kind: dispatch.blocked ? "resposta_bloqueada" : "envio_falhou",
      detail: dispatch.detail || `status ${dispatch.status}`,
      leadId: lead.id,
      leadName: lead.name,
      leadPhone: lead.phone,
    });
  }

  return { ...composed, dispatch };
}
