/**
 * Gera o contrato em PDF sem enviar a ninguém.
 *
 * Serve para conferir o documento antes de ele ir para o cliente: os dados da empresa
 * (aba Agentes → Empresa), o Anexo I e a assinatura. `npx tsx tools/contrato-pdf.ts <leadId> <pacote> <saida.pdf>`
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { getCommercialPolicy, nomeDaContratada } from "../server/services/commercialPolicy";
import { getLeadById } from "../server/store/db";
import { gerarPdfDoContrato } from "../server/services/contractPdf";

async function main() {
  const [leadId = "pv-landing-1", pacoteId = "essencial", saida = "contrato.pdf"] = process.argv.slice(2);
  const policy = getCommercialPolicy();
  const pacote = policy.packages.find((p) => p.id === pacoteId) || policy.packages[0];
  const lead = getLeadById(leadId);

  const pdf = await gerarPdfDoContrato({
    contratante: lead?.name || "Cliente de teste",
    contratanteTelefone: lead?.phone || "",
    contratada: nomeDaContratada(policy),
    contratadaCnpj: policy.empresa?.documento,
    contratadaEndereco: policy.empresa?.endereco,
    contratadaEmail: policy.empresa?.email,
    contratadaResponsavel: policy.empresa?.nome,
    nicho: lead?.category || "",
    secoes: [],
    pacote,
    policy,
    leadId,
    data: new Date(),
  }, { marca: policy.companyName, subtitulo: "" });

  writeFileSync(saida, pdf);
  console.log(`PDF gerado: ${saida} (${pdf.length} bytes)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
