import nodemailer from "nodemailer";
import { StoredLead } from "../store/types";
import { ehDocumentoJuridico, whatsAppify } from "./messageStyle";
import { recordCommunication, getSetting, getCommunicationsByLead, getLeadById } from "../store/db";
import { primaryAuditHook } from "./siteAuditService";
import { effectiveWebsiteStatus } from "./presenceService";
import { runPaced, type SendPurpose } from "./humanizeService";
import { avaliarNicho } from "./nichoGate";
import { avaliarEnvio } from "./outboundGuard";

/* ------------------------------------------------------------------ */
/*  Contact dispatch — só confirma sucesso após um envio real.         */
/*  Toda tentativa, inclusive uma falha de configuração, é registrada   */
/*  em `communications` para auditoria.                                 */
/*                                                                     */
/*  WhatsApp — backends escolhidos por WHATSAPP_PROVIDER:               */
/*    "auto" (default) | "evolution" | "whatsmiau" | "meta" | "legacy" */
/*                                                                     */
/*  1) evolution — EVOLUTION_API_URL + EVOLUTION_API_KEY + INSTANCE     */
/*     POST {URL}/message/sendText/{INSTANCE}  header apikey            */
/*     Body: { number: "5511...", text }   (self-hosted, gratuito)      */
/*                                                                     */
/*  2) whatsmiau — WHATSMIAU_API_KEY + WHATSMIAU_INSTANCE               */
/*     POST https://api.whatsmiau.dev/v2/message/sendText/{INSTANCE}     */
/*     Body: { number: "5511...", text }                                */
/*                                                                     */
/*  3) meta — META_WHATSAPP_TOKEN + META_PHONE_NUMBER_ID                */
/*     POST https://graph.facebook.com/v18.0/{PHONE_ID}/messages        */
/*     Body: { messaging_product:"whatsapp", to, type:"text",           */
/*             text:{ body } }                                          */
/*    (Cloud API oficial — fora da janela 24h exige template; aqui       */
/*     enviamos texto livre: use somente em conversas abertas ou teste)  */
/*                                                                     */
/*  4) legacy — WHATSAPP_API_URL webhook genérico { token, to, message } */
/*                                                                     */
/*  "auto" resolve na ordem evolution → whatsmiau → meta → legacy.      */
/*                                                                     */
/*  E-mail: requer SMTP_HOST e envia via nodemailer.                   */
/* ------------------------------------------------------------------ */

export type WhatsappProvider = "evolution" | "whatsmiau" | "meta" | "legacy";
export type WhatsappProviderChoice = "auto" | WhatsappProvider;

/** Resolve o backend efetivo: setting persistido (UI) > env WHATSAPP_PROVIDER > auto. */
export function resolveWhatsappProvider(): { provider: WhatsappProvider | null; reason: string } {
  // A escolha feita na UI (persistida no SQLite) tem precedência sobre o .env
  let choice: string;
  try {
    const saved = getSetting("whatsapp_provider");
    if (saved) {
      choice = saved;
    } else {
      choice = (process.env.WHATSAPP_PROVIDER || "auto").trim().toLowerCase();
    }
  } catch {
    choice = (process.env.WHATSAPP_PROVIDER || "auto").trim().toLowerCase();
  }
  const source = getSetting("whatsapp_provider") ? "selecionado na UI" : "definido via .env";

  const hasEvolution = Boolean((process.env.EVOLUTION_API_URL || "").trim());
  const hasWhatsmiau = Boolean((process.env.WHATSMIAU_API_URL || "").trim() && (process.env.WHATSMIAU_API_KEY || "").trim());
  const hasMeta = Boolean((process.env.META_WHATSAPP_TOKEN || "").trim() && (process.env.META_PHONE_NUMBER_ID || "").trim());
  const hasLegacy = Boolean((process.env.WHATSAPP_API_URL || "").trim());

  if (choice === "evolution") {
    return hasEvolution
      ? { provider: "evolution", reason: "selecionado manualmente" }
      : { provider: null, reason: "WHATSAPP_PROVIDER=evolution mas EVOLUTION_API_URL não configurada." };
  }
  if (choice === "whatsmiau") {
    return hasWhatsmiau
      ? { provider: "whatsmiau", reason: "selecionado manualmente" }
      : { provider: null, reason: "WHATSAPP_PROVIDER=whatsmiau mas WHATSMIAU_API_URL/WHATSMIAU_API_KEY não configurados." };
  }
  if (choice === "meta") {
    return hasMeta
      ? { provider: "meta", reason: "selecionado manualmente" }
      : { provider: null, reason: "WHATSAPP_PROVIDER=meta mas META_WHATSAPP_TOKEN/META_PHONE_NUMBER_ID não configurados." };
  }
  if (choice === "legacy") {
    return hasLegacy
      ? { provider: "legacy", reason: "selecionado manualmente" }
      : { provider: null, reason: "WHATSAPP_PROVIDER=legacy mas WHATSAPP_API_URL não configurada." };
  }

  // auto: ordem evolution → whatsmiau → meta → legacy
  if (hasEvolution) return { provider: "evolution", reason: "auto (Evolution configurada)" };
  if (hasWhatsmiau) return { provider: "whatsmiau", reason: "auto (Whatsmiau configurada)" };
  if (hasMeta) return { provider: "meta", reason: "auto (Meta configurada)" };
  if (hasLegacy) return { provider: "legacy", reason: "auto (webhook genérico configurado)" };
  return { provider: null, reason: "Nenhum backend WhatsApp configurado." };
}

