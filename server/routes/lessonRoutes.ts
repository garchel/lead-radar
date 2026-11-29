import { Express, Request, Response } from "express";
import {
  criarExperiencia,
  dataDeCorte,
  desligarColeta,
  ligarColeta,
  experienciasRelevantes,
  listarExperiencias,
  mudarStatusDaExperiencia,
  proporDosRecentes,
  proporExperiencias,
  registrarUso,
  type StatusDaExperiencia,
} from "../services/lessonService";

/**
 * Banco de experiências da Clara.
 *
 * `GET   /api/experiencias?status=aprovada|sugerida|recusada&nicho=` — lista
 * `POST  /api/experiencias`            — cadastra manualmente (já nasce aprovada)
 * `PATCH /api/experiencias/:id`       — aprovada / recusada
 * `POST  /api/experiencias/propor`     — minera um lead (ou os recentes) e deixa como sugestão
 * `GET   /api/experiencias/relevantes?nicho=&texto=&estagio=` — o que entra no prompt agora
 */
export function registerLessonRoutes(app: Express) {
  /** Estado da coleta: enquanto vazia, nada das conversas vira experiência. */
  app.get("/api/experiencias/coleta", (_req: Request, res: Response) => {
    const desde = dataDeCorte();
    return res.json({
      success: true,
      ligada: Boolean(desde),
      desde,
      explicacao: desde
        ? `Só conversas a partir de ${new Date(desde).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} viram experiência.`
        : "Coleta desligada: as conversas atuais são testes de fluxo e não viram experiência.",
    });
  });

  app.post("/api/experiencias/coleta", (req: Request, res: Response) => {
    try {
      if (req.body?.ligar === false) {
        desligarColeta();
        return res.json({ success: true, ligada: false, desde: null });
      }
      const desde = ligarColeta(typeof req.body?.desde === "string" ? req.body.desde : undefined);
      return res.json({ success: true, ligada: true, desde });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao mudar a coleta." });
    }
  });

  app.get("/api/experiencias", (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === "string" ? (req.query.status as StatusDaExperiencia) : undefined;
      const experiencias = listarExperiencias({
        status,
        nicho: typeof req.query.nicho === "string" ? req.query.nicho : undefined,
        limite: Number(req.query.limite || 100),
      });
      return res.json({ success: true, experiencias });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao listar experiências." });
    }
  });

  app.post("/api/experiencias", (req: Request, res: Response) => {
    try {
      const r = criarExperiencia({
        tipo: req.body?.tipo,
        nicho: req.body?.nicho,
        estagio: req.body?.estagio,
        situacao: String(req.body?.situacao || ""),
        resposta: String(req.body?.resposta || ""),
        resultado: req.body?.resultado,
        fonteLead: req.body?.fonteLead || null,
        status: "aprovada", // cadastro manual é curadoria do Paulo: já vale
        motivo: "cadastrada manualmente pelo Paulo",
      });
      if (!r.ok) return res.status(400).json({ success: false, error: r.erro });
      return res.json({ success: true, experiencia: r.experiencia });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao criar experiência." });
    }
  });

  app.patch("/api/experiencias/:id", (req: Request, res: Response) => {
    try {
      const status = String(req.body?.status || "") as StatusDaExperiencia;
      if (!["sugerida", "aprovada", "recusada"].includes(status)) {
        return res.status(400).json({ success: false, error: "status inválido." });
      }
      const ok = mudarStatusDaExperiencia(Number(req.params.id), status);
      if (!ok) return res.status(404).json({ success: false, error: "Experiência não encontrada." });
      return res.json({ success: true });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao atualizar." });
    }
  });

  app.post("/api/experiencias/propor", (req: Request, res: Response) => {
    try {
      const leadId = String(req.body?.leadId || "").trim();
      if (leadId) {
        const r = proporExperiencias(leadId);
        return res.json({ success: true, criadas: r.criadas, ignoradas: r.ignoradas, leads: 1, motivo: r.motivo });
      }
      const r = proporDosRecentes(Number(req.body?.leads || 20));
      return res.json({ success: true, criadas: r.criadas, leads: r.leads, motivo: r.motivo });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao propor experiências." });
    }
  });

  app.get("/api/experiencias/relevantes", (req: Request, res: Response) => {
    try {
      const experiencias = experienciasRelevantes({
        nicho: typeof req.query.nicho === "string" ? req.query.nicho : "",
        estagio: typeof req.query.estagio === "string" ? req.query.estagio : "",
        texto: typeof req.query.texto === "string" ? req.query.texto : "",
        limite: Number(req.query.limite || 3),
      });
      return res.json({ success: true, experiencias });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao buscar experiências." });
    }
  });

  /** Marca que a experiência foi usada — mostra se ela ajuda ou só ocupa espaço. */
  app.post("/api/experiencias/usadas", (req: Request, res: Response) => {
    try {
      const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
      registrarUso(ids);
      return res.json({ success: true, marcadas: ids.length });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao registrar uso." });
    }
  });
}
