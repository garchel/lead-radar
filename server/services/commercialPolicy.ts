/**
 * Política comercial: a ÚNICA fonte de verdade sobre preço, prazo e escopo.
 *
 * Regra de ouro: o agente de IA nunca "sabe" um preço — ele recebe a política
 * pronta e é proibido de citar valor fora dela. Sem isso, o modelo inventa
 * "R$ 2.500" porque viu ticket estimado no banco, e o Paulo entrega por R$ 899.
 *
 * Editável em `app_settings` (chave `commercial_policy`, JSON parcial) sem
 * reiniciar o app e sem tocar em código.
 */

import { getSetting, setSetting } from "../store/db";

export interface CommercialPackage {
  id: string;
  name: string;
  /** Valor fechado em reais. Sempre um número: o bot não negocia faixa. */
  price: number;
  /** Uma linha que o agente pode usar na conversa. */
  summary: string;
  /**
   * Lista longa de benefícios, um por linha: é o que sai na conversa quando o
   * cliente aceita ver o pacote. Mais linhas curtas = escopo percebido maior,
   * desde que cada linha seja algo concreto que ele recebe.
   */
  benefits: string[];
  /** Estrutura técnica da página (base do que vira seção). */
  sections: string[];
  revisions: number;
  /** Quando faz sentido oferecer este pacote. */
  bestFor: string;
}

/**
 * Quem contrata pelo outro lado: o Paulo.
 *
 * Enquanto não há CNPJ, ele vende como pessoa física — e aí o contrato precisa do CPF, do
 * nome completo e da cidade dele, não de um CNPJ em branco. Guardar isso aqui evita o
 * contrato sair com "CPF ou CNPJ: —" para o cliente assinar.
 */
export interface EmpresaDaPolicy {
  tipo: "pf" | "pj";
  /** Nome completo (PF) ou razão social (PJ). */
  nome: string;
  /** CPF ou CNPJ, como vai no contrato. */
  documento: string;
  endereco: string;
  email: string;
  telefone: string;
  cidade: string;
}

export interface CommercialPolicy {
  companyName: string;
  empresa: EmpresaDaPolicy;
  /** Como o agente se apresenta (funcionário, nunca IA). */
  agentRole: string;
  packages: CommercialPackage[];
  /** Prazo real de entrega, em dias úteis. */
  deliveryDays: [number, number];
  /** A prévia (primeira tela) é gratuita e não compromete? */
  previewFree: boolean;
  discountAllowed: boolean;
  /** Formas de pagamento que o agente pode citar (vazio = não falar de pagamento). */
  payment: string[];
  /**
   * Divisão do pagamento em duas parcelas, em %.
   *
   * 30/70 com a segunda parcela presa à PUBLICAÇÃO NO DOMÍNIO do cliente — não à
   * entrega da página. A página entregue não dá alavanca nenhuma (não se recolhe um
   * site); o domínio dá. E duas transferências doem menos que três: cada pagamento é
   * um episódio de dor (Prelec & Loewenstein), e num ticket de R$ 899 três Pix pesam
   * mais que o valor em si.
   */
  paymentSplit: { entrada: number; entrega: number };
  /**
   * Entrada em REAIS, abatida do total. Quando > 0 tem prioridade sobre `paymentSplit`.
   *
   * Percentual assusta: 30% de R$ 899 são R$ 270 pedidos antes de ver nada. Um valor
   * fixo e pequeno sinaliza compromisso sem virar barreira e serve de triagem — quem
   * não topa R$ 150 não ia fechar de qualquer forma.
   */
  entradaFixa: number;
  /**
   * Dias de garantia após a publicação. O mínimo legal (CDC art. 49) é 7 para compra
   * fora da loja; mais que isso é argumento de venda, não obrigação.
   */
  garantiaDias: number;
  /** Manutenção mensal opcional. 0 = não oferecer. */
  manutencaoMensal: number;
  /** Chave Pix real. Vazio = a Clara não passa chave e confirma com o Paulo. */
  pixKey: string;
  /** Chave fictícia para testar. Só é usada em lead de simulação, nunca em lead real. */
  pixKeyTeste: string;
  /** Nome que aparece na tela do Pix de quem paga (o banco mostra o titular). */
  pixHolder: string;
  /** Regras extras livres que entram no prompt sem interpretação. */
  extraRules: string[];
}

