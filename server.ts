import "dotenv/config";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import path from "path";
import fs from "node:fs";
import { createServer as createViteServer } from "vite";
import { registerMcpRoutes } from "./server/mcpServer";
import { registerQueueRoutes } from "./server/jobs/queueRoutes";
import { registerLeadRoutes } from "./server/routes/leadRoutes";
import { registerProjectRoutes } from "./server/routes/projectRoutes";
import { registerTypeformRoutes } from "./server/routes/typeformRoutes";
import { registerEventRoutes } from "./server/routes/eventRoutes";
import { registerScheduleRoutes } from "./server/routes/scheduleRoutes";
import { registerCityRoutes } from "./server/routes/cityRoutes";
import { registerWhatsAppWebhook } from "./server/routes/whatsappWebhookRoutes";
import { registerAutomationRoutes } from "./server/routes/automationRoutes";
import { registerGrowthRoutes } from "./server/routes/growthRoutes";
import { registerOutboxRoutes } from "./server/routes/outboxRoutes";
import { registerActionItemsRoutes } from "./server/routes/actionItemsRoutes";
import { registerAutopilotRoutes } from "./server/routes/autopilotRoutes";
import { registerBotRoutes } from "./server/routes/botRoutes";
import { registerMediaRoutes } from "./server/routes/mediaRoutes";
import { registerAlertRoutes } from "./server/routes/alertRoutes";
import { registerSimulationRoutes } from "./server/routes/simulationRoutes";
import { resolvePublicBaseUrl } from "./server/services/previewService";
import { registerTunnelRoutes } from "./server/routes/tunnelRoutes";
import { registerAgentRoutes } from "./server/routes/agentRoutes";
import { registerAgentProfileRoutes } from "./server/routes/agentProfileRoutes";
import { registerMeetingRoutes } from "./server/routes/meetingRoutes";
import { registerLessonRoutes } from "./server/routes/lessonRoutes";
import { registerDatabaseRoutes } from "./server/routes/databaseRoutes";
import { scheduleBackups } from "./server/backup/backupService";
import { scheduler, ensureDefaultFollowUpSchedule, ensureDefaultCadenceSchedule } from "./server/scheduler/scheduler";
import { startTypeformPolling } from "./server/typeform/polling";
import { getSchedulerConfig, getSerpApiConfig, getProspectingProvider } from "./server/config";
import { analyzeLead, searchBusinesses } from "./server/services/prospectingService";
import { getDailyOverview } from "./server/services/overviewService";
import { getSerpApiUsage, listSerpApiKeys, addSerpApiKey, deleteSerpApiKey, activateSerpApiKey, updateSerpApiKey, getLastSerpApiRaw, selectKeyForSearch } from "./server/services/serpApi";
import { rateLimit } from "./server/middleware/rateLimit";

const app = express();

// Exportado para testes (supertest) sem iniciar o listen
export { app };
const PORT = Number(process.env.PORT || 3000);

app.set("trust proxy", 1);
const isDev = process.env.NODE_ENV !== "production";
// Em dev o Helmet padrão bloqueia inline scripts e ws:// do Vite HMR.
// Desativa CSP/Cross-Origin apenas em dev; em prod mantém proteção completa.
app.use(helmet({
  contentSecurityPolicy: isDev ? false : undefined,
  crossOriginEmbedderPolicy: false,
}));
app.use(cors());

// Upload de imagem da prévia: precisa do corpo CRU, então é registrado antes do
// parser JSON (que limita o corpo a 100kb, insuficiente para foto).
registerMediaRoutes(app);

app.use(express.json({
  // 100kb bastava para texto, mas o gateway manda foto em base64 no webhook — e
  // uma imagem de 140 KB vira ~190 KB de corpo. Com o limite antigo a mensagem
  // com foto era recusada (413) e o lead ficava sem resposta.
  limit: "6mb",
  verify: (req: any, _res, buf) => { req.rawBody = buf.toString("utf8"); },
}));
app.use(express.urlencoded({ extended: true, limit: "100kb" }));

