import { Express, Request, Response } from "express";
import { perfisDeAgentes, perfilDaClara } from "../services/agentProfileService";

/**
 * Perfis dos agentes que trabalham o app.
 *
 * `GET /api/agents`         — quem existe (Clara hoje; o registro aceita mais)
 * `GET /api/agents/:id`     — perfil completo: prompt em produção vs repositório, funil,
 *                             o que ela recebe, ferramentas e números ao vivo.
 */
export function registerAgentProfileRoutes(app: Express) {
  app.get("/api/agents", (_req: Request, res: Response) => {
    try {
      return res.json({ success: true, agents: perfisDeAgentes() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao listar agentes." });
    }
  });

  app.get("/api/agents/:id", (req: Request, res: Response) => {
    try {
      const id = String(req.params.id || "").toLowerCase();
      if (id !== "clara") {
        return res.status(404).json({ success: false, error: "Agente não encontrado.", agents: perfisDeAgentes().map((a) => a.id) });
      }
      return res.json({ success: true, agent: perfilDaClara() });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: error?.message || "Falha ao ler o perfil." });
    }
  });
}