/* ------------------------------------------------------------------ */
/*  Padrão (decidido com o Paulo em nov/2026)                          */
/* ------------------------------------------------------------------ */

export const ESSENCIAL: CommercialPackage = {
  id: "essencial",
  name: "Essencial",
  price: 899,
  summary: "uma página com até 5 seções, botão de WhatsApp e publicação",
  benefits: [
    "seção inicial com a chamada principal e sua marca",
    "apresentação do negócio (quem você é e o que faz)",
    "serviços principais com descrição curta",
    "localização com endereço, horário e mapa",
    "rodapé com contato e informações",
    "botão de WhatsApp que abre a conversa já preenchida",
    "formulário de orçamento para quem prefere escrever",
    "botões de contato no meio da página, não só no topo",
    "layout ajustado para celular, tablet e computador",
    "título e descrição otimizados para aparecer no Google",
    "textos organizados e revisados",
    "publicação no ar, com link próprio para compartilhar",
    "1 rodada de ajuste incluída",
  ],
  sections: [
    "seção inicial com a chamada principal",
    "sobre o profissional/empresa",
    "serviços principais",
    "localização e contato",
    "rodapé com informações",
    "responsivo (celular, tablet e computador)",
    "botão de WhatsApp",
    "ajustes básicos de SEO e publicação",
  ],
  revisions: 1,
  bestFor: "quem precisa existir no Google e receber contato pelo WhatsApp",
};

export const PROFISSIONAL: CommercialPackage = {
  id: "profissional",
  name: "Profissional",
  price: 1199,
  summary: "tudo do Essencial + diferenciais, depoimentos, FAQ e SEO local melhorado",
  benefits: [
    "tudo o que vem no Essencial",
    "diferenciais que explicam por que escolher você",
    "serviços detalhados, um bloco para cada",
    "depoimentos de clientes em destaque",
    "perguntas frequentes que respondem antes do contato",
    "galeria com fotos do seu trabalho",
    "SEO local com cidade e bairro no título",
    "página mais rápida para carregar",
    "estrutura para até 8 seções",
    "2 rodadas de ajustes incluídas",
  ],
  sections: [
    "tudo do Essencial",
    "seção de diferenciais",
    "serviços detalhados",
    "depoimentos de clientes",
    "perguntas frequentes (FAQ)",
    "SEO local melhorado e otimização de velocidade",
  ],
  revisions: 2,
  bestFor: "quem já tem concorrência na mesma região e precisa se diferenciar",
};

export const DEFAULT_POLICY: CommercialPolicy = {
  companyName: "Vértice Páginas Web",
  agentRole: "Clara, atendente da Vértice Páginas Web no WhatsApp",
  packages: [ESSENCIAL, PROFISSIONAL],
  deliveryDays: [5, 7],
  previewFree: true,
  discountAllowed: false,
  payment: [],
  paymentSplit: { entrada: 30, entrega: 70 },
  entradaFixa: 150,
  garantiaDias: 7,
  manutencaoMensal: 0,
  empresa: {
    tipo: "pf",
    nome: "",
    documento: "",
    endereco: "",
    email: "",
    telefone: "",
    cidade: "",
  },
  pixKey: "",
  pixKeyTeste: "vertice-teste@exemplo.com",
  pixHolder: "",
  extraRules: [
    "Nunca diga que é IA, bot, assistente virtual ou automação.",
    "Nunca prometa prazo menor que o combinado, desconto ou brinde.",
    "Nunca cite CNPJ, CRM, CRO ou dado de ficha do cliente: parece vigilância.",
  ],
};

/* ------------------------------------------------------------------ */
/*  Leitura / gravação                                                 */
/* ------------------------------------------------------------------ */

/**
 * Como a CONTRATADA assina no contrato.
 *
 * Pessoa física não é marca: quem responde é a pessoa, com CPF, e a marca entra como nome
 * fantasia. Contrato assinado só por nome comercial inexistente não tem quem cobrar.
 */
export function nomeDaContratada(policy: CommercialPolicy): string {
  const pessoa = String(policy.empresa?.nome || "").trim();
  const marca = String(policy.companyName || "").trim();
  if (!pessoa) return marca;
  if (policy.empresa?.tipo !== "pf") return pessoa;
  if (!marca || pessoa.toLowerCase().includes(marca.toLowerCase())) return pessoa;
  return `${pessoa} (nome fantasia ${marca})`;
}