// Rate limiting global (ativado apenas se API_RATE_LIMIT estiver definido, ex.: "120")
app.use(rateLimit(Number(process.env.API_RATE_LIMIT || 0)));

// Auth opcional para rotas de MUTAÇÃO (POST/PUT/PATCH/DELETE) fora do webhook.
// Ativa apenas com API_WRITE_TOKEN definido; clientes devem enviar header
// "x-api-token: <valor>" ou "?token=<valor>". GETs e o webhook ficam livres.
app.use((req, res, next) => {
  const token = process.env.API_WRITE_TOKEN;
  if (!token) return next(); // desativado
  if (req.method === "GET" || req.method === "OPTIONS") return next();
  if (req.path.startsWith("/api/whatsapp/webhook")) return next(); // webhook tem auth própria
  const provided = req.headers["x-api-token"] || req.query.token;
  if (provided === token) return next();
  return res.status(401).json({ success: false, error: "Token de API ausente ou inválido (x-api-token)." });
});

registerMcpRoutes(app);
registerQueueRoutes(app);
registerLeadRoutes(app);
registerProjectRoutes(app);
registerTypeformRoutes(app);
registerEventRoutes(app);
registerScheduleRoutes(app);
registerCityRoutes(app);
registerWhatsAppWebhook(app);
registerAutomationRoutes(app);
registerGrowthRoutes(app);
registerOutboxRoutes(app);
registerActionItemsRoutes(app);
registerAutopilotRoutes(app);
registerBotRoutes(app);
registerAlertRoutes(app);
registerSimulationRoutes(app);
registerTunnelRoutes(app);
registerAgentRoutes(app);
registerAgentProfileRoutes(app);
registerMeetingRoutes(app);
registerLessonRoutes(app);
registerDatabaseRoutes(app);

app.get("/api/health", (_req, res) => {
  let hasSerpApiKey = Boolean((process.env.SERPAPI_KEY || "").trim());
  try {
    if (!hasSerpApiKey) hasSerpApiKey = listSerpApiKeys().length > 0;
  } catch {}
  // provider efetivo considera chaves cadastradas
  let provider = getProspectingProvider();
  try {
    if (listSerpApiKeys().length > 0) provider = "serpapi";
  } catch {}
  res.json({
    status: "ok",
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    hasGoogleMapsKey: Boolean(process.env.GOOGLE_MAPS_PLATFORM_KEY),
    hasSerpApiKey,
    prospectingProvider: provider,
    // Base usada nos links de prévia enviados ao cliente (env ou IP da rede local).
    publicBaseUrl: (() => {
      try {
        return resolvePublicBaseUrl();
      } catch {
        return { baseUrl: null, source: "none" as const };
      }
    })(),
  });
});

app.get("/api/prospecting/usage", (_req, res) => {
  try {
    const usage = getSerpApiUsage();
    let provider = getProspectingProvider();
    try {
      if (listSerpApiKeys().length > 0) provider = "serpapi";
    } catch {}
    res.json({ success: true, usage, provider });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || "Falha ao obter uso SerpAPI." });
  }
});

app.get("/api/prospecting/providers", (_req, res) => {
  const keys = (() => {
    try {
      return listSerpApiKeys();
    } catch {
      return [];
    }
  })();
  const serp = getSerpApiConfig();
  const effectiveConfigured = keys.length > 0 || serp.configured;
  res.json({
    success: true,
    providers: [
      {
        id: "serpapi",
        label: "SerpAPI (Google Maps real)",
        configured: effectiveConfigured,
        description: effectiveConfigured
          ? `SerpAPI real — ${serp.searchesPerMonth}/mês, ${serp.throughputPerHour}/h por chave. ${keys.length ? `${keys.length} chave(s) cadastrada(s).` : "via .env"} Apenas empresas reais.`
          : "SerpAPI não configurada — cadastre uma chave em Gerenciar chaves ou defina SERPAPI_API_KEY no .env",
      },
      {
        id: "gemini",
        label: "Gemini (IA + busca)",
        configured: Boolean(process.env.GEMINI_API_KEY),
        description: Boolean(process.env.GEMINI_API_KEY)
          ? "Gemini com Google Search grounding — pode falhar por cota 429"
          : "Gemini não configurado — defina GEMINI_API_KEY",
      },
    ],
    defaultProvider: getProspectingProvider(),
  });
});