export type ContactChannel = "whatsapp" | "email";
export type ContactStatus = "sent" | "failed";

export interface ContactResult {
  channel: ContactChannel;
  status: ContactStatus;
  communicationId: string;
  to: string;
  detail: string;
  /** true quando a humanização (janela/teto/pausa) barrou o envio. */
  blocked?: boolean;
  /** Quando o próximo envio é liberado (ISO) — só em bloqueios por janela/teto/pausa. */
  nextAllowedAt?: string;
}

/** Normaliza telefone para E.164 (Brasil: 10-11 dígitos recebem o prefixo 55). */
export function normalizeToE164(phone: string): string {
  const digits = String(phone || "").replace(/\D/g, "");
  if (![10, 11, 12, 13].includes(digits.length)) return "";
  return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
}

/* ------------------------------------------------------------------ */
/*  Higiene de encoding                                                */
/*                                                                     */
/*  Texto que chega por API/MCP/paste pode vir fora de UTF-8. Dois     */
/*  casos distintos:                                                    */
/*   a) bytes inválidos (ex.: cp1252) → o Node troca por U+FFFD e o     */
/*      acento se perde PARA SEMPRE: não dá para consertar, então a     */
/*      mensagem é recusada em vez de sair cheia de "�".                */
/*   b) mojibake clássico (UTF-8 lido como latin1: "OlÃ¡") → dá para    */
/*      reverter e a mensagem sai certa.                                */
/* ------------------------------------------------------------------ */

/** Marcadores de mojibake pt-BR — nunca aparecem em texto legítimo. */
const MOJIBAKE_RE = /(?:Ã[\u0080-\u00BF]|Â[\u0080-\u00BF]|â€[\u0080-\u00BF\u2122\u009C\u009D]?)/;

/** true quando o texto tem caracteres perdidos na decodificação (U+FFFD). */
export function hasLostCharacters(text: string): boolean {
  return typeof text === "string" && text.includes("\uFFFD");
}

/** Reverte mojibake latin1→UTF-8 somente quando o resultado é comprovadamente melhor. */
export function repairMojibake(text: string): { text: string; repaired: boolean } {
  if (!text || !MOJIBAKE_RE.test(text)) return { text, repaired: false };
  const candidate = Buffer.from(text, "latin1").toString("utf8");
  if (!candidate || candidate.includes("\uFFFD") || MOJIBAKE_RE.test(candidate)) {
    return { text, repaired: false };
  }
  return { text: candidate, repaired: true };
}

// Timeout para chamadas às APIs de WhatsApp — evita job travado em endpoint lento
const WHATSAPP_FETCH_TIMEOUT_MS = Number(process.env.WHATSAPP_FETCH_TIMEOUT_MS || 15000);

/**
 * Mídia tem prazo próprio.
 *
 * O gateway precisa baixar o arquivo da URL pública e subir para o WhatsApp — um PDF de
 * 150 KB passa fácil dos 15 s do texto. Abortar antes disso marcava a mensagem como falha
 * enquanto o arquivo chegava de fato ao cliente (e a próxima tentativa duplicava o envio).
 */
const WHATSAPP_MEDIA_TIMEOUT_MS = Number(process.env.WHATSAPP_MEDIA_TIMEOUT_MS || 90000);