const SETTING_KEY = "commercial_policy";

export function mergePolicy(base: CommercialPolicy, patch: any): CommercialPolicy {
  if (!patch || typeof patch !== "object") return base;
  const merged: CommercialPolicy = {
    ...base,
    ...(typeof patch.companyName === "string" && patch.companyName.trim() ? { companyName: patch.companyName.trim() } : {}),
    ...(Array.isArray(patch.packages) && patch.packages.length ? { packages: normalizePackages(patch.packages) } : {}),
    ...(Array.isArray(patch.deliveryDays) && patch.deliveryDays.length === 2
      ? { deliveryDays: [Number(patch.deliveryDays[0]) || base.deliveryDays[0], Number(patch.deliveryDays[1]) || base.deliveryDays[1]] }
      : {}),
    ...(typeof patch.previewFree === "boolean" ? { previewFree: patch.previewFree } : {}),
    ...(typeof patch.discountAllowed === "boolean" ? { discountAllowed: patch.discountAllowed } : {}),
    ...(Array.isArray(patch.payment) ? { payment: patch.payment.map((p: unknown) => String(p)).filter(Boolean) } : {}),
    ...(patch.paymentSplit && typeof patch.paymentSplit === "object"
      ? {
          paymentSplit: {
            entrada: Number((patch.paymentSplit as any).entrada) || base.paymentSplit?.entrada || 30,
            entrega: Number((patch.paymentSplit as any).entrega) || base.paymentSplit?.entrega || 70,
          },
        }
      : {}),
    ...(Number.isFinite(Number(patch.entradaFixa)) ? { entradaFixa: Math.max(0, Number(patch.entradaFixa)) } : {}),
    ...(Number.isFinite(Number(patch.garantiaDias)) ? { garantiaDias: Math.max(0, Math.round(Number(patch.garantiaDias))) } : {}),
    ...(Number.isFinite(Number(patch.manutencaoMensal)) ? { manutencaoMensal: Math.max(0, Number(patch.manutencaoMensal)) } : {}),
    ...(patch.empresa && typeof patch.empresa === "object"
      ? {
          empresa: {
            tipo: (patch.empresa as any).tipo === "pj" ? "pj" : "pf",
            nome: String((patch.empresa as any).nome || "").trim(),
            documento: String((patch.empresa as any).documento || "").trim(),
            endereco: String((patch.empresa as any).endereco || "").trim(),
            email: String((patch.empresa as any).email || "").trim(),
            telefone: String((patch.empresa as any).telefone || "").trim(),
            cidade: String((patch.empresa as any).cidade || "").trim(),
          },
        }
      : {}),
    ...(typeof patch.pixKey === "string" ? { pixKey: patch.pixKey.trim() } : {}),
    ...(typeof patch.pixKeyTeste === "string" ? { pixKeyTeste: patch.pixKeyTeste.trim() } : {}),
    ...(typeof patch.pixHolder === "string" ? { pixHolder: patch.pixHolder.trim() } : {}),
    ...(Array.isArray(patch.extraRules) ? { extraRules: patch.extraRules.map((r: unknown) => String(r)).filter(Boolean) } : {}),
  };
  return merged;
}

function normalizePackages(list: any[]): CommercialPackage[] {
  const cleaned = list
    .map((item, index) => {
      const price = Math.round(Number(item?.price));
      if (!Number.isFinite(price) || price <= 0) return null;
      return {
        id: String(item?.id || `pacote-${index + 1}`).trim(),
        name: String(item?.name || `Pacote ${index + 1}`).trim(),
        price,
        summary: String(item?.summary || "").trim(),
        benefits: Array.isArray(item?.benefits) ? item.benefits.map((b: unknown) => String(b)).filter(Boolean) : [],
        sections: Array.isArray(item?.sections) ? item.sections.map((s: unknown) => String(s)) : [],
        revisions: Number(item?.revisions) || 0,
        bestFor: String(item?.bestFor || "").trim(),
      } as CommercialPackage;
    })
    .filter((p): p is CommercialPackage => p !== null);
  return cleaned.length ? cleaned.sort((a, b) => a.price - b.price) : DEFAULT_POLICY.packages;
}