// SerpAPI keys — gerenciar múltiplas chaves (free 250/mês cada)
/** Números do dia corrente para a Visão geral em modo "Hoje". */
app.get("/api/overview/daily", (_req, res) => {
  try {
    res.json({ success: true, daily: getDailyOverview() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || "Falha ao calcular o resumo do dia." });
  }
});

app.get("/api/serpapi/keys", (_req, res) => {
  try {
    // Qual chave a próxima busca vai usar: a UI mostra isso em vez de deixar o
    // usuário adivinhar qual das chaves está realmente em uso.
    const next = (() => {
      try {
        return selectKeyForSearch();
      } catch {
        return null;
      }
    })();
    const keys = listSerpApiKeys();
    res.json({ success: true, keys, nextKeyId: next?.id ?? null });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || "Falha ao listar chaves." });
  }
});

app.post("/api/serpapi/keys", (req, res) => {
  const { apiKey, label, renewalDay, renewalDate } = req.body || {};
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    return res.status(400).json({ success: false, error: "apiKey é obrigatória." });
  }
  try {
    const key = addSerpApiKey(apiKey, label, renewalDay, renewalDate);
    res.status(201).json({ success: true, key });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || "Falha ao adicionar chave." });
  }
});

app.patch("/api/serpapi/keys/:id", (req, res) => {
  const { label, renewalDay, renewalDate } = req.body || {};
  try {
    const key = updateSerpApiKey(req.params.id, { label, renewalDay, renewalDate });
    res.json({ success: true, key });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || "Falha ao atualizar chave." });
  }
});

app.post("/api/serpapi/keys/:id/activate", (req, res) => {
  try {
    const key = activateSerpApiKey(req.params.id);
    res.json({ success: true, key });
  } catch (err: any) {
    res.status(404).json({ success: false, error: err?.message || "Falha ao ativar chave." });
  }
});

app.delete("/api/serpapi/keys/:id", (req, res) => {
  try {
    deleteSerpApiKey(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(404).json({ success: false, error: err?.message || "Falha ao remover chave." });
  }
});

app.get("/api/serpapi/last-search", (_req, res) => {
  try {
    const { raw, meta } = getLastSerpApiRaw();
    if (!raw) return res.json({ success: true, hasData: false, raw: null, meta: null });
    res.json({ success: true, hasData: true, raw, meta });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message || "Falha ao obter último retorno." });
  }
});