interface SendOutcome {
  detail: string;
  /** `key.id` (Evolution/WhatsMiau) ou `messages[0].id` (Meta) — base do ACK. */
  externalId?: string;
}

/** Lê o corpo JSON do provedor (tolerante a mocks/respostas vazias). */
async function readResponsePayload(res: Response): Promise<any> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Extrai o id da mensagem no formato de cada provedor. */
function readProviderMessageId(payload: any): string | undefined {
  const candidate =
    payload?.key?.id ??
    payload?.message?.key?.id ??
    payload?.data?.key?.id ??
    payload?.messages?.[0]?.id ??
    payload?.id;
  return typeof candidate === "string" && candidate.trim() ? candidate.trim() : undefined;
}

/** Envio via Evolution API (self-hosted). Retorna detail com resultado. */
async function sendViaEvolution(to: string, message: string): Promise<SendOutcome> {
  const baseUrl = (process.env.EVOLUTION_API_URL || "").replace(/\/$/, "");
  const apiKey = process.env.EVOLUTION_API_KEY;
  const instance = process.env.EVOLUTION_INSTANCE || "leadradar";

  const res = await fetch(`${baseUrl}/message/sendText/${instance}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: apiKey || "" },
    body: JSON.stringify({ number: to, text: message }),
    signal: AbortSignal.timeout(WHATSAPP_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Evolution API HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
  }
  const payload = await readResponsePayload(res);
  return { detail: `Enviado via Evolution API (${instance})`, externalId: readProviderMessageId(payload) };
}

/** Envio via WhatsMiau self-hosted (fork da Evolution, endpoints com prefixo /v1). */
/**
 * Imagem/documento no WhatsMiau: `POST /v1/message/sendMedia/{instance}`.
 * `media` é URL pública (o gateway baixa), daí a necessidade de publicar antes.
 */
async function sendViaWhatsmiauMedia(
  to: string,
  media: { url: string; fileName: string; mimetype?: string; caption?: string }
): Promise<SendOutcome> {
  const baseUrl = (process.env.WHATSMIAU_API_URL || "").replace(/\/$/, "");
  const instance = process.env.WHATSMIAU_INSTANCE || "leadradar";
  const mimetype = media.mimetype || "image/png";

  // Só dígitos. O gateway monta o JID com o que recebe: com "+55 61 99525-4732" ele tenta
  // buscar um usuário que não existe e devolve 500 "failed to get user info" — no texto ele
  // normaliza sozinho, na mídia não.
  const destino = String(to || "").replace(/\D/g, "");

  const res = await fetch(`${baseUrl}/v1/message/sendMedia/${instance}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: process.env.WHATSMIAU_API_KEY || "" },
    body: JSON.stringify({
      number: destino,
      mediatype: mimetype.startsWith("image/") ? "image" : "document",
      mimetype,
      media: media.url,
      fileName: media.fileName,
      caption: media.caption || "",
    }),
    signal: AbortSignal.timeout(WHATSAPP_MEDIA_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WhatsMiau mídia HTTP ${res.status}${body ? `: ${body.slice(0, 140)}` : ""}`);
  }
  const payload = await readResponsePayload(res);
  return { detail: "Imagem enviada via whatsmiau", externalId: readProviderMessageId(payload) };
}

async function sendViaWhatsmiau(to: string, message: string): Promise<SendOutcome> {
  const baseUrl = (process.env.WHATSMIAU_API_URL || "").replace(/\/$/, "");
  const apiKey = process.env.WHATSMIAU_API_KEY;
  const instance = process.env.WHATSMIAU_INSTANCE || "leadradar";

  // Body conforme DTO real do WhatsMiau (server/dto/message.go: SendTextRequest):
  // { "number": "<JID>", "text": "<mensagem>" }. O campo é "text" — NÃO "textMessage".
  const res = await fetch(`${baseUrl}/v1/message/sendText/${instance}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: apiKey || "" },
    body: JSON.stringify({ number: to, text: message }),
    signal: AbortSignal.timeout(WHATSAPP_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`WhatsMiau HTTP ${res.status}${body ? `: ${body.slice(0, 120)}` : ""}`);
  }
  const payload = await readResponsePayload(res);
  return { detail: `Enviado via WhatsMiau (${instance})`, externalId: readProviderMessageId(payload) };
}

