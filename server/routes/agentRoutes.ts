/**
 * Rotas do agente comercial de IA.
 *
 * - `GET  /api/agent/status`  — está ligado? o que ele vai dizer para cada lead?
 * - `GET  /api/agent/policy`  — pacotes, preço, prazo (fonte da verdade)
 * - `PUT  /api/agent/policy`  — ajusta preço/prazo/regras sem reiniciar
 * - `GET  /api/leads/:id/briefing` — dossiê que o agente recebe (auditável)
 * - `POST /api/agent/draft`   — mostra o que o agente escreveria, SEM enviar
 * - `PUT  /api/agent/settings` — liga/desliga o agente
 */

import { Express, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getLeadById, getProjects, getSetting, setSetting, upsertLead } from "../store/db";
import { getDb } from "../store/schema";
import { buildLeadBriefing } from "../services/briefingService";
import { contextoDaConversa } from "../services/conversationContextService";
import { freioLigado } from "../services/outboundGuard";
import { cartaoDePacotes, cartaoDeSecoes } from "../services/offerCard";
import { cartaoDeCobranca, chavePixPara, planoDePagamento } from "../services/paymentPlan";
import {
  documentoDoContrato,
  renderizarTexto,
  resumoDoContrato,
  secoesDoContrato,
} from "../services/contractService";
import { renderizarHtml } from "../services/contractHtml";
import { rotulosDeSecoes } from "../services/secoesRotulos";
import { verificarAssinatura } from "../services/contractSignature";
import { assinafyConfigurado, criarSignatario, pedirAssinatura, subirDocumento } from "../services/assinafyService";
import { gerarPdfDoContrato } from "../services/contractPdf";
import { hashDoContrato, registrarEnvioDoContrato } from "../services/contractDeliveryService";
import { cobrancaDaEntrada } from "../services/pixService";
import { entradaPaga, pagamentosDoLead, registrarPagamento, resumoDePagamento, saldoPago } from "../services/paymentService";
import { ehLeadDeSimulacao } from "../services/simulationService";
import {
  aceitesDoLead,
  deveOferecerAssinaturaExterna,
  fraseDeAceite,
  registrarAceite,
  tentativasDoAceite,
} from "../services/aceiteService";
import {
  deliveryLabel,
  formatBRL,
  formatPackagesShort,
  getCommercialPolicy,
  nomeDaContratada,
  saveCommercialPolicy,
} from "../services/commercialPolicy";
import {
  agentEnabled,
  composeApproachMessage,
  composeReplyMessage,
} from "../services/salesAgentService";
import { generateLeadPreview, generateLeadPreviewCached, previewExists, previewSlug, previewsDir, resolvePreviewUrl, resolvePublicBaseUrl } from "../services/previewService";
import { gerarPaginaUnica } from "../services/aiPreviewService";
import { bloqueioHttp } from "../services/nichoGate";
import { montarCatalogoDeNichos } from "../services/nichoCatalogoService";
import { pagesConfigured, publishPreviews } from "../services/pagesService";
import { buildPalettePreview, publishPaletteCard, sendPalettePreview } from "../services/paletteService";
import { generateProposalPdf, proposalFileName, publishProposal } from "../services/proposalService";
import { deliverWhatsAppMedia, sendWhatsApp } from "../services/contactService";
import { generateMonthlyReportPdf, monthlyNumbers, monthlyReportFileName } from "../services/monthlyReportService";
import { CATALOGO, bodyFonts, curatedPairs, suggestDisplays, suggestPairs, titleFonts } from "../services/fontCatalog";
import {
  describeWarmup,
  getWarmupState,
  saveWarmupSettings,
} from "../services/warmupService";