app.post("/api/search-businesses", async (req, res) => {
  const { location, state, category, query, filterNoWebsiteOnly, provider, useCityRotation, citiesPerRun, rotationUf, minPopulation, maxPopulation, minPropensity } = req.body || {};
  if (typeof category !== "string" || !category.trim() || typeof filterNoWebsiteOnly !== "boolean") {
    return res.status(400).json({ success: false, error: "Informe category e filterNoWebsiteOnly válidos." });
  }
  if (query !== undefined && typeof query !== "string") {
    return res.status(400).json({ success: false, error: "query deve ser uma string quando informado." });
  }
  if (provider !== undefined && !["serpapi", "gemini"].includes(provider)) {
    return res.status(400).json({ success: false, error: "provider deve ser 'serpapi' ou 'gemini'." });
  }
  const isRotation = Boolean(useCityRotation);
  // filtro de propensão (0 desativa)
  if (minPropensity !== undefined) {
    const n = Number(minPropensity);
    if (!Number.isFinite(n) || n < 0 || n > 100) return res.status(400).json({ success: false, error: "minPropensity deve ser 0-100." });
    if (n > 0 && category !== "Todas as Categorias") {
      try {
        const { getBusinessCategories } = await import("./server/store/db");
        const cat = getBusinessCategories({ activeOnly: true }).find((c: any) => c.name.toLowerCase() === category.trim().toLowerCase());
        if (cat && cat.propensity < n) return res.status(400).json({ success: false, error: `Categoria "${category}" tem propensão ${cat.propensity} < ${n}. Escolha outra categoria ou reduza o filtro.` });
      } catch {}
    }
  }
  if (isRotation) {
    const n = Math.max(1, Math.min(10, Math.floor(Number(citiesPerRun) || 3)));
    if (rotationUf !== undefined && rotationUf !== null && rotationUf !== "" && !/^[A-Za-z]{2}$/.test(String(rotationUf).trim())) {
      return res.status(400).json({ success: false, error: "rotationUf deve ser UF com 2 letras." });
    }
    try {
      const { ensureCitiesLoaded, pickNextCities, markCitySearched } = await import("./server/store/db");
      ensureCitiesLoaded();
      const cities = pickNextCities(n, {
        uf: rotationUf ? String(rotationUf).trim() : undefined,
        minPopulation: minPopulation != null ? Number(minPopulation) : undefined,
        maxPopulation: maxPopulation != null ? Number(maxPopulation) : undefined,
      });
      if (cities.length === 0) return res.status(400).json({ success: false, error: "Rotação: nenhuma cidade habilitada com os filtros informados." });
      const all: any[] = [];
      let lastRaw: any = null;
      let lastMeta: any = null;
      let source: any = provider || "serpapi";
      let cached = false;
      for (const c of cities) {
        const result = await searchBusinesses({ location: c.name, state: c.uf, category: category.trim(), query, filterNoWebsiteOnly, provider });
        source = result.source;
        if (result.serpApiRaw) lastRaw = result.serpApiRaw;
        if (result.serpApiMeta) lastMeta = result.serpApiMeta;
        if (result.cached) cached = true;
        for (const b of result.businesses) all.push(b);
        try { markCitySearched(c.ibgeCode); } catch {}
      }
      return res.json({ success: true, source, businesses: all, serpApiRaw: lastRaw, serpApiMeta: lastMeta, cached, locationsProcessed: cities.map((c) => `${c.name}/${c.uf}`) });
    } catch (error: any) {
      const isQuota = /quota|cota|429|RESOURCE_EXHAUSTED/i.test(error?.message || "");
      return res.status(isQuota ? 429 : 502).json({ success: false, error: error?.message || "Falha na rotação.", code: isQuota ? "quota_exceeded" : undefined });
    }
  }
  if (typeof location !== "string" || !location.trim() || typeof state !== "string" || !/^[A-Za-z]{2}$/.test(state.trim())) {
    return res.status(400).json({ success: false, error: "Informe location e state válidos." });
  }
  try {
    const result = await searchBusinesses({
      location: location.trim(),
      state: state.trim().toUpperCase(),
      category: category.trim(),
      query,
      filterNoWebsiteOnly,
      provider,
    });
    return res.json({ success: true, ...result });
  } catch (error: any) {
    const isQuota = /quota|cota|429|RESOURCE_EXHAUSTED/i.test(error?.message || "");
    return res.status(isQuota ? 429 : 502).json({
      success: false,
      error: error?.message || "Falha ao buscar empresas reais.",
      code: isQuota ? "quota_exceeded" : undefined,
    });
  }
});