/** Política efetiva (default + overrides salvos em `app_settings`). */
export function getCommercialPolicy(): CommercialPolicy {
  let raw: string | null = null;
  try {
    raw = getSetting(SETTING_KEY);
  } catch {
    return DEFAULT_POLICY;
  }
  if (!raw) return DEFAULT_POLICY;
  try {
    return mergePolicy(DEFAULT_POLICY, JSON.parse(raw));
  } catch {
    return DEFAULT_POLICY;
  }
}

export function saveCommercialPolicy(patch: any): CommercialPolicy {
  const current = getCommercialPolicy();
  const next = mergePolicy(current, patch);
  setSetting(SETTING_KEY, JSON.stringify(next));
  return next;
}

/* ------------------------------------------------------------------ */
/*  Derivados usados pelo agente e pelo QA                             */
/* ------------------------------------------------------------------ */

/** O pacote mais barato — a âncora que o agente pode citar. */
export function cheapestPackage(policy: CommercialPolicy = getCommercialPolicy()): CommercialPackage {
  return policy.packages.reduce((min, p) => (p.price < min.price ? p : min), policy.packages[0]);
}

/** Valores em reais que o agente PODE citar. Qualquer outro é alucinação. */
export function allowedPrices(policy: CommercialPolicy = getCommercialPolicy()): number[] {
  return Array.from(new Set(policy.packages.map((p) => p.price))).sort((a, b) => a - b);
}

/** Faixa de prazo em texto ("5 a 7 dias úteis"). */
export function deliveryLabel(policy: CommercialPolicy = getCommercialPolicy()): string {
  const [min, max] = policy.deliveryDays;
  if (min === max) return `${min} dias úteis`;
  return `${min} a ${max} dias úteis`;
}

export function formatBRL(value: number): string {
  return `R$ ${value.toLocaleString("pt-BR")}`;
}

/** Bloco de contexto que entra no prompt (curto de propósito). */
export function formatPolicyForPrompt(policy: CommercialPolicy = getCommercialPolicy()): string {
  const cheapest = cheapestPackage(policy);
  const lines: string[] = [];

  lines.push(`Empresa: ${policy.companyName} (você é ${policy.agentRole}).`);
  lines.push("");
  lines.push("## PREÇO (única verdade — não invente outro número)");
  lines.push(`- A partir de ${formatBRL(cheapest.price)} (pacote ${cheapest.name}): ${cheapest.summary}.`);
  for (const p of policy.packages) {
    if (p.id === cheapest.id) continue;
    lines.push(`- ${p.name}: ${formatBRL(p.price)} — ${p.summary}. Indicado para ${p.bestFor}.`);
  }
  // Os benefícios viram a lista da conversa; a IA precisa conhecê-los para não
  // resumir tudo em "uma página com botão de WhatsApp".
  for (const p of policy.packages) {
    const itens = (p.benefits || []).slice(0, 5);
    if (!itens.length) continue;
    lines.push(`  ${p.name} inclui: ${itens.join("; ")}.`);
  }
  lines.push(
    policy.previewFree
      ? "- A prévia da primeira tela é GRATUITA e não gera compromisso. Sempre ofereça essa saída."
      : "- A prévia não é gratuita: não ofereça de graça."
  );
  lines.push(policy.discountAllowed ? "- Você pode conceder desconto se ele pedir." : "- Nunca dê desconto, nunca invente promoção.");
  lines.push(`- Prazo de entrega depois da aprovação: ${deliveryLabel(policy)}.`);
  if (policy.payment.length) lines.push(`- Pagamento: ${policy.payment.join("; ")}.`);
  else lines.push("- Não fale de formas de pagamento; se ele perguntar, diga que confirma com o responsável.");

  if (policy.extraRules.length) {
    lines.push("");
    lines.push("## PROIBIÇÕES");
    for (const rule of policy.extraRules) lines.push(`- ${rule}`);
  }

  return lines.join("\n");
}

/** Resumo de uma linha por pacote (para o dossiê). */
export function formatPackagesShort(policy: CommercialPolicy = getCommercialPolicy()): string[] {
  return policy.packages
    .slice()
    .sort((a, b) => a.price - b.price)
    .map((p) => `${p.name} ${formatBRL(p.price)} — ${p.summary} (${p.revisions} rodada${p.revisions === 1 ? "" : "s"} de ajuste)`);
}