export function registerAgentRoutes(app: Express) {
  /** Catálogo de nichos medido (3 camadas) — alimenta a tela de nichos. */
  app.get("/api/nichos", (_req: Request, res: Response) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      return res.json({ success: true, catalogo: montarCatalogoDeNichos() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return res.status(500).json({ success: false, error: msg });
    }
  });

  app.get("/api/agent/status", (_req: Request, res: Response) => {
    const policy = getCommercialPolicy();
    const cheapest = policy.packages[0];
    let autoProspect = false;
    try {
      const raw = getSetting("autopilot_settings");
      autoProspect = raw ? Boolean(JSON.parse(raw)?.autoProspect) : false;
    } catch {
      autoProspect = false;
    }
    return res.json({
      success: true,
      enabled: agentEnabled(),
      autoProspect,
      /** Quem responde o WhatsApp: o bot Clara ou o app (nunca os dois). */
      ownership: {
        whatsapp: agentEnabled() ? "app" : "bot:clara",
        fallbackEnabled: getSetting("automation_agent_fallback") !== "false",
        fallbackMinutes: Number(getSetting("automation_agent_fallback_minutes")) || 6,
      },
      policy: {
        packages: formatPackagesShort(policy),
        fromPrice: formatBRL(cheapest.price),
        delivery: deliveryLabel(policy),
        previewFree: policy.previewFree,
        discountAllowed: policy.discountAllowed,
      },
    });
  });

  app.get("/api/agent/policy", (_req: Request, res: Response) => {
    return res.json({ success: true, policy: getCommercialPolicy() });
  });

  /**
   * Cartão de oferta pronto para colar no WhatsApp: pacotes em lista comparável.
   *
   * Existe porque listar pacote em prosa é ilegível no celular. O agente pede o texto
   * pronto em vez de reescrever, e o formato fica igual em toda conversa.
   */
  app.get("/api/agent/oferta", (req: Request, res: Response) => {
    const policy = getCommercialPolicy();
    const nicho = typeof req.query.nicho === "string" ? req.query.nicho : undefined;
    const secoes = String(req.query.secoes || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const extras = String(req.query.extras || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const fechamento = typeof req.query.fechamento === "string" ? req.query.fechamento : undefined;
    return res.json({
      success: true,
      pacotes: cartaoDePacotes(policy, { secoes, extras, fechamento }),
      secoes: secoes.length ? cartaoDeSecoes({ nicho, essenciais: secoes, diferenciais: extras, fechamento }) : null,
    });
  });

  /**
   * Contrato de uma página, pronto para copiar e mandar no WhatsApp.
   *
   * Texto, não PDF: o dono lê no celular em dois minutos e responde "aceito". O PDF
   * entra só se ele pedir para assinar.
   */
  /**
   * Opções para montar o contrato no painel: pacotes e, por nicho, as seções que a
   * análise de páginas reais indica como base e como diferencial.
   */
  app.get("/api/agent/contrato/opcoes", (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const nicho = typeof req.query.nicho === "string" ? req.query.nicho : "";
      let nichos: Array<{ id: string; titulo: string }> = [];
      let secoesBase: string[] = [];
      let secoesDiferencial: string[] = [];
      try {
        const catalogo = montarCatalogoDeNichos();
        nichos = (catalogo.nichos || []).map((n) => ({ id: n.id, titulo: n.titulo }));
        const alvo = (catalogo.nichos || []).find((n) => n.id === nicho);
        if (alvo) {
          // slug vira texto de contrato: "telefone_clicavel" não vai para o Anexo I
          secoesBase = rotulosDeSecoes(alvo.estrutura?.base || []);
          secoesDiferencial = rotulosDeSecoes(alvo.estrutura?.diferenciador || []);
        }
      } catch {
        /* catálogo indisponível: o painel ainda consegue gerar com seções livres */
      }
      return res.json({
        success: true,
        pacotes: policy.packages.map((p) => ({
          id: p.id,
          nome: p.name,
          preco: p.price,
          secoes: p.sections,
          revisoes: p.revisions,
        })),
        nichos,
        secoesBase,
        secoesDiferencial,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao ler as opções." });
    }
  });

  /** Helper: monta os dados do contrato a partir do corpo/query. */
  const dadosDoContrato = (entrada: any) => {
    const policy = getCommercialPolicy();
    const id = String(entrada?.pacote || "").toLowerCase();
    const pacote = policy.packages.find((p) => p.id === id || p.name.toLowerCase() === id);
    if (!pacote) return { erro: "Informe pacote=essencial ou pacote=profissional." as const };
    const leadId = entrada?.leadId ? String(entrada.leadId) : undefined;
    const lead = leadId ? getLeadById(leadId) : undefined;
    // Separador é `|`, `;` ou quebra de linha — NUNCA vírgula: nome de seção tem
    // vírgula ("equipe, com quem atende") e o split fatiaria o texto no meio.
    const secoes = Array.isArray(entrada?.secoes)
      ? entrada.secoes.map((s: unknown) => String(s)).filter(Boolean)
      : String(entrada?.secoes || "")
          .split(/[|;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
    return {
      policy,
      pacote,
      leadId,
      dados: {
        contratante: String(entrada?.contratante ?? lead?.name ?? ""),
        contratanteDoc: String(entrada?.contratanteDoc ?? ""),
        contratanteEndereco: String(entrada?.contratanteEndereco ?? ""),
        contratanteTelefone: String(entrada?.contratanteTelefone ?? lead?.phone ?? ""),
        contratanteEmail: String(entrada?.contratanteEmail ?? ""),
        representante: String(entrada?.representante ?? ""),
        contratada: String(entrada?.contratada ?? nomeDaContratada(policy)),
        // CPF (PF) ou CNPJ (PJ), do cadastro da empresa. Sem isso o contrato ia com "—".
        contratadaCnpj: String(entrada?.contratadaCnpj ?? policy.empresa?.documento ?? ""),
        contratadaEndereco: String(entrada?.contratadaEndereco ?? policy.empresa?.endereco ?? ""),
        contratadaEmail: String(entrada?.contratadaEmail ?? policy.empresa?.email ?? ""),
        contratadaResponsavel: String(
          entrada?.contratadaResponsavel ?? (policy.empresa?.tipo === "pf" ? policy.empresa?.nome || "" : policy.empresa?.nome || ""),
        ),
        nicho: String(entrada?.nicho ?? lead?.category ?? ""),
        secoes,
        pacote,
        policy,
        leadId,
        data: new Date(),
      },
    };
  };

  /**
   * Contrato em texto (para a Clara colar na conversa) ou em HTML (para o painel
   * imprimir). Aceita GET com query e POST com corpo.
   */
  const responderContrato = (entrada: any, res: Response) => {
    try {
      const montado = dadosDoContrato(entrada);
      if ("erro" in montado) return res.status(400).json({ success: false, error: montado.erro });
      const { dados, policy, pacote, leadId } = montado;
      const blocos = documentoDoContrato(dados);
      const texto = renderizarTexto(blocos);
      return res.json({
        success: true,
        // O hash amarra o aceite ao texto exato: mande este valor em
        // POST /api/agent/contrato/enviado quando entregar o contrato ao cliente.
        hash: hashDoContrato(texto),
        contrato: texto,
        html: renderizarHtml(blocos, { marca: policy.companyName }),
        resumo: resumoDoContrato(policy, pacote, leadId),
        secoes: secoesDoContrato(dados),
        valores: {
          total: pacote.price,
          entrada: planoDePagamento(policy, pacote).parcelas[0].valor,
          saldo: planoDePagamento(policy, pacote).parcelas[1].valor,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao montar o contrato." });
    }
  };

  app.get("/api/agent/contrato", (req: Request, res: Response) => responderContrato(req.query, res));
  app.post("/api/agent/contrato", (req: Request, res: Response) => responderContrato(req.body, res));

  /**
   * Registra que o contrato FOI ENVIADO ao cliente.
   *
   * É o pré-requisito do aceite: pedir "aceito o contrato" sem ele ter recebido o texto é
   * adesão a termos desconhecidos. O hash vem de GET /api/agent/contrato.
   */
  app.post("/api/agent/contrato/enviado", (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const leadId = String(req.body?.leadId || "");
      if (!leadId) return res.status(400).json({ success: false, error: "Informe leadId." });
      const pacoteId = String(req.body?.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === pacoteId || p.name.toLowerCase() === pacoteId) || policy.packages[0];

      const r = registrarEnvioDoContrato({
        leadId,
        pacote: pacote.name,
        hash: String(req.body?.hash || ""),
        canal: req.body?.canal,
      });
      if (!r.ok) return res.status(400).json({ success: false, error: r.erro });
      return res.json({ success: true, entrega: r.entrega, proximoPasso: "Agora peça o aceite na frase fixa." });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao registrar o envio do contrato." });
    }
  });

  /**
   * Confere a assinatura digital de um PDF devolvido pelo cliente.
   *
   * Responde três coisas e é honesto sobre a quarta: existe assinatura? o arquivo foi
   * alterado depois? quantas assinaturas e de quem? A confiança do certificado (cadeia
   * ICP-Brasil, conta gov.br) NÃO se resolve aqui — o relatório manda validar no ITI.
   */
  app.post("/api/contracts/verificar", (req: Request, res: Response) => {
    try {
      const base64 = String(req.body?.pdfBase64 || "");
      if (!base64 || base64.length < 100) {
        return res.status(400).json({ success: false, error: "Envie o PDF assinado em pdfBase64." });
      }
      const limpo = base64.includes(",") ? base64.slice(base64.indexOf(",") + 1) : base64;
      const pdf = Buffer.from(limpo, "base64");
      if (pdf.subarray(0, 5).toString() !== "%PDF-") {
        return res.status(400).json({ success: false, error: "O arquivo enviado não é um PDF." });
      }
      const veredito = verificarAssinatura(pdf, req.body?.hashOriginal ? String(req.body.hashOriginal) : null);
      return res.json({ success: true, veredito });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao verificar a assinatura." });
    }
  });

  /**
   * Manda o contrato em PDF — documento, nunca texto corrido no chat.
   *
   * Contrato em texto no WhatsApp é 8 mil caracteres numa tela de celular: o cliente não
   * lê, não consegue guardar e não consegue assinar. Como anexo ele lê, arquiva e devolve.
   * O hash do texto canônico é registrado junto, então o aceite seguinte continua amarrado
   * ao contrato que ele recebeu.
   */
  app.post("/api/agent/contrato/enviar", async (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const leadId = String(req.body?.leadId || "");
      if (!leadId) return res.status(400).json({ success: false, error: "Informe leadId." });
      const lead = getLeadById(leadId);
      if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });

      const montado = dadosDoContrato({ ...req.body, leadId });
      if ("erro" in montado) return res.status(400).json({ success: false, error: montado.erro });
      const { dados, pacote } = montado;

      /**
       * Idempotência: o mesmo contrato não sai duas vezes.
       *
       * Sem isso, um retry (ou o monitor acordando a cada minuto) reenviava o contrato em
       * loop — 13 PDFs em 45 minutos num teste. Cliente que recebe o mesmo contrato cinco
       * vezes conclui que o sistema está quebrado, e razão ele tem.
       *
       * Reenvio legítimo (contrato corrigido, cliente pediu de novo) usa `reenviar: true`.
       */
      if (req.body?.reenviar !== true) {
        const jaEntregue = (getDb()
          .prepare(
            `SELECT created_at FROM communications
              WHERE lead_id = ? AND hook = 'contrato_pdf' AND status = 'sent'
              ORDER BY created_at DESC, rowid DESC LIMIT 1`,
          )
          .get(leadId) as any) || null;
        if (jaEntregue) {
          return res.status(409).json({
            success: false,
            jaEnviado: true,
            enviadoEm: jaEntregue.created_at,
            error: "Este contrato já foi enviado. Use reenviar:true se for para mandar de novo.",
          });
        }
      }

      // Mesma trava da cobrança: contrato de pacote diferente do aceito não sai.
      const aceite = aceitesDoLead(leadId)[0];
      if (aceite) {
        const aceito =
          String(aceite.pacote || "").toLowerCase() === pacote.id ||
          String(aceite.pacote || "").toLowerCase() === pacote.name.toLowerCase();
        if (!aceito) {
          return res.status(409).json({
            success: false,
            error: `Este lead aceitou o pacote ${aceite.pacote}. O contrato tem de ser desse pacote.`,
          });
        }
      }

      const blocos = documentoDoContrato(dados);
      const texto = renderizarTexto(blocos);
      const hash = hashDoContrato(texto);
      // `subtitulo: ""` tira o "revise antes de enviar" — o cliente vai ler, não o Paulo.
      const pdf = await gerarPdfDoContrato(dados, { marca: policy.companyName, subtitulo: "" });

      const dir = previewsDir();
      fs.mkdirSync(dir, { recursive: true });
      const slug = previewSlug(lead);
      // Nome com hash do conteúdo: o Cloudflare cacheia por URL e o contrato muda (seções,
      // valor, data). Reusar o mesmo nome fazia o cliente baixar a versão antiga.
      const assinatura = crypto.createHash("sha1").update(pdf).digest("hex").slice(0, 8);
      const nome = `contrato-${slug}-${assinatura}.pdf`;
      const arquivo = path.join(dir, nome);
      fs.writeFileSync(arquivo, pdf);

      try {
        const prefixo = `contrato-${slug}`;
        for (const antigo of fs.readdirSync(dir)) {
          if (antigo.startsWith(prefixo) && antigo.endsWith(".pdf") && antigo !== nome) {
            fs.unlinkSync(path.join(dir, antigo));
          }
        }
      } catch {
        /* best-effort */
      }

      let pdfUrl: string | null = null;
      if (pagesConfigured()) {
        try {
          await publishPreviews(dir);
        } catch {
          /* publicar é melhor-esforço */
        }
      }
      const { baseUrl, source } = resolvePublicBaseUrl();
      if (baseUrl) pdfUrl = source === "pages" ? `${baseUrl}/${nome}` : `${baseUrl}/previews/${nome}`;

      if (!pdfUrl) {
        return res.status(422).json({
          success: false,
          error: "PDF gerado, mas não há URL pública para o WhatsApp buscar o arquivo.",
          arquivoLocal: arquivo,
          bytes: pdf.length,
        });
      }

      const caption = [
        `Segue o contrato do pacote *${pacote.name}* em PDF.`,
        "Leia com calma e, se estiver de acordo, me responde aqui com a frase de aceite que eu te mando.",
      ].join("\n");

      /**
       * Modo teste do dono: só em lead de simulação (o número do próprio Paulo) e só com
       * `teste: true`. Serve para ele ver o PDF chegando fora do horário, sem abrir uma
       * exceção que valha para cliente.
       */
      const modoTeste = req.body?.teste === true && ehLeadDeSimulacao(leadId);

      const envio = await deliverWhatsAppMedia(
        leadId,
        lead.phone || "",
        caption,
        { url: pdfUrl, fileName: nome, mimetype: "application/pdf" },
        "contrato_pdf",
        "reply",
        modoTeste ? { semEsperarResposta: true, ignorarJanela: true } : {},
      );

      if (envio.status !== "sent") {
        return res.json({ success: false, envio, pdfUrl, bytes: pdf.length, hash, arquivoLocal: arquivo, modoTeste });
      }

      registrarEnvioDoContrato({ leadId, pacote: pacote.name, hash, canal: "pdf" });

      return res.json({
        success: true,
        envio,
        pdfUrl,
        bytes: pdf.length,
        hash,
        legenda: caption,
        proximoPasso: "Agora peça o aceite na frase fixa (o contrato entregue já está registrado).",
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao enviar o contrato." });
    }
  });

  /**
   * Pagamento recebido — é o que libera a produção.
   *
   * `POST /api/agent/pagamento {leadId, pacote, tipo, valor, referencia}` registra o
   * comprovante que o Paulo viu. `GET /api/agent/pagamento/:leadId` devolve o que entrou e
   * o que falta.
   */
  app.post("/api/agent/pagamento", (req: Request, res: Response) => {
    try {
      const r = registrarPagamento({
        leadId: String(req.body?.leadId || ""),
        pacote: req.body?.pacote ? String(req.body.pacote) : undefined,
        tipo: req.body?.tipo === "saldo" ? "saldo" : "entrada",
        valor: req.body?.valor ? Number(req.body.valor) : undefined,
        referencia: req.body?.referencia ? String(req.body.referencia) : undefined,
      });
      if (!r.ok) return res.status(400).json({ success: false, error: r.erro });
      return res.json({
        success: true,
        pagamento: r.pagamento,
        resumo: resumoDePagamento(r.pagamento!.leadId),
        proximoPasso:
          r.pagamento!.tipo === "entrada"
            ? "Entrada confirmada: a produção está liberada. Combine seções, fotos e prazo."
            : "Saldo confirmado: pode publicar no domínio do cliente.",
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao registrar o pagamento." });
    }
  });

  app.get("/api/agent/pagamento/:leadId", (req: Request, res: Response) => {
    try {
      const leadId = String(req.params.leadId);
      return res.json({
        success: true,
        pagamentos: pagamentosDoLead(leadId),
        resumo: resumoDePagamento(leadId),
        entradaPaga: entradaPaga(leadId),
        saldoPago: saldoPago(leadId),
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao consultar pagamentos." });
    }
  });

  /** PNG do QR da entrada — para o painel mostrar antes de mandar. */
  app.get("/api/pix/qr.png", async (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const id = String(req.query.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === id || p.name.toLowerCase() === id);
      if (!pacote) return res.status(400).json({ success: false, error: "Informe pacote." });
      const cobranca = await cobrancaDaEntrada(policy, pacote);
      if (!cobranca.qrArquivo) return res.status(422).json({ success: false, error: cobranca.aviso || "Sem chave Pix." });
      res.setHeader("Cache-Control", "no-store");
      return res.sendFile(cobranca.qrArquivo);
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao gerar o QR." });
    }
  });

  /**
   * Manda a cobrança da entrada como UMA mensagem: imagem do QR com o cartão escrito
   * na legenda + o código copia e cola.
   *
   * É de propósito uma mensagem só: duas seguidas (cartão, depois QR) quebram a regra da
   * casa e o cliente responde "recebi dois, qual é o certo?".
   */
  app.post("/api/agent/cobranca/enviar", async (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const leadId = String(req.body?.leadId || "");
      if (!leadId) return res.status(400).json({ success: false, error: "Informe leadId." });
      const lead = getLeadById(leadId);
      if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });

      const id = String(req.body?.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === id || p.name.toLowerCase() === id);
      if (!pacote) return res.status(400).json({ success: false, error: "Informe pacote." });

      /**
       * O pacote da cobrança tem de ser o pacote ACEITO.
       *
       * Sem isso, um chamador (ou a própria Clara) pede "essencial" para um cliente que
       * assinou "profissional" e cobra R$ 899 de um contrato de R$ 1.199 — o cliente paga
       * o valor errado com a assinatura dele no documento do outro.
       */
      const aceite = aceitesDoLead(leadId)[0];
      if (aceite) {
        const aceito = policy.packages.find(
          (p) => p.id === String(aceite.pacote || "").toLowerCase() || p.name.toLowerCase() === String(aceite.pacote || "").toLowerCase(),
        );
        if (aceito && aceito.id !== pacote.id) {
          return res.status(409).json({
            success: false,
            error: `Este lead aceitou o pacote ${aceito.name} (${aceito.price}). A cobrança tem de ser desse pacote.`,
            pacoteAceito: { id: aceito.id, nome: aceito.name, preco: aceito.price },
            pedido: { id: pacote.id, nome: pacote.name, preco: pacote.price },
          });
        }
      }

      const cobranca = await cobrancaDaEntrada(policy, pacote, { leadId });
      if (!cobranca.brcode) {
        return res.status(422).json({
          success: false,
          error: cobranca.aviso || "Sem chave Pix cadastrada.",
          comoResolver: "Cadastre a chave em Agentes → Empresa e tente de novo.",
        });
      }
      if (!cobranca.qrUrl) {
        return res.status(422).json({
          success: false,
          error: "O QR foi gerado, mas não há URL pública para o WhatsApp buscar a imagem.",
          comoResolver: "Publique as prévias (Cloudflare Pages) ou use o código copia e cola em texto.",
          brcode: cobranca.brcode,
        });
      }

      const cartao = cartaoDeCobranca(policy, pacote, { leadId });
      // Parte 1: o cartão + o QR. A legenda diz que o código vem logo abaixo — quem está no
      // celular não consegue escanear a própria tela e precisa saber que há outra saída.
      const caption = [cartao, "", "Se preferir colar no seu banco, o código vem na mensagem seguinte."].join("\n");

      const envioImagem = await deliverWhatsAppMedia(
        leadId,
        lead.phone || "",
        caption,
        { url: cobranca.qrUrl, fileName: `pix-entrada-${pacote.id}.png`, mimetype: "image/png" },
        "cobranca_pix",
        "reply",
      );

      if (envioImagem.status === "failed") {
        return res.json({ success: false, envio: envioImagem, cobranca, legenda: caption });
      }

      // Parte 2: o código SOZINHO, em mensagem própria.
      //
      // Legenda de imagem não se copia: no WhatsApp, apertar e segurar a foto abre
      // "responder/encaminhar/apagar", não "copiar texto". O cliente que quer colar no banco
      // ficaria sem saída. Por isso aqui se abre a única exceção deliberada à regra de não
      // mandar duas mensagens seguidas: é uma cobrança, não uma conversa.
      const enviarCodigo = req.body?.semCodigo === true ? false : true;
      let envioCodigo: any = null;
      if (enviarCodigo) {
        await new Promise((r) => setTimeout(r, 2500));
        envioCodigo = await sendWhatsApp(lead, cobranca.brcode, "cobranca_pix_codigo", "reply");
      }

      return res.json({
        success: envioCodigo ? envioCodigo.status === "sent" : true,
        imagem: envioImagem,
        codigo: envioCodigo,
        cobranca,
        legenda: caption,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao enviar a cobrança." });
    }
  });

  /**
   * Manda o contrato para assinatura no Assinafy e devolve o que foi criado.
   *
   * Sem PDF no corpo, o próprio servidor gera (blocos → HTML → Chrome headless).
   * Sem a API key configurada, responde 409 dizendo exatamente o que falta — não
   * finge que enviou.
   */
  app.post("/api/contracts/assinafy", async (req: Request, res: Response) => {
    try {
      if (!assinafyConfigurado()) {
        return res.status(409).json({
          success: false,
          error: "Assinafy não configurado.",
          falta: [
            "Criar conta no Assinafy (plano grátis: 10 documentos/mês)",
            "Gerar a API key em Configurações → API",
            "Salvar assinafy_api_key e assinafy_account_id nas configurações do LeadRadar",
          ],
          alternativa: "Enquanto isso, o aceite por WhatsApp e o assinador do gov.br (assinador.iti.br) cobrem o caso.",
        });
      }

      const leadId = String(req.body?.leadId || "");
      if (!leadId) return res.status(400).json({ success: false, error: "Informe leadId." });
      const lead = getLeadById(leadId);
      if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });

      // Constatado na API: o assignment recusa signatário sem e-mail no método Email
      // ("O e-mail é obrigatório para signatários quando usando o método de verificação
      // de e-mail"), e WhatsApp exige crédito de plano pago. Sem e-mail, não há como.
      const email = String(req.body?.email || (lead as any).email || "").trim();
      if (!email) {
        return res.status(422).json({
          success: false,
          error: "O Assinafy verifica a identidade por e-mail; preciso do e-mail do cliente.",
          falta: "email do cliente (campo email no corpo ou no cadastro do lead)",
          alternativa: "Sem e-mail, use o aceite por WhatsApp ou o assinador do gov.br (assinador.iti.br).",
        });
      }

      const montado = dadosDoContrato({ ...req.body, leadId, contratanteEmail: email });
      if ("erro" in montado) return res.status(400).json({ success: false, error: montado.erro });

      let pdf: Buffer;
      if (req.body?.pdfBase64) {
        pdf = Buffer.from(String(req.body.pdfBase64), "base64");
        if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
          return res.status(400).json({ success: false, error: "pdfBase64 não é um PDF." });
        }
      } else {
        pdf = await gerarPdfDoContrato(montado.dados, { marca: montado.policy.companyName });
      }

      const nomeArquivo = `contrato-${leadId}.pdf`;
      const documentId = await subirDocumento(pdf, nomeArquivo);
      const signerId = await criarSignatario({
        nome: lead.name,
        email,
        whatsapp: lead.phone,
        cpf: req.body?.cpf ? String(req.body.cpf) : undefined,
      });
      const assignment = await pedirAssinatura(documentId, signerId);

      return res.json({
        success: true,
        documentId,
        signerId,
        assignment,
        pdfBytes: pdf.length,
        aviso: "O cliente recebe o e-mail com o código de verificação; o link também pode ser mandado no WhatsApp.",
      });
    } catch (error: any) {
      return res.status(502).json({ success: false, error: error?.message || "Falha ao criar a assinatura no Assinafy." });
    }
  });

  /**
   * Registra o aceite do contrato por WhatsApp (assinatura eletrônica simples).
   *
   * Só grava quando a frase confere: aceitação explícita + contrato + empresa + pacote
   * + valor. "Ok" não passa, e a resposta diz o que faltou para a Clara pedir de novo.
   */
  app.post("/api/agent/aceite", (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const leadId = String(req.body?.leadId || "");
      if (!leadId) return res.status(400).json({ success: false, error: "Informe leadId." });
      const pacoteId = String(req.body?.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === pacoteId || p.name.toLowerCase() === pacoteId);
      if (!pacote) return res.status(400).json({ success: false, error: "Informe pacote=essencial ou profissional." });
      const mensagem = String(req.body?.mensagem || "").trim();
      if (!mensagem) return res.status(400).json({ success: false, error: "Informe a mensagem (ou a transcrição do áudio)." });

      const r = registrarAceite({
        leadId,
        policy,
        pacote,
        mensagem,
        telefone: req.body?.telefone ? String(req.body.telefone) : undefined,
        canal: req.body?.canal === "audio" ? "audio" : "texto",
        hashContrato: req.body?.hashContrato ? String(req.body.hashContrato) : undefined,
      });

      if (!r.registrado) {
        return res.status(422).json({
          success: false,
          registrado: false,
          motivo: r.motivo,
          erro: r.erro,
          comoResolver: r.comoResolver,
          faltando: r.faltando,
          erros: r.erros,
          oferecerAssinaturaExterna: r.oferecerAssinaturaExterna,
          frase: fraseDeAceite(policy, pacote).frase,
          error: "O aceite não confere com a frase combinada.",
        });
      }
      return res.json({ success: true, registrado: true, registro: r.registro, comprovante: r.comprovante });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao registrar o aceite." });
    }
  });

  /** Frase que a Clara deve pedir, e o histórico de aceites do lead. */
  app.get("/api/agent/aceite/:leadId", (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const leadId = String(req.params.leadId || "");
      const pacoteId = String(req.query.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === pacoteId || p.name.toLowerCase() === pacoteId) || policy.packages[0];
      const t = tentativasDoAceite(leadId);
      return res.json({
        success: true,
        frase: fraseDeAceite(policy, pacote).frase,
        pacotes: policy.packages.map((p) => ({ id: p.id, nome: p.name, frase: fraseDeAceite(policy, p).frase })),
        aceites: aceitesDoLead(leadId),
        erros: t.erros,
        oferecerAssinaturaExterna: deveOferecerAssinaturaExterna(leadId),
        assinaturaExterna: {
          // Enquanto não houver conta no Assinafy, o caminho é o assinador do gov.br:
          // gratuito para o cliente e válido como assinatura avançada.
          url: String(req.query.assinatura || "https://assinador.iti.br"),
          texto: "Se você preferir, pode assinar o contrato por aqui.",
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao ler os aceites." });
    }
  });

  /**
   * Cartão de cobrança do pacote aceito, com as duas parcelas e a chave Pix.
   *
   * A Clara não inventa cobrança: ela pega este texto. A chave só sai em lead de
   * simulação (chave fictícia) ou quando existe chave real cadastrada; sem isso,
   * o cartão manda o cliente aguardar o Paulo em vez de arriscar um Pix errado.
   */
  app.get("/api/agent/cobranca", async (req: Request, res: Response) => {
    try {
      const policy = getCommercialPolicy();
      const id = String(req.query.pacote || "").toLowerCase();
      const pacote = policy.packages.find((p) => p.id === id || p.name.toLowerCase() === id);
      if (!pacote) {
        return res.status(400).json({
          success: false,
          error: "Informe pacote=essencial ou pacote=profissional.",
          pacotes: policy.packages.map((p) => p.id),
        });
      }
      const leadId = typeof req.query.leadId === "string" ? req.query.leadId : undefined;
      const fechamento = typeof req.query.fechamento === "string" ? req.query.fechamento : undefined;
      const plano = planoDePagamento(policy, pacote);
      const pix = chavePixPara(policy, leadId);
      return res.json({
        success: true,
        pacote: { id: pacote.id, nome: pacote.name, preco: pacote.price },
        parcelas: plano.parcelas,
        pix: {
          chave: pix.chave,
          teste: pix.teste,
          titular: policy.pixHolder,
          // Sem chave cadastrada a cobrança não acontece: melhor a Clara saber que falta
          // do que inventar uma chave. A chave de teste só aparece em lead de simulação.
          aviso: pix.chave
            ? undefined
            : "Chave Pix ainda não cadastrada (pixKey vazia na política): o Paulo precisa enviar a chave ao cliente.",
        },
        cartao: cartaoDeCobranca(policy, pacote, { leadId, fechamento }),
        // BR Code + QR da ENTRADA: o cliente escolhe ler o quadradinho ou colar o texto.
        // Sem chave cadastrada, volta o aviso e nada de cobrança inventada.
        cobranca: await cobrancaDaEntrada(policy, pacote, { leadId }),
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao montar a cobrança." });
    }
  });

  /**
   * Memória da conversa para o agente.
   *
   * O agente era acordado só com a última mensagem e reconstruía o resto no escuro:
   * mandou o link, ouviu "achei legal" e mandou o link outra vez. Aqui ele recebe
   * o histórico e os fatos (página entregue? quando? qual link? elogiou?).
   */
  app.get("/api/agent/contexto/:leadId", (req: Request, res: Response) => {
    const leadId = String(req.params.leadId || "");
    if (!getLeadById(leadId)) return res.status(404).json({ success: false, error: "lead não encontrado" });
    const limite = Math.min(40, Math.max(2, Number(req.query.limite) || 12));
    const contexto = contextoDaConversa(leadId, { limite });
    return res.json({ success: true, contexto });
  });
  app.put("/api/agent/policy", (req: Request, res: Response) => {
    const body = req.body || {};
    // Validação dura: preço é o único campo em que errar quebra a confiança
    // comercial (o bot cotaria errado para o cliente).
    if (body.packages !== undefined) {
      if (!Array.isArray(body.packages) || body.packages.length === 0) {
        return res.status(400).json({ success: false, error: "`packages` precisa ser uma lista com ao menos um pacote." });
      }
      for (const p of body.packages) {
        const price = Number(p?.price);
        if (!Number.isFinite(price) || price <= 0) {
          return res.status(400).json({ success: false, error: "Cada pacote precisa de `price` numérico maior que zero." });
        }
      }
    }
    if (body.deliveryDays !== undefined) {
      if (!Array.isArray(body.deliveryDays) || body.deliveryDays.length !== 2) {
        return res.status(400).json({ success: false, error: "`deliveryDays` deve ser [mínimo, máximo]." });
      }
      const [min, max] = body.deliveryDays.map((d: unknown) => Number(d));
      if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min) {
        return res.status(400).json({ success: false, error: "`deliveryDays` inválido (min > 0 e max ≥ min)." });
      }
    } else if (body.price !== undefined) {
      // Aceita atalho: mudar só o preço-base do pacote mais barato.
      const policy = getCommercialPolicy();
      const price = Math.round(Number(body.price));
      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ success: false, error: "`price` inválido." });
      }
      const packages = policy.packages.map((p, index) => (index === 0 ? { ...p, price } : p));
      const saved = saveCommercialPolicy({ packages });
      return res.json({ success: true, policy: saved });
    }

    const saved = saveCommercialPolicy(body);
    return res.json({ success: true, policy: saved });
  });

  app.get("/api/warmup", (_req: Request, res: Response) => {
    const state = getWarmupState();
    return res.json({ success: true, state, description: describeWarmup(state) });
  });

  app.put("/api/warmup", (req: Request, res: Response) => {
    const body = req.body || {};
    if (body.startCap !== undefined && (!Number.isFinite(Number(body.startCap)) || Number(body.startCap) < 1)) {
      return res.status(400).json({ success: false, error: "`startCap` deve ser um número >= 1." });
    }
    if (body.maxCap !== undefined && (!Number.isFinite(Number(body.maxCap)) || Number(body.maxCap) < 1)) {
      return res.status(400).json({ success: false, error: "`maxCap` deve ser um número >= 1." });
    }
    const settings = saveWarmupSettings(body);
    const state = getWarmupState();
    return res.json({ success: true, settings, state, description: describeWarmup(state) });
  });

  /**
   * Freio de mão dos envios: `{"on": true}` congela TODO envio de WhatsApp
   * (webhook, agente, MCP, cadência) sem desligar a IA. É o botão de pânico para o
   * caso de mensagem fixa saindo para várias pessoas.
   */
  app.put("/api/agent/freeze", (req: Request, res: Response) => {
    const on = req.body?.on;
    if (typeof on !== "boolean") return res.status(400).json({ success: false, error: "Informe `on` (true/false)." });
    setSetting("automation_outbound_freeze", on ? "true" : "false");
    return res.json({ success: true, frozen: on });
  });

  app.get("/api/agent/freeze", (_req: Request, res: Response) => {
    return res.json({ success: true, frozen: freioLigado() });
  });

  app.put("/api/agent/settings", (req: Request, res: Response) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      return res.status(400).json({ success: false, error: "Informe `enabled` (true/false)." });
    }
    setSetting("automation_agent_enabled", enabled ? "true" : "false");
    return res.json({ success: true, enabled: agentEnabled() });
  });

  app.get("/api/leads/:id/briefing", (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    const briefing = buildLeadBriefing(lead);
    return res.json({
      success: true,
      briefing: {
        leadId: briefing.leadId,
        displayName: briefing.displayName,
        objective: briefing.objective,
        objectiveText: briefing.objectiveText,
        facts: briefing.facts,
        losses: briefing.losses,
        forbidden: briefing.forbidden,
        missingInfo: briefing.missingInfo,
        attempts: briefing.attempts,
        pipeline: briefing.pipeline,
        history: briefing.history,
      },
      prompt: briefing.prompt,
    });
  });

  /**
   * Prévia da primeira tela — o que o agente promete quando o lead diz
   * "pode mandar". Determinística (cadastro + ficha), sem custo de IA.
   */
  /**
   * Tipografia: catálogo e sugestões de par.
   *
   * `?family=Playfair+Display` devolve as fontes de texto que combinam com ela;
   * `?body=Inter` faz o caminho inverso (quais títulos casam com esse texto).
   */
  app.get("/api/fonts", (req: Request, res: Response) => {
    try {
      const familia = typeof req.query.family === "string" ? req.query.family : "";
      const corpo = typeof req.query.body === "string" ? req.query.body : "";
      const limite = Math.min(10, Math.max(1, Number(req.query.limit) || 5));

      if (familia) {
        const sugestoes = suggestPairs(familia, limite);
        return res.json({
          success: Boolean(sugestoes.length),
          familia,
          sugestoes,
          aviso: sugestoes.length ? null : `Fonte "${familia}" não está no catálogo.`,
        });
      }

      if (corpo) {
        return res.json({ success: true, familia: corpo, sugestoes: suggestDisplays(corpo, limite) });
      }

      return res.json({
        success: true,
        total: CATALOGO.length,
        fontes: CATALOGO,
        // separado por papel para o seletor não oferecer fonte só de texto como título
        titulos: titleFonts(),
        textos: bodyFonts(),
        // pares prontos: quem não quer pensar em tipografia escolhe um destes
        pares: curatedPairs(),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao consultar fontes." });
    }
  });

  /**
   * Paleta antes da prévia.
   *
   * O lead aprova a direção de cor enquanto a página é montada. Evita gastar a
   * cartada da prévia num rumo que ele não queria.
   */
  app.get("/api/leads/:id/palette", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    try {
      const montada = buildPalettePreview(lead.id);
      // ?imagem=1 desenha e publica o cartão sem enviar (revisão e teste).
      const querImagem = String(req.query.imagem || "") === "1";
      const cartao = querImagem && montada.colors.length ? await publishPaletteCard(lead) : null;
      return res.json({
        success: Boolean(montada.colors.length),
        paleta: montada.colors,
        texto: montada.text,
        imagem: cartao?.publicUrl || null,
        arquivo: cartao?.fileName || null,
        aviso: montada.detail || null,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao montar a paleta." });
    }
  });

  app.post("/api/leads/:id/palette", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    try {
      const corpo = req.body || {};
      const resultado = await sendPalettePreview(lead.id, {
        forcar: Boolean(corpo.forcar),
        formato: corpo.formato === "imagem" ? "imagem" : "texto",
      });
      return res.json({
        success: resultado.sent,
        paleta: resultado.colors,
        texto: resultado.text,
        imagem: resultado.imageUrl || null,
        comunicacao: resultado.communicationId || null,
        aviso: resultado.sent ? null : resultado.detail || "Nada enviado.",
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao enviar a paleta." });
    }
  });

  /**
   * Proposta em PDF — o documento que o cliente encaminha para quem decide.
   * `?download=1` força o download; sem isso abre no navegador.
   */
  app.get("/api/leads/:id/proposal.pdf", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    try {
      const preview = resolvePreviewUrl(previewSlug(lead));
      const pdf = await generateProposalPdf(lead, {
        packageId: typeof req.query.pacote === "string" ? req.query.pacote : undefined,
        previewUrl: req.query.previa === "0" ? null : preview,
      });
      const nome = proposalFileName(lead);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `${String(req.query.download || "") === "1" ? "attachment" : "inline"}; filename="${nome}"`
      );
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.send(pdf);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao gerar a proposta." });
    }
  });

  /**
   * Fila de relatórios do mês: quem já tem site no ar e merece relatório.
   *
   * Sem isso o relatório morre na teoria: ninguém lembra de gerar cliente por
   * cliente. O cron mensal lê esta lista e manda o resumo para o Paulo, que
   * encaminha (envio automático ao cliente ainda exige revisão humana).
   */
  app.get("/api/reports/monthly", (req: Request, res: Response) => {
    try {
      const mes = typeof req.query.mes === "string" && /^\d{4}-\d{2}$/.test(req.query.mes) ? req.query.mes : null;
      const referencia = mes ? new Date(`${mes}-01T12:00:00`) : new Date();
      const projetos = getProjects().filter((pr) => !pr.archived && (pr.stage === "deploy" || Boolean(pr.deployUrl)));
      const clientes = projetos
        .map((pr) => {
          const lead = pr.leadId ? getLeadById(pr.leadId) : undefined;
          if (!lead) return null;
          const numeros = monthlyNumbers(lead, referencia);
          return {
            leadId: lead.id,
            nome: String(lead.name || "").split(" — ")[0],
            projeto: pr.name,
            noAr: Boolean(pr.deployUrl),
            recebidas: numeros.recebidas,
            respondidas: numeros.respondidas,
            tempoRespostaMin: numeros.tempoRespostaMin,
            relatorio: `${resolvePublicBaseUrl().baseUrl || "http://localhost:3000"}/api/leads/${lead.id}/monthly-report.pdf`,
          };
        })
        .filter(Boolean);
      return res.json({
        success: true,
        periodo: referencia.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }),
        total: clientes.length,
        clientes,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao montar a fila de relatórios." });
    }
  });

  /** Relatório mensal do cliente (PDF). `?mes=2026-11` escolhe o período. */
  app.get("/api/leads/:id/monthly-report.pdf", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    try {
      const mes = typeof req.query.mes === "string" ? /^\d{4}-\d{2}$/.test(req.query.mes) ? req.query.mes : null : null;
      const referencia = mes ? new Date(`${mes}-01T12:00:00`) : new Date();
      const pdf = await generateMonthlyReportPdf(lead, referencia);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${monthlyReportFileName(lead, referencia)}"`);
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.send(pdf);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao gerar o relatório." });
    }
  });

  /**
   * Foto enviada pelo cliente (micro-compromisso antes da prévia).
   *
   * Aceita URL pública: o cliente manda o link do Instagram/post e a imagem entra
   * na frente da fila de imagens, como "enviada pelo cliente", virando hero.
   */
  app.post("/api/leads/:id/brand-image", (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    const url = String((req.body || {}).url || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      return res.status(400).json({ success: false, error: "Informe uma URL http(s) da imagem." });
    }
    try {
      const snapshot = lead.brandSnapshot || {
        version: 1,
        createdAt: new Date().toISOString(),
        source: "manual" as const,
        query: lead.name,
        profiles: {},
        palette: [],
        tone: [],
        imagery: [],
        summary: "",
        confidence: 0.5,
      };
      const imagery = [
        { url, description: "Foto enviada pelo cliente", source: "cliente" as const },
        ...(snapshot.imagery || []),
      ].slice(0, 8);
      const atualizado = upsertLead({ ...lead, brandSnapshot: { ...snapshot, imagery } });
      return res.json({ success: true, totalImagens: imagery.length, brandSnapshot: atualizado?.brandSnapshot });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao salvar a imagem." });
    }
  });

  /**
   * Envia a proposta como DOCUMENTO no WhatsApp.
   *
   * É o formato que o cliente encaminha para quem decide. Passa pelo portão do
   * texto (janela 7–20h, pausa, tetos) igual a qualquer mensagem.
   */
  app.post("/api/leads/:id/proposal", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    if (!lead.phone) return res.status(400).json({ success: false, error: "Lead sem telefone." });
    try {
      const corpo = req.body || {};
      const publicacao = await publishProposal(lead, {
        packageId: typeof corpo.pacote === "string" ? corpo.pacote : undefined,
        previewUrl: resolvePreviewUrl(previewSlug(lead)),
      });
      if (!publicacao.publicUrl) {
        return res.status(400).json({ success: false, error: "Proposta gerada, mas sem URL pública para o gateway baixar.", publicação: publicacao });
      }

      const legenda = String(corpo.legenda || "").trim() ||
        `Te mandei a proposta em PDF, dá para ler com calma e mostrar para quem decide.\n\nQualquer dúvida me chama por aqui.`;
      const envio = await deliverWhatsAppMedia(
        lead.id,
        String(lead.phone).replace(/\D/g, ""),
        legenda,
        { url: publicacao.publicUrl, fileName: publicacao.fileName, mimetype: "application/pdf" },
        undefined,
        "reply"
      );

      return res.json({
        success: envio.status === "sent",
        enviado: envio.status === "sent",
        arquivo: publicacao.fileName,
        url: publicacao.publicUrl,
        comunicacao: envio.communicationId || null,
        aviso: envio.status === "sent" ? null : envio.detail,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao enviar a proposta." });
    }
  });

  app.post("/api/leads/:id/preview", async (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });

    // Barreira de nicho: não gera prévia para nicho sem pool medido.
    const bloqueio = bloqueioHttp(lead);
    if (bloqueio) return res.status(bloqueio.status).json(bloqueio.body);

    try {
      // Página única por lead: a IA escreve do zero; se o portão reprovar, cai
      // no template fixo para não entregar página quebrada ao dono.
      const gerada = await gerarPaginaUnica(lead);
      const preview = gerada.preview;

      // Publica no Pages quando configurado: o link precisa estar no ar ANTES de
      // ir para o cliente, senão ele abre um 404.
      let publicação: { ok: boolean; url: string | null; error?: string } | null = null;
      if (pagesConfigured()) {
        publicação = await publishPreviews(previewsDir());
      }

      const publicUrl = resolvePreviewUrl(preview.slug);
      return res.json({
        success: true,
        preview: { ...preview, publicUrl },
        origem: gerada.origem,
        conceito: gerada.conceito || null,
        modelo: gerada.modelo || null,
        tentativas: gerada.tentativas ?? null,
        notaVisual: gerada.notaVisual ?? null,
        avisoGeracao: gerada.motivoFallback || null,
        publicação,
        aviso: publicUrl
          ? null
          : "Sem base pública (Pages, túnel ou rede local): a prévia existe no servidor, mas o link não abre no cliente. O link NÃO deve ser enviado.",
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao gerar a prévia." });
    }
  });

  app.get("/api/leads/:id/preview", (req: Request, res: Response) => {
    const lead = getLeadById(req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado." });
    if (!previewExists(lead.id)) {
      return res.status(404).json({ success: false, error: "Prévia ainda não gerada (POST para gerar)." });
    }
    const slug = previewSlug(lead);
    return res.json({
      success: true,
      url: `/previews/${lead.id}.html`,
      slug,
      publicUrl: resolvePreviewUrl(slug),
      fonte: resolvePublicBaseUrl().source,
    });
  });

  /**
   * Rascunho sem envio: serve para o Paulo revisar a voz do agente antes de
   * soltar a base. `?kind=reply&text=...` simula uma resposta do lead.
   */
  app.post("/api/agent/draft", async (req: Request, res: Response) => {
    const leadId = String(req.body?.leadId || "").trim();
    const lead = leadId ? getLeadById(leadId) : undefined;
    if (!lead) return res.status(404).json({ success: false, error: "Lead não encontrado (informe `leadId`)." });

    const kind = req.body?.kind === "reply" ? "reply" : "approach";
    try {
      if (kind === "reply") {
        const text = String(req.body?.inbound || req.body?.text || "").trim() || "Quanto custa?";
        const composed = await composeReplyMessage(lead, text);
        return res.json({ success: true, kind, composed, inbound: text });
      }
      const angle = req.body?.angle === "prova" ? "prova" : req.body?.angle === "prazo" ? "prazo" : "abertura";
      const composed = await composeApproachMessage(lead, angle);
      return res.json({ success: true, kind, angle, composed });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Falha ao gerar o rascunho." });
    }
  });
}