app.post("/api/analyze-lead", async (req, res) => {
  const {
    businessName,
    category,
    city,
    state,
    address,
    websiteStatus,
    userNotes,
    phone,
    rating,
    reviewsCount,
    suggestedTicket,
    marketTier,
  } = req.body || {};

  if (
    typeof businessName !== "string" || !businessName.trim() ||
    typeof category !== "string" || !category.trim() ||
    typeof city !== "string" || !city.trim()
  ) {
    return res.status(400).json({
      success: false,
      error: "Informe businessName, category e city para gerar uma análise real.",
    });
  }
  if (address !== undefined && typeof address !== "string") {
    return res.status(400).json({ success: false, error: "address deve ser uma string quando informado." });
  }
  if (websiteStatus !== undefined && !["none", "social_only", "has_website"].includes(websiteStatus)) {
    return res.status(400).json({ success: false, error: "websiteStatus inválido." });
  }
  if (userNotes !== undefined && typeof userNotes !== "string") {
    return res.status(400).json({ success: false, error: "userNotes deve ser uma string quando informado." });
  }
  if (phone !== undefined && typeof phone !== "string") {
    return res.status(400).json({ success: false, error: "phone deve ser uma string quando informado." });
  }
  if (rating !== undefined && (typeof rating !== "number" || !Number.isFinite(rating))) {
    return res.status(400).json({ success: false, error: "rating deve ser um número quando informado." });
  }
  if (reviewsCount !== undefined && (!Number.isInteger(reviewsCount) || reviewsCount < 0)) {
    return res.status(400).json({ success: false, error: "reviewsCount deve ser um inteiro não negativo quando informado." });
  }

  try {
    const analysis = await analyzeLead({
      businessName: businessName.trim(),
      category: category.trim(),
      city: city.trim(),
      state: typeof state === "string" ? state.trim().toUpperCase() : undefined,
      address,
      websiteStatus,
      userNotes,
      phone,
      rating,
      reviewsCount,
      suggestedTicket: typeof suggestedTicket === "number" && suggestedTicket > 0 ? suggestedTicket : undefined,
      marketTier: typeof marketTier === "string" ? marketTier : undefined,
    });
    return res.json({ success: true, analysis });
  } catch (error: any) {
    return res.status(502).json({
      success: false,
      error: error?.message || "Falha ao gerar a análise por IA.",
    });
  }
});

