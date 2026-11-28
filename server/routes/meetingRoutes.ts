import { Express, Request, Response } from "express";
import {
  dossieDaReuniao,
  linkDeAgendamento,
  listarReunioes,
  marcarReuniao,
  mudarStatusDaReuniao,
  reunioesParaLembrar,
  rodarLembretes,
  salvarLinkDeAgendamento,
  type StatusDaReuniao,
} from "../services/meetingService";
import { adicionarCaso, casosParaNicho, listarCasos, salvarCasos, textoDoPortfolio } from "../services/portfolioService";

/**
 * Reuniões com o Paulo e portfólio.
 *
 * `GET  /api/meetings`                — agenda (filtro por lead/status)
 * `POST /api/meetings`                — marca reunião; devolve aviso se ainda não há aceite
 * `PATCH /api/meetings/:id`           — feita / cancelada / não compareceu
 * `GET  /api/meetings/:id/dossie`     — o que ler antes da call
 * `GET  /api/meetings/lembretes`      — quem começa nas próximas 26h
 * `POST /api/meetings/lembretes/run`  — avisa o Paulo e devolve a mensagem para a Clara
 * `GET/PUT /api/agenda/link`          — link de agendamento externo (opcional)
 *
 * `GET/PUT /api/portfolio`            — catálogo de casos
 * `GET  /api/portfolio/para?nicho=`   — até 2 casos do nicho, só com permissão
 */
export function registerMeetingRoutes(app: Express) {
  app.get("/api/meetings", (req: Request, res: Response) => {
    try {
      const reunioes = listarReunioes({
        leadId: typeof req.query.leadId === "string" ? req.query.leadId : undefined,
        status: typeof req.query.status === "string" ? (req.query.status as StatusDaReuniao) : undefined,
        limite: Number(req.query.limite || 50),
      });
      return res.json({ success: true, reunioes, agendaLink: linkDeAgendamento() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao listar reuniões." });
    }
  });

  app.post("/api/meetings", (req: Request, res: Response) => {
    try {
      const r = marcarReuniao({
        leadId: String(req.body?.leadId || ""),
        tipo: req.body?.tipo,
        quando: String(req.body?.quando || ""),
        duracaoMin: req.body?.duracaoMin ? Number(req.body.duracaoMin) : undefined,
        pauta: req.body?.pauta ? String(req.body.pauta) : undefined,
        canal: req.body?.canal === "link" ? "link" : "whatsapp",
      });
      if (!r.ok) return res.status(400).json({ success: false, error: r.erro });
      return res.json({ success: true, reuniao: r.reuniao, aviso: r.aviso });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao marcar a reunião." });
    }
  });

  app.patch("/api/meetings/:id", (req: Request, res: Response) => {
    try {
      const status = String(req.body?.status || "") as StatusDaReuniao;
      if (!["marcada", "feita", "cancelada", "nao_compareceu"].includes(status)) {
        return res.status(400).json({ success: false, error: "status inválido." });
      }
      const ok = mudarStatusDaReuniao(Number(req.params.id), status);
      if (!ok) return res.status(404).json({ success: false, error: "Reunião não encontrada." });
      return res.json({ success: true });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao atualizar." });
    }
  });

  app.get("/api/meetings/lembretes", (_req: Request, res: Response) => {
    try {
      return res.json({ success: true, pendentes: reunioesParaLembrar() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao ler lembretes." });
    }
  });

  app.post("/api/meetings/lembretes/run", (_req: Request, res: Response) => {
    try {
      const enviados = rodarLembretes();
      return res.json({ success: true, quantidade: enviados.length, lembretes: enviados });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao rodar lembretes." });
    }
  });

  app.get("/api/meetings/:id/dossie", (req: Request, res: Response) => {
    try {
      const dossie = dossieDaReuniao(Number(req.params.id));
      if (!dossie) return res.status(404).json({ success: false, error: "Reunião não encontrada." });
      return res.json({ success: true, dossie });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao montar o dossiê." });
    }
  });

  app.get("/api/agenda/link", (_req: Request, res: Response) => {
    return res.json({ success: true, link: linkDeAgendamento() });
  });

  app.put("/api/agenda/link", (req: Request, res: Response) => {
    try {
      salvarLinkDeAgendamento(String(req.body?.link || ""));
      return res.json({ success: true, link: linkDeAgendamento() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao salvar o link." });
    }
  });

  app.get("/api/portfolio", (_req: Request, res: Response) => {
    try {
      return res.json({ success: true, casos: listarCasos() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao listar o portfólio." });
    }
  });

  app.put("/api/portfolio", (req: Request, res: Response) => {
    try {
      const casos = salvarCasos(Array.isArray(req.body?.casos) ? req.body.casos : []);
      return res.json({ success: true, casos });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao salvar o portfólio." });
    }
  });

  app.post("/api/portfolio", (req: Request, res: Response) => {
    try {
      const casos = adicionarCaso({
        id: String(req.body?.id || req.body?.empresa || ""),
        empresa: String(req.body?.empresa || ""),
        nicho: String(req.body?.nicho || ""),
        url: String(req.body?.url || ""),
        resultado: String(req.body?.resultado || ""),
        noArDesde: req.body?.noArDesde ? String(req.body.noArDesde) : undefined,
        temPermissao: req.body?.temPermissao === true,
      });
      return res.json({ success: true, casos });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao adicionar caso." });
    }
  });

  /** O que a Clara pode mandar para este lead, no nicho dele. */
  app.get("/api/portfolio/para", (req: Request, res: Response) => {
    try {
      const nicho = String(req.query.nicho || "");
      const limite = Number(req.query.limite || 2);
      const casos = casosParaNicho(nicho, limite);
      return res.json({ success: true, nicho, casos, texto: textoDoPortfolio(casos) });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao buscar casos." });
    }
  });
}