/** Envio via Meta WhatsApp Cloud API (oficial). Texto livre — janela 24h. */
async function sendViaMeta(to: string, message: string): Promise<SendOutcome> {
  const token = process.env.META_WHATSAPP_TOKEN;
  const phoneId = process.env.META_PHONE_NUMBER_ID;
  const version = process.env.META_GRAPH_VERSION || "v18.0";

  const res = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: message },
    }),
    signal: AbortSignal.timeout(WHATSAPP_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Meta Cloud API HTTP ${res.status}${body ? `: ${body.slice(0, 160)}` : ""}`);
  }
  const payload = await readResponsePayload(res);
  return { detail: `Enviado via Meta Cloud API (${phoneId})`, externalId: readProviderMessageId(payload) };
}

/**
 * Envia a mensagem pelo backend ativo e registra a comunicação.
 * Centraliza o caminho de envio (usado tanto por lead cadastrado quanto por
 * número avulso) para garantir auditoria em `communications`.
 *
 * TODO envio passa pela humanização (`runPaced`): janela de horário, tetos
 * diários, pausa entre envios e delay de digitação. Quando o gate barra, nada
 * é enviado e a comunicação fica `failed` com o motivo (reenviável pela outbox).
 */
async function deliverWhatsApp(
  leadId: string,
  to: string,
  message: string,
  hook?: string,
  purpose: SendPurpose = "prospect"
): Promise<ContactResult> {
  // Texto com bytes perdidos (U+FFFD): melhor recusar do que mandar "�" ao cliente.
  if (hasLostCharacters(message)) {
    const lostText = "Texto com caracteres inválidos (encoding quebrado — contém \"�\"): nada foi enviado. Reenvie a mensagem em UTF-8.";
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message, hook, errorDetail: lostText });
    return {
      channel: "whatsapp",
      status: "failed",
      communicationId: id,
      to,
      detail:
        "Texto com caracteres inválidos (encoding quebrado — contém \"�\"): nada foi enviado. " +
        "Reenvie a mensagem em UTF-8.",
    };
  }
  const encoding = repairMojibake(message);
  // Estilo único de saída: sem travessão (marca de IA) e em blocos legíveis — EXCETO
  // documento: contrato vai como foi escrito, senão o texto entregue não é o texto que o
  // aceite registrou (e a tabela de CPF/CNPJ vira vírgula).
  const text = ehDocumentoJuridico(encoding.text) ? encoding.text.replace(/\r\n/g, "\n").trim() : whatsAppify(encoding.text);

  // Travas de saída: ambiente de teste, número fictício, freio do dono, rajada e texto
  // de template repetido para outra pessoa. Fica antes de qualquer provider e vale para
  // todo caminho (webhook, agente, MCP, cadência). Incidente: "Dá um minutinho" saiu
  // para 3 números fictícios em toda execução da suíte de testes.
  const vereditoEnvio = avaliarEnvio({ leadId, mensagem: text, to });
  if (!vereditoEnvio.liberado) {
    const id = recordCommunication({
      leadId,
      channel: "whatsapp",
      status: "failed",
      toAddress: to,
      message: text,
      hook,
      errorDetail: vereditoEnvio.motivo,
    });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: vereditoEnvio.motivo, blocked: true };
  }

  const { provider, reason } = resolveWhatsappProvider();
  if (!provider) {
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: text, hook, errorDetail: reason });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: reason };
  }

  try {
    const paced = await runPaced({
      leadId,
      purpose,
      message: text,
      task: () => sendThroughProvider(provider, to, text),
    });

    if (paced.blocked) {
      const id = recordCommunication({
        leadId,
        channel: "whatsapp",
        status: "failed",
        toAddress: to,
        message: text,
        hook,
        errorDetail: paced.blocked.reason || "Envio bloqueado pela humanização do WhatsApp.",
      });
      return {
        channel: "whatsapp",
        status: "failed",
        communicationId: id,
        to,
        detail: paced.blocked.reason || "Envio bloqueado pela humanização do WhatsApp.",
        blocked: true,
        nextAllowedAt: paced.blocked.nextAllowedAt,
      };
    }

    const outcome = (paced.value as SendOutcome) || { detail: `Enviado via ${provider}` };
    const id = recordCommunication({
      leadId,
      channel: "whatsapp",
      status: "sent",
      toAddress: to,
      message: text,
      hook,
      externalId: outcome.externalId,
      sentAt: new Date().toISOString(),
    });
    const typing =
      paced.typingMs && paced.typingMs > 0
        ? ` — simulação de digitação ${(paced.typingMs / 1000).toFixed(1)}s`
        : "";
    const fixed = encoding.repaired ? " — encoding corrigido (latin1→UTF-8)" : "";
    return { channel: "whatsapp", status: "sent", communicationId: id, to, detail: `${outcome.detail}${typing}${fixed}` };
  } catch (e: any) {
    const failure = `${e?.message || "Falha no envio"} (backend: ${provider} — ${reason})`;
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: text, hook, errorDetail: failure });
    return {
      channel: "whatsapp",
      status: "failed",
      communicationId: id,
      to,
      detail: failure,
    };
  }
}

/** Despacha para o backend já resolvido. Erros sobem para o chamador. */
async function sendThroughProvider(provider: WhatsappProvider, to: string, message: string): Promise<SendOutcome> {
  if (provider === "evolution") return sendViaEvolution(to, message);
  if (provider === "whatsmiau") return sendViaWhatsmiau(to, message);
  if (provider === "meta") return sendViaMeta(to, message);

  const legacyUrl = process.env.WHATSAPP_API_URL;
  const res = await fetch(legacyUrl as string, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: process.env.WHATSAPP_API_TOKEN, to, message }),
    signal: AbortSignal.timeout(WHATSAPP_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const payload = await readResponsePayload(res);
  return {
    detail: `Enviado via webhook legado (${legacyUrl})`,
    externalId: readProviderMessageId(payload),
  };
}

/**
 * Envia imagem com legenda pelo WhatsApp.
 *
 * Passa pelo mesmo portão do texto (`runPaced`: janela 7–20h, pausa, tetos) e
 * registra a comunicação do mesmo jeito — mídia não é atalho para furar regra.
 * Só o provider WhatsMiau tem esse endpoint; nos outros, cai em erro claro.
 */
/**
 * A conversa está esperando o lead?
 *
 * `true` quando a última mensagem registrada é nossa, ou seja, mandar outra agora
 * seria duas seguidas. Lê o banco na hora do envio, não o estado que o chamador
 * tinha quando começou a pensar: foi essa diferença que gerou mensagem dupla numa
 * simulação (o monitor leu `already_answered: false` e a IA de segurança respondeu
 * antes do envio).
 */
function registroDeImagem(media: { fileName: string }, caption: string): string {
  return `[imagem] ${media.fileName}\n\n${caption}`;
}

/**
 * A última mensagem que REALMENTE saiu foi nossa?
 *
 * Só conta mensagem entregue. Tentativa que falhou, foi bloqueada ou ficou pendente não
 * chegou ao cliente — tratá-la como "nossa" travava a conversa para sempre: cada tentativa
 * bloqueada gravava mais uma linha "nossa" no histórico, e a próxima também era bloqueada.
 * Efeito prático: a Clara ficava muda com o cliente esperando resposta.
 */
export function ultimaMensagemEhNossa(leadId: string): boolean {
  const historico = getCommunicationsByLead(leadId);
  const ultimaQueConta = historico.find(
    (c) => c.direction === "inbound" || (c.direction === "outbound" && (c.status === "sent" || c.status === "delivered")),
  );
  return ultimaQueConta?.direction === "outbound";
}

export async function deliverWhatsAppMedia(
  leadId: string,
  to: string,
  caption: string,
  media: { url: string; fileName: string; mimetype?: string },
  hook?: string,
  purpose: SendPurpose = "reply",
  /** Modo teste do dono (lead de simulação): ignora a espera de resposta e a janela. */
  opts: { semEsperarResposta?: boolean; ignorarJanela?: boolean } = {}
): Promise<ContactResult> {
  // Porteiro de direção: imagem também é mensagem. Se a última foi nossa, o lead
  // ainda não respondeu e esta enviaria duas seguidas (foi o que aconteceu com a
  // paleta depois de a IA de segurança responder).
  const vereditoMidia = avaliarEnvio({ leadId, mensagem: `${media?.fileName || ""} ${caption || ""}`, to });
  if (!vereditoMidia.liberado) {
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: registroDeImagem(media, caption), hook, errorDetail: vereditoMidia.motivo });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: vereditoMidia.motivo, blocked: true };
  }

  if (purpose === "reply" && !opts.semEsperarResposta && ultimaMensagemEhNossa(leadId)) {
    const id = recordCommunication({
      leadId,
      channel: "whatsapp",
      status: "failed",
      toAddress: to,
      message: registroDeImagem(media, caption),
      hook,
      errorDetail: "A última mensagem da conversa é nossa. Espere o lead responder.",
    });
    return {
      channel: "whatsapp",
      status: "failed",
      communicationId: id,
      to,
      detail: "A última mensagem da conversa é nossa. Espere o lead responder antes de enviar outra.",
    };
  }

  const { provider, reason } = resolveWhatsappProvider();
  const registro = `[imagem] ${media.fileName}\n\n${caption}`;

  if (!provider) {
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: registro, hook, errorDetail: reason });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: reason };
  }
  if (provider !== "whatsmiau" && provider !== "evolution") {
    const motivo = `Envio de imagem não suportado no provider ${provider}.`;
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: registro, hook, errorDetail: motivo });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: motivo };
  }

  try {
    const paced = await runPaced({
      leadId,
      purpose,
      message: caption,
      ignorarJanela: opts.ignorarJanela,
      task: () =>
        sendViaWhatsmiauMedia(to, {
          url: media.url,
          fileName: media.fileName,
          mimetype: media.mimetype || "image/png",
          caption,
        }),
    });

    if (paced.blocked) {
      const id = recordCommunication({
        leadId,
        channel: "whatsapp",
        status: "failed",
        toAddress: to,
        message: registro,
        hook,
        errorDetail: paced.blocked.reason || "Envio bloqueado pela humanização do WhatsApp.",
      });
      return {
        channel: "whatsapp",
        status: "failed",
        communicationId: id,
        to,
        detail: paced.blocked.reason || "Envio bloqueado pela humanização do WhatsApp.",
        blocked: true,
        nextAllowedAt: paced.blocked.nextAllowedAt,
      };
    }

    const outcome = (paced.value as SendOutcome) || { detail: "" };
    const id = recordCommunication({
      leadId,
      channel: "whatsapp",
      status: "sent",
      toAddress: to,
      message: registro,
      hook,
      externalId: outcome.externalId,
    });
    return { channel: "whatsapp", status: "sent", communicationId: id, to, detail: outcome.detail };
  } catch (error: any) {
    const motivo = error?.message || String(error);
    const id = recordCommunication({ leadId, channel: "whatsapp", status: "failed", toAddress: to, message: registro, hook, errorDetail: motivo });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: motivo };
  }
}

/** Gancho comercial padrão do lead — usado nas métricas por defeito. */
export function defaultHookForLead(lead: StoredLead): string {
  const status = effectiveWebsiteStatus(lead);
  if (status === "none") return "sem_site";
  if (status === "marketplace_only") return "marketplace";
  if (status === "social_only") return "social_only";
  if (lead.siteAudit) return primaryAuditHook(lead.siteAudit);
  return "generico";
}

export async function sendWhatsApp(
  lead: StoredLead,
  message: string,
  hook?: string,
  purpose: SendPurpose = "prospect"
): Promise<ContactResult> {
  const to = normalizeToE164(lead.phone || "");

  if (!to) {
    const id = recordCommunication({ leadId: lead.id, channel: "whatsapp", status: "failed", message, hook });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: "Lead sem telefone válido." };
  }

  // Barreira de nicho: só contata quem está em nicho com pool medido.
  const veredito = avaliarNicho({ name: lead.name, category: lead.category }, purpose);
  if (!veredito.liberado) {
    const id = recordCommunication({ leadId: lead.id, channel: "whatsapp", status: "failed", message, hook });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: veredito.motivo!, blocked: true };
  }

  return deliverWhatsApp(lead.id, to, message, hook ?? defaultHookForLead(lead), purpose);
}

/**
 * Envia WhatsApp para um número informado diretamente (sem exigir leadId
 * pré-existente). O `leadId` é usado apenas para vincular a comunicação ao
 * histórico — o registro do lead é criado pelo chamador.
 */
export async function sendWhatsAppToNumber(input: {
  leadId: string;
  phone: string;
  message: string;
  hook?: string;
  purpose?: SendPurpose;
}): Promise<ContactResult> {
  const to = normalizeToE164(input.phone);
  if (!to) {
    throw new Error("Telefone inválido: informe DDD + número (10 a 13 dígitos).");
  }

  // Mesma barreira do sendWhatsApp, mas aqui o lead vem pelo id.
  const leadDoVinculo = getLeadById(input.leadId);
  const veredito = avaliarNicho({ name: leadDoVinculo?.name, category: leadDoVinculo?.category }, input.purpose);
  if (!veredito.liberado) {
    const id = recordCommunication({ leadId: input.leadId, channel: "whatsapp", status: "failed", message: input.message, hook: input.hook });
    return { channel: "whatsapp", status: "failed", communicationId: id, to, detail: veredito.motivo!, blocked: true };
  }

  return deliverWhatsApp(input.leadId, to, input.message, input.hook, input.purpose ?? "prospect");
}

export async function sendEmail(
  lead: StoredLead,
  subject: string,
  message: string,
  hook?: string
): Promise<ContactResult> {
  const to = lead.email || "";
  const host = process.env.SMTP_HOST;
  const from = process.env.SMTP_FROM;

  if (!to) {
    const id = recordCommunication({ leadId: lead.id, channel: "email", status: "failed", subject, message, hook });
    return { channel: "email", status: "failed", communicationId: id, to, detail: "Lead sem e-mail." };
  }

  if (host) {
    if (!from) {
      const id = recordCommunication({ leadId: lead.id, channel: "email", status: "failed", toAddress: to, subject, message, hook });
      return { channel: "email", status: "failed", communicationId: id, to, detail: "SMTP_FROM não configurado; nenhum e-mail foi enviado." };
    }
    try {
      const transporter = nodemailer.createTransport({
        host,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT || 587) === 465,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
      await transporter.sendMail({ from, to, subject, text: message });
      const id = recordCommunication({ leadId: lead.id, channel: "email", status: "sent", toAddress: to, subject, message, hook });
      return { channel: "email", status: "sent", communicationId: id, to, detail: `Enviado via ${host}` };
    } catch (e: any) {
      const id = recordCommunication({ leadId: lead.id, channel: "email", status: "failed", toAddress: to, subject, message, hook });
      return { channel: "email", status: "failed", communicationId: id, to, detail: e?.message || "Falha no envio" };
    }
  }

  const id = recordCommunication({ leadId: lead.id, channel: "email", status: "failed", toAddress: to, subject, message, hook });
  return { channel: "email", status: "failed", communicationId: id, to, detail: "SMTP_HOST não configurado; nenhum e-mail foi enviado." };
}

export interface ContactOptions {
  channel?: ContactChannel;
  message?: string;
  subject?: string;
  /** Gancho comercial usado (código do defeito) — alimenta as métricas. */
  hook?: string;
  /** Ignora a janela de recontato (usado pela cadência D0/D3/D7). */
  ignoreCooldown?: boolean;
  /**
   * Tipo de envio para a humanização: "reply" (conversa aberta, janela larga)
   * ou "prospect" (primeiro contato/cadência, janela seg–sex 8–18).
   * Default: "prospect" (o mais restritivo).
   */
  purpose?: SendPurpose;
  /**
   * Envia mesmo com a última mensagem da conversa sendo nossa.
   *
   * Existe para ação manual do dono (reforço, correção). O fluxo automático
   * NUNCA usa: duas mensagens nossas seguidas quebram a conversa e parecem robô.
   */
  force?: boolean;
}

/**
 * High-level: contacts a lead using the best available channel.
 * - If channel is not specified, prefers WhatsApp (phone) when available, else email.
 * - Uses the AI-generated pitch when no explicit message is provided.
 */
export async function contactLead(
  lead: StoredLead,
  opts: ContactOptions = {}
): Promise<ContactResult> {
  const analysis = lead.analysis || {};
  const message = opts.message?.trim();
  const waPitch = message || analysis.customPitchWhatsApp;
  const emailPitch = message || analysis.customPitchEmail;
  const channel = opts.channel || (lead.phone ? "whatsapp" : "email");
  const selectedMessage = channel === "email" ? emailPitch : waPitch;

  if (!selectedMessage || typeof selectedMessage !== "string" || !selectedMessage.trim()) {
    throw new Error(
      `Não foi possível contatar ${lead.name}: informe uma mensagem ou persista um pitch gerado pela IA antes de enviar.`
    );
  }

  if (channel === "email") {
    const subject = opts.subject || `Proposta de Landing Page para ${lead.name}`;
    return sendEmail(lead, subject, selectedMessage, opts.hook || defaultHookForLead(lead));
  }

  return sendWhatsApp(lead, selectedMessage, opts.hook || defaultHookForLead(lead), opts.purpose);
}