async function startServer() {
  // Prévia da landing page: arquivo estático gerado por `previewService`.
  // Servido antes do Vite/dist e do fallback da SPA — um .html de prévia nunca
  // pode cair no index.html do app.
  {
    const { previewsDir } = await import("./server/services/previewService");
    const previewsPath = previewsDir();
    fs.mkdirSync(previewsPath, { recursive: true });
    // Link amigável: /p/<slug-do-negocio> (o que vai para o cliente).
    app.get("/p/:slug", (req, res) => {
      const slug = String(req.params.slug || "").replace(/[^a-z0-9-]/gi, "");
      if (!slug) return res.status(404).send("Prévia não encontrada.");
      const arquivo = path.join(previewsPath, `${slug}.html`);
      if (!fs.existsSync(arquivo)) {
        return res.status(404).type("html").send(
          "<meta charset='utf-8'><p style='font-family:sans-serif;padding:24px'>Esta prévia não está mais disponível. Peça um link novo para a Vértice Páginas Web.</p>"
        );
      }
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.sendFile(arquivo);
    });

    app.use(
      "/assets",
      express.static(path.join(previewsPath, "assets"), {
        maxAge: "1h",
        fallthrough: true,
        setHeaders: (res) => res.setHeader("X-Robots-Tag", "noindex, nofollow"),
      })
    );

    app.use(
      "/previews",
      express.static(previewsPath, {
        index: false,
        setHeaders(res) {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.setHeader("X-Robots-Tag", "noindex, nofollow");
        },
      })
    );
  }

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          // sw.js e o manifest têm de ser revalidados SEMPRE: é por esse
          // "não tenho cache" que o navegador descobre a versão nova.
          if (/(sw\.js|manifest\.webmanifest|index\.html)$/.test(filePath)) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
            return;
          }
          // assets com hash no nome podem ser cacheados para sempre.
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const dataDir = process.env.LEADRADAR_DATA_DIR || path.join(process.cwd(), "data");
  if (/onedrive/i.test(dataDir)) {
    console.warn(
      `[boot] ATENÇÃO: o banco SQLite está em pasta sincronizada (${dataDir}). ` +
        "OneDrive pode corromper o arquivo durante o sync. Defina LEADRADAR_DATA_DIR para uma pasta local."
    );
  }

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`LeadRadar AI disponível em http://localhost:${PORT}`);

    // Descobre o subdomínio do Pages uma vez, para o resolvedor de URL (síncrono)
    // já sair com a base certa.
    void (async () => {
      try {
        const { pagesBaseUrl } = await import("./server/services/pagesService");
        const base = await pagesBaseUrl();
        if (base) console.log(`[previa] link publico (Cloudflare Pages): ${base}`);
      } catch {
        /* sem Pages, cai no tunel/rede local */
      }
    })();

    // Sem domínio configurado, sobe o túnel para a prévia ter link público — o
    // cliente abre de qualquer rede, não só do Wi-Fi daqui.
    if (process.env.NODE_ENV !== "test" && !(process.env.PUBLIC_BASE_URL || "").trim()) {
      if (process.env.TUNNEL_AUTO_START === "false") {
        console.log("[tunel] auto-start desligado (TUNNEL_AUTO_START=false)");
      } else {
        void (async () => {
          try {
            const { startTunnel } = await import("./server/services/tunnelService");
            const status = await startTunnel();
            if (status.running && status.url) console.log(`[tunel] prévias públicas em ${status.url}`);
            else console.warn(`[tunel] não subiu: ${status.error || "sem URL"}`);
          } catch (e: any) {
            console.warn(`[tunel] falhou: ${e?.message || e}`);
          }
        })();
      }
    }
  });

  // Rede de segurança do atendimento: se o bot Clara não respondeu (pausado,
  // gateway caído, máquina dormindo), o app responde depois de alguns minutos.
  // Nunca com o auto-atendimento do webhook ligado ao mesmo tempo — os dois
  // responderiam a mesma mensagem.
  if (process.env.NODE_ENV !== "test") {
    try {
      const { fallbackAnswerTick } = await import("./server/services/agentWatchdog");
      let watching = false;
      setInterval(async () => {
        if (watching) return;
        watching = true;
        try {
          const result = await fallbackAnswerTick();
          if (result.answered.length) {
            console.log(`[fallback] ${result.answered.length} conversa(s) respondida(s) pela rede de segurança`);
          }
        } catch (e: any) {
          console.warn("[fallback] pulso falhou:", e?.message || e);
        } finally {
          watching = false;
        }
      }, 120_000).unref?.();
    } catch (e: any) {
      console.warn("[fallback] não iniciado:", e?.message || e);
    }

  // Lembrete de reunião: 30 min de intervalo, idempotente por reunião
  // (`lembrete_enviado_em`). Avisa o Paulo; a mensagem ao lead é da Clara.
  if (process.env.NODE_ENV !== "test") {
    try {
      const { rodarLembretes } = await import("./server/services/meetingService");
      setInterval(() => {
        try {
          const enviados = rodarLembretes();
          if (enviados.length) console.log(`[agenda] ${enviados.length} lembrete(s) de reunião`);
        } catch (e: any) {
          console.warn("[agenda] lembrete falhou:", e?.message || e);
        }
      }, 30 * 60_000).unref?.();
    } catch (e: any) {
      console.warn("[agenda] lembrete não iniciado:", e?.message || e);
    }
  }
  }

  // Seed base IBGE e categorias no boot (evita latência na 1ª requisição)
  try {
    const { ensureCitiesLoaded, ensureCategoriesSeeded } = await import("./server/store/db");
    const c = ensureCitiesLoaded();
    const cats = ensureCategoriesSeeded();
    if (c > 0) console.log(`[boot] Cidades IBGE: ${c} | Categorias: ${cats}`);
  } catch (e: any) {
    console.warn("[boot] Falha no seed IBGE/categorias:", e?.message || e);
  }

  // Presença digital: corrige leads que tinham só link de iFood/Instagram mas
  // estavam gravados como "tem site" (e por isso caíam para baixa prioridade).
  // Versionado: roda uma vez; bump em BACKFILL_VERSION quando as regras mudarem.
  try {
    const { getSetting, setSetting } = await import("./server/store/db");
    const { backfillSitePresence, BACKFILL_VERSION } = await import("./server/services/sitePresenceBackfill");
    if (getSetting("site_presence_backfill_version") !== BACKFILL_VERSION) {
      const fixed = backfillSitePresence();
      setSetting("site_presence_backfill_version", BACKFILL_VERSION);
      console.log(
        `[boot] Presença digital (v${BACKFILL_VERSION}) corrigida em ${fixed.updated} lead(s) (${fixed.rescored} repriorizados).`
      );
    }
  } catch (e: any) {
    console.warn("[boot] Falha no backfill de presença digital:", e?.message || e);
  }

  // Higiene de localização: "São Paulo, SP" / "Brasília/" quebram a rotação de
  // cidades e os agrupamentos do painel do banco. Versionado como o backfill.
  try {
    const { getSetting, setSetting } = await import("./server/store/db");
    const { rescoreLeadsIfNeeded } = await import("./server/services/leadScoreBackfill");
    try {
      rescoreLeadsIfNeeded();
    } catch (err: any) {
      console.warn(`[score] falha ao recalibrar: ${err?.message || err}`);
    }
    const { normalizeLeadLocations, DATA_HYGIENE_VERSION } = await import("./server/services/dataHygiene");
    if (getSetting("data_hygiene_version") !== DATA_HYGIENE_VERSION) {
      const { updated } = normalizeLeadLocations();
      setSetting("data_hygiene_version", DATA_HYGIENE_VERSION);
      console.log(`[boot] Higiene de dados (v${DATA_HYGIENE_VERSION}): ${updated} lead(s) com cidade/UF corrigidos.`);
    }
  } catch (e: any) {
    console.warn("[boot] Falha na higiene de dados:", e?.message || e);
  }

  // Agenda padrão de recontatos autorizados (visível na UI mesmo com o
  // agendador desligado; dispara diariamente quando o scheduler está ativo).
  ensureDefaultFollowUpSchedule();
  // Sem este agendamento a cadência D+3/D+7 nunca rodava sozinha.
  ensureDefaultCadenceSchedule();

  try {
    const { getSetting } = await import("./server/store/db");
    const autoScheduler = getSetting("automation_scheduler_enabled");
    const schedulerEnabled = autoScheduler !== null ? autoScheduler === "true" : getSchedulerConfig().enabled;
    if (schedulerEnabled) scheduler.start();
    else console.log("Agendador desativado (Automação → desligado).");

    const autoBackup = getSetting("automation_backup_enabled");
    if (autoBackup === "false") console.log("[backup] Desativado em Automação.");
    else scheduleBackups();

    const autoTypeform = getSetting("automation_typeform_polling_enabled");
    if (autoTypeform === "false") console.log("[typeform] Polling desativado em Automação.");
    else startTypeformPolling();
  } catch {
    // fallback: comportamento legado
    if (getSchedulerConfig().enabled) scheduler.start();
    else console.log("Agendador desativado (LEADRADAR_SCHEDULER=off).");
    startTypeformPolling();
    scheduleBackups();
  }

  // Autopilot de coleta: um pulso por minuto. Cada pulso roda no máximo UMA
  // busca (respeitando o orçamento do dia) e UM D0 — nunca rajada. Só age
  // quando o app "armou" (POST /api/autopilot/arm) e o setting está ligado.
  if (process.env.NODE_ENV !== "test") {
    try {
      const { autopilotTick } = await import("./server/services/autoProspectingService");
      let ticking = false;
      setInterval(async () => {
        if (ticking) return; // nunca empilha pulsos (busca + envio podem demorar)
        ticking = true;
        try {
          const result = await autopilotTick();
          if (result.ran && result.summary) console.log(`[autopilot] ${result.summary}`);
        } catch (e: any) {
          console.warn("[autopilot] pulso falhou:", e?.message || e);
        } finally {
          ticking = false;
        }
      }, 60_000).unref?.();
    } catch (e: any) {
      console.warn("[autopilot] não iniciado:", e?.message || e);
    }
  }

  const shutdown = async () => {
    console.log("[shutdown] Encerrando...");
    try { (scheduler as any).stop?.(); } catch {}
    httpServer.close(async () => {
      try {
        const { closeDb } = await import("./server/store/schema");
        closeDb();
      } catch {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

// Auto-start exceto quando importado por testes (vitest define NODE_ENV=test)
if (process.env.NODE_ENV !== "test") {
  startServer();
}
